import type Format from '../block/base/format';
import type Parent from '../block/base/parent';
import type { Muya } from '../muya';
import { ScrollPage } from '../block/scrollPage';
import { DATA_URL_REG, IMAGE_EXT_REG, URL_REG } from '../config';
import { findContentDOM } from '../selection/dom';
import { getUniqueId } from '../utils';
import { getBlock, query } from '../utils/dom';
import { checkImageContentType, encodeImageSrc, getImageInfo, getImageSrc } from '../utils/image';
import logger from '../utils/logger';
import { escapeLinkAttribute } from '../utils/markdownEscape';
import { readFileAsDataURL } from '../utils/paste';

const debug = logger('editor:dragDropImage:');

// Drag-and-drop image insertion: a dropped image — either a web-link image
// (`text/uri-list`) or a local image FILE — is inserted as a new `![](src)`
// paragraph block.
//
// Web images use the dragged URL. WebViews without a native path hook
// embed image files like clipboard images. Hosts with a path hook can
// optionally persist the image through imageAction.
//
// Cleanup: every listener is attached via `eventCenter.attachDOMEvent`, so
// `muya.destroy()` → `eventCenter.detachAllDomEvents()` removes them.

const GHOST_ID = 'mu-dragover-ghost';
const GHOST_HEIGHT = 3;

interface IDropTarget {
    anchor: Parent;
    position: 'up' | 'down';
}

function hideGhost(): void {
    const ghost = document.querySelector(`#${GHOST_ID}`);
    ghost && ghost.remove();
}

// Above-or-below decision relative to the anchor block's vertical midpoint.
function verticalPosition(event: DragEvent, rect: DOMRect): 'up' | 'down' {
    return event.clientY > rect.top + rect.height / 2 ? 'down' : 'up';
}

// A single dragged image FILE: exactly one item, of an image MIME type.
function isImageFileDrag(dataTransfer: DataTransfer): boolean {
    return (
        dataTransfer.items.length === 1
        && dataTransfer.items[0].type.startsWith('image/')
    );
}

// The "image dragged from a browser" signature: a `text/uri-list` item that
// also carries `text/html` but NOT `text/plain`, so that dragging a plain
// hyperlink — which carries `text/uri-list` + `text/plain` — is left to the
// browser instead of being intercepted and swallowed.
function isWebImageDrag(dataTransfer: DataTransfer): boolean {
    const items = Array.from(dataTransfer.items);
    const hasUri = items.some(i => i.type === 'text/uri-list');
    const hasHtml = items.some(i => i.type === 'text/html');
    const hasText = items.some(i => i.type === 'text/plain');

    return hasUri && hasHtml && !hasText;
}

// Resolve the drop target to an outermost block + insert position. Returns
// `null` when the pointer is not over an editor content block.
function resolveDropTarget(event: DragEvent): IDropTarget | null {
    const contentDom = findContentDOM(event.target as Node | null);
    if (!contentDom)
        return null;

    const block = getBlock(contentDom);
    const anchor = block?.outMostBlock;
    if (!anchor || !anchor.domNode)
        return null;

    const rect = anchor.domNode.getBoundingClientRect();

    return { anchor, position: verticalPosition(event, rect) };
}

// Draw the horizontal drop indicator at the anchor block's top/bottom edge.
function drawGhost(target: IDropTarget): void {
    const rect = target.anchor.domNode!.getBoundingClientRect();
    let ghost = document.querySelector<HTMLElement>(`#${GHOST_ID}`);
    if (!ghost) {
        ghost = document.createElement('div');
        ghost.id = GHOST_ID;
        document.body.appendChild(ghost);
    }

    Object.assign(ghost.style, {
        width: `${rect.width}px`,
        left: `${rect.left}px`,
        top:
            target.position === 'up'
                ? `${rect.top - GHOST_HEIGHT}px`
                : `${rect.top + rect.height}px`,
    });
}

