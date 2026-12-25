import type Content from '../block/base/content';
import type Format from '../block/base/format';
import type { Nullable } from '../types';
import type Clipboard from './index';
import { CLASS_NAMES } from '../config';
import { tokenizer } from '../inlineRenderer/lexer';
import { SelectionType } from '../selection/types';
import { getUniqueId } from '../utils';
import { encodeImageSrc, getImageInfo, isImageToken, matchesImageSource } from '../utils/image';
import { readFileAsDataURL, resolveClipboardImagePath } from '../utils/paste';

/**
 * Splice `![alt](src)` into the anchor block at the current selection and
 * return the exact text inserted.
 *
 * Inline images in muya are plain markdown text (`![](src)`) on a content
 * block; rendering turns the token into an image. We replace any
 * collapsed/expanded range and place the cursor after it. The src is
 * escaped via {@link encodeImageSrc} so spaces, `#`, and parentheses
 * survive in the path.
 */
function insertImageText(anchorBlock: Content, src: string, alt = ''): string {
    const cursor = anchorBlock.getCursor();
    if (!cursor)
        return '';

    const { start, end } = cursor;
    const { text: content } = anchorBlock;
    const escapedSrc = encodeImageSrc(src);
    const imageText = `![${alt}](${escapedSrc})`;

    anchorBlock.text
        = content.substring(0, start.offset)
            + imageText
            + content.substring(end.offset);

    const offset = start.offset + imageText.length;
    anchorBlock.setCursor(offset, offset, true);

    return imageText;
}

/**
 * Replace the `loading-<id>` placeholder image previously inserted by
 * {@link insertImageText} with the final `![](src)`, once `imageAction`
 * resolved. The cursor is seated right after the swapped image.
 */
function replacePlaceholderImage(
    anchorBlock: Content,
    placeholderText: string,
    src: string,
): void {
    const index = anchorBlock.text.indexOf(placeholderText);
    if (index === -1 || (anchorBlock.domNode && !anchorBlock.domNode.isConnected))
        return;

    const escapedSrc = encodeImageSrc(src);
    const imageText = `![](${escapedSrc})`;

    anchorBlock.text
        = anchorBlock.text.substring(0, index)
            + imageText
            + anchorBlock.text.substring(index + placeholderText.length);

    const offset = index + imageText.length;
    anchorBlock.setCursor(offset, offset, true);
}

/**
 * Insert a pasted image at the cursor, routing it through the embedder's
 * `imageAction` so the user's insert preference (copy-to-assets / upload /
 * keep-path) applies and a portable src is written. `src` is either a
 * resolved clipboard file path or a `data:` URL for an in-memory bitmap.
 *
 * A `loading-<id>` placeholder image is spliced in synchronously (with the
 * incoming `src` as a temporary preview) BEFORE awaiting `imageAction`, then
 * replaced with the resolved src once it settles, so the user sees a
 * placeholder while the upload/copy runs. When no
 * `imageAction` is configured the placeholder's src is the final one.
 */
export async function insertImageSrc(
    clipboard: Clipboard,
    anchorBlock: Content,
    src: string,
): Promise<void> {
    if (clipboard.muya.isReadOnly)
        return;
    const { imageAction } = clipboard.muya.options;

    // No async insert preference: write the final image directly, no
    // placeholder (there is nothing to wait for).
    if (!imageAction) {
        insertImageText(anchorBlock, src);

        return;
    }

    const id = `loading-${getUniqueId()}`;
    const placeholderText = insertImageText(anchorBlock, src, id);
    if (!placeholderText)
        return;

    let finalSrc = src;
    const resolved = await imageAction({ src, alt: '', title: '' });
    if (clipboard.muya.isReadOnly)
        return;
    if (resolved)
        finalSrc = resolved;

    replacePlaceholderImage(anchorBlock, placeholderText, finalSrc);
}

// Resolve a pasted image to an `src`: a clipboard FILE path (via the
// `clipboardFilePath` hook) first, then an in-memory bitmap File read as a
// base64 `data:` URL. Returns null when the clipboard carries no image.
export async function resolveImageSrc(
    clipboard: Clipboard,
    imageFile: Nullable<File>,
): Promise<Nullable<string>> {
    const imagePath = await resolveClipboardImagePath(
        clipboard.muya.options.clipboardFilePath,
    );
    if (imagePath)
        return imagePath;

    if (imageFile)
        return readFileAsDataURL(imageFile);

    return null;
}

/**
 * Insert an image at the current cursor from an explicit `src`, routing it
 * through `imageAction` like a normal image paste. Used by the desktop macOS
 * screenshot flow: Chromium removed `document.execCommand('paste')`, so the
 * captured screenshot can no longer ride a synthetic paste event — the main
 * process saves the bitmap to a PNG and hands the path here instead.
 *
 * The anchor is the live selection's block, falling back to the persisted
 * active content block (the editor loses DOM focus during the menu/IPC
 * round-trip). No-ops when `src` is empty or no anchor block is available.
 */