function imageAlt(name: string): string {
    return escapeLinkAttribute(name).replace(/[[\]]/g, '\\$&');
}

function insertImageParagraph(muya: Muya, target: IDropTarget, src: string, alt = ''): void {
    const { anchor, position } = target;
    const parent = anchor.parent;
    // A file read, URI callback or HEAD request may outlive the page it targeted.
    if (muya.isReadOnly || !parent || parent !== muya.editor.scrollPage || !anchor.domNode?.isConnected
        || !muya.domNode.contains(anchor.domNode))
        return;

    const text = `![${imageAlt(alt)}](${encodeImageSrc(src)})`;
    const imageBlock = ScrollPage.loadBlock('paragraph').create(muya, { name: 'paragraph', text });
    if (position === 'up')
        parent.insertBefore(imageBlock, anchor);
    else
        parent.insertAfter(imageBlock, anchor);

    imageBlock.firstContentInDescendant()?.setCursor(0, 0, true);
}

// `text/uri-list` is a CRLF-delimited format whose lines may include `#`
// comments; the dragged image URL is the first non-comment line. Trimming it
// also keeps a trailing CRLF out of the inserted markdown and out of the way of
// `IMAGE_EXT_REG`'s end-of-string anchor.
function firstUri(uriList: string): string {
    return (
        uriList
            .split(/[\r\n]+/)
            .map(line => line.trim())
            .find(line => line.length > 0 && !line.startsWith('#')) ?? ''
    );
}

// Read a `DataTransferItem` string synchronously-initiated as a promise. The
// `getAsString` call must happen while the drag data store is still readable
// (inside the drop handler), so every item is kicked off before the first
// `await`; the callback merely resolves later.
function readItem(item: DataTransferItem | undefined): Promise<string> {
    if (!item)
        return Promise.resolve('');
    return new Promise(resolve => item.getAsString(resolve));
}

// Drop path 1 — a web-link image carried as `text/uri-list`. A browser image
// drag also carries a `text/html` `<img>` payload, which is a definitive image
// signal and needs no network round-trip; fall back to the URL extension and a
// content-type HEAD sniff only when that payload is absent.
function handleWebLinkImage(
    muya: Muya,
    event: DragEvent,
    target: IDropTarget,
): boolean {
    const items = Array.from(event.dataTransfer?.items ?? []);
    const uriItem = items.find(
        item => item.kind === 'string' && item.type === 'text/uri-list',
    );
    if (!uriItem)
        return false;

    const htmlItem = items.find(
        item => item.kind === 'string' && item.type === 'text/html',
    );

    // Both reads are initiated synchronously, before any await, so the data
    // store is still in read-only (not protected) mode.
    const uriPromise = readItem(uriItem);
    const htmlPromise = readItem(htmlItem);

    void (async () => {
        const url = firstUri(await uriPromise);
        if (!URL_REG.test(url))
            return;

        const html = await htmlPromise;
        const isImage
            = /<img\b/i.test(html)
                || IMAGE_EXT_REG.test(url)
                || (await checkImageContentType(url));
        if (!isImage)
            return;

        insertImageParagraph(muya, target, url);
    })();

    return true;
}

// Replace a `![loading-id](path)` placeholder with the persisted src returned
// by `imageAction`.
async function persistDroppedImage(
    muya: Muya,
    path: string,
    name: string,
    loadingId: string,
): Promise<void> {
    const { imageAction } = muya.options;
    if (!imageAction)
        return;

    try {
        const newSrc = await imageAction({ src: path, alt: name, title: '' });
        if (!newSrc || muya.isReadOnly || !muya.domNode.isConnected)
            return;

        const imageWrapper = query<HTMLElement>(
            `span[data-id=${loadingId}]`,
            muya.domNode,
        );
        if (imageWrapper) {
            const { src } = getImageSrc(path);
            if (src)
                muya.editor.inlineRenderer.renderer.urlMap.set(newSrc, src);
            const imageInfo = getImageInfo(imageWrapper);
            const block = getBlock(
                findContentDOM(imageWrapper),
            ) as Format | undefined;
            block?.replaceImage(imageInfo, { alt: imageAlt(name), src: newSrc });
        }
    }
    catch {
        debug.warn('Unexpected error on image action');
    }
}

function handleFileImage(
    muya: Muya,
    event: DragEvent,
    target: IDropTarget,
): boolean {
    const files = event.dataTransfer?.files;
    const image = files?.length === 1 ? files[0] : undefined;
    if (!image?.type.startsWith('image/'))
        return false;

    const { name } = image;
    const { getPathForFile } = muya.options;
    if (!getPathForFile) {
        void readFileAsDataURL(image).then((src) => {
            if (DATA_URL_REG.test(src))
                insertImageParagraph(muya, target, src, name);
        });
        return true;
    }

    const path = getPathForFile(image);
    if (!path)
        return false;

    if (!muya.options.imageAction) {
        insertImageParagraph(muya, target, path, name);
        return true;
    }

    const loadingId = `loading-${getUniqueId()}`;
    insertImageParagraph(muya, target, path, loadingId);

    void persistDroppedImage(muya, path, name, loadingId);

    return true;
}

export function attachDragDropImageHandlers(muya: Muya): void {
    const { eventCenter, domNode } = muya;

    // Prevent the browser from starting its own image drag inside the editor;
    // it would otherwise open the dragged image as a navigation.
    const dragStartHandler = (event: Event) => {
        if ((event.target as HTMLElement)?.tagName === 'IMG')
            event.preventDefault();
    };

    const dragOverHandler = (event: Event) => {
        const dragEvent = event as DragEvent;
        const { dataTransfer } = dragEvent;
        if (!dataTransfer)
            return;

        // Only intercept a single image file or a likely web-image drag; leave
        // everything else (plain hyperlinks, tab reordering, text) to the
        // browser so we never suppress an unrelated default drop.
        if (!isImageFileDrag(dataTransfer) && !isWebImageDrag(dataTransfer))
            return;

        const target = resolveDropTarget(dragEvent);
        if (!target) {
            hideGhost();
            return;
        }

        event.preventDefault();
        dataTransfer.dropEffect = 'copy';
        drawGhost(target);
    };

    const dropHandler = (event: Event) => {
        const dragEvent = event as DragEvent;
        const { dataTransfer } = dragEvent;
        if (!dataTransfer)
            return;

        hideGhost();
        const target = resolveDropTarget(dragEvent);
        if (!target) {
            // Do not let the WebView navigate to a dropped image outside a block.
            if (isImageFileDrag(dataTransfer))
                event.preventDefault();
            return;
        }

        // Try the file path first (a dropped image file also exposes a
        // synthetic `text/uri-list`, but the file branch is the intended one).
        // Only fall through to the web-link branch for the likely-web-image
        // signature, so a plain hyperlink drop is left to the browser rather
        // than suppressed by `preventDefault()`.
        let inserted = handleFileImage(muya, dragEvent, target);
        if (!inserted && isWebImageDrag(dataTransfer))
            inserted = handleWebLinkImage(muya, dragEvent, target);

        if (inserted || isImageFileDrag(dataTransfer))
            event.preventDefault();
    };

    const dragLeaveHandler = () => hideGhost();

    eventCenter.attachDOMEvent(domNode, 'dragstart', dragStartHandler);
    eventCenter.attachDOMEvent(domNode, 'dragover', dragOverHandler);
    eventCenter.attachDOMEvent(domNode, 'drop', dropHandler);
    // `dragleave` is bound on `document` (not `window`) to clear the ghost when
    // the pointer leaves the page; `document` bubbles the same event and is
    // within `attachDOMEvent`'s accepted target union.
    eventCenter.attachDOMEvent(document, 'dragleave', dragLeaveHandler);
}