export async function pasteImageSrc(
    clipboard: Clipboard,
    src: string,
): Promise<void> {
    if (!src)
        return;

    const anchorBlock
        = clipboard.selection.getSelection()?.anchor.block
            ?? clipboard.muya.editor.activeContentBlock;
    if (!anchorBlock)
        return;

    await insertImageSrc(clipboard, anchorBlock, src);
}

// Find the rendered wrapper of the image whose token starts at `startOffset`
// (same lookup the inline-image click path uses).
function findImageWrapper(block: Format, startOffset: number): Nullable<HTMLElement> {
    const { domNode } = block;
    if (domNode == null)
        return null;

    const images = domNode.querySelectorAll<HTMLElement>(`.${CLASS_NAMES.MU_INLINE_IMAGE}`);
    for (const image of images) {
        if (getImageInfo(image).token.range.start === startOffset) {
            return image;
        }
    }

    return null;
}

// Float the image toolbar + resize bar over `wrapper`, mirroring the loaded-image
// branch of `ImageSelection._handleClickInlineImage`. The controls anchor to the
// image container's box, so this must run only once the image has loaded.
function positionImageControls(clipboard: Clipboard, block: Format, wrapper: HTMLElement): void {
    const imageContainer = wrapper.querySelector(`.${CLASS_NAMES.MU_IMAGE_CONTAINER}`);
    if (imageContainer == null)
        return;

    const imageInfo = getImageInfo(wrapper);
    const rect = imageContainer.getBoundingClientRect();
    const reference = {
        getBoundingClientRect: () => rect,
        width: wrapper.offsetWidth,
        height: wrapper.offsetHeight,
    };
    const { eventCenter } = clipboard.muya;
    eventCenter.emit('muya-image-toolbar', { block, reference, imageInfo });
    eventCenter.emit('muya-transformer', { block, reference: imageContainer, imageInfo });
}

// Re-select the replaced image and float its controls over it. The image is
// selected synchronously so it stays the active selection; the toolbar / resize
// bar are positioned only once the image has loaded — they anchor to the loaded
// image box, which is 0-sized (and has no `<img>`) until `loadImageAsync` fills
// it in, which never re-emits the positioning events on its own.
function reselectImageAt(clipboard: Clipboard, block: Format, startOffset: number): void {
    const wrapper = findImageWrapper(block, startOffset);
    if (wrapper == null)
        return;

    clipboard.muya.editor.selection.selectImage(
        Object.assign({}, getImageInfo(wrapper), { block }),
    );
    block.update();

    const current = findImageWrapper(block, startOffset);
    if (!current)
        return;
    const selected = clipboard.selection.image;
    const position = () => {
        if (clipboard.selection.image === selected && current.isConnected && current.querySelector('img'))
            positionImageControls(clipboard, block, current);
    };
    // The image element may be inserted asynchronously. Handle slow loads
    // without polling, and handle a cached image that has already loaded.
    if (current.querySelector('img')?.complete)
        position();
    else
        current.addEventListener('load', position, { capture: true, once: true });
}

/**
 * Pasting an image while an inline image is selected replaces that image
 * (muyajs `pasteImage` selectedImage branch) instead of inserting a new one.
 * Returns `true` when it replaced the selected image.
 */
export async function tryReplaceSelectedImage(
    clipboard: Clipboard,
    imageFile: Nullable<File>,
): Promise<boolean> {
    const selectedImage = clipboard.selection.image;
    if (selectedImage == null)
        return false;

    const before = selectedImage.block.text;
    const src = await resolveImageSrc(clipboard, imageFile);
    if (clipboard.muya.isReadOnly || clipboard.selection.image !== selectedImage || selectedImage.block.text !== before)
        return true;
    if (src == null)
        return false;

    // Keep the original intact until persistence succeeds. Recheck the
    // target after the host yields, including document and selection changes.
    const { imageAction } = clipboard.muya.options;
    const resolved = imageAction ? await imageAction({ src, alt: '', title: '' }) : src;
    if (!clipboard.muya.isReadOnly && clipboard.selection.image === selectedImage && selectedImage.block.text === before)
        replaceSelectedImageSource(clipboard, '![](' + encodeImageSrc(resolved || src) + ')');
    return true;
}

// Android may expose only the plain-text slot. Treat a rich copy as our own
// only when the text independently parses as exactly one image.
export function isClipboardImage(text: string, html: string, selected: boolean): boolean {
    if (html ? !html.includes('data-marktext-image') : !selected)
        return false;
    if (!text.startsWith('![') && !/^<img\s/i.test(text))
        return false;
    const tokens = tokenizer(text);
    const token = tokens[0];
    return tokens.length === 1 && isImageToken(token);
}

export function replaceSelectedImageSource(clipboard: Clipboard, source: string): void {
    const { block, token } = clipboard.selection.image!;
    const { start, end } = token.range;
    if (!block.outMostBlock || !matchesImageSource(block.text, token))
        return;
    clipboard.selection.activate(SelectionType.TEXT);
    block.text = block.text.slice(0, start) + source + block.text.slice(end);
    block.setCursor(start + source.length, start + source.length, true);
    reselectImageAt(clipboard, block, start);
}
