// @vitest-environment happy-dom

import type Format from '../../block/base/format';
import type { ImageToken } from '../../inlineRenderer/types';
import type { Muya } from '../../muya';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Muya as MuyaClass } from '../../muya';
import { SelectionCaretType, SelectionDirection } from '../../selection/types';

// muyajs `pasteImage` replaces a selected inline image when an image is pasted,
// instead of inserting a second image at a (now collapsed) text cursor.

vi.mock('../../utils/prism/index', () => ({
    default: {},
    walkTokens: () => null,
    loadedLanguages: new Set(),
    transformAliasToOrigin: (s: string) => s,
    loadLanguage: () => null,
    search: () => [],
}));

const bootedHosts: HTMLElement[] = [];
let hadVersion = false;
let originalVersion: string | undefined;

beforeEach(() => {
    hadVersion = 'MUYA_VERSION' in window;
    originalVersion = window.MUYA_VERSION;
    window.MUYA_VERSION = 'test';
});

afterEach(() => {
    while (bootedHosts.length)
        bootedHosts.pop()!.remove();
    if (hadVersion)
        window.MUYA_VERSION = originalVersion as string;
    else
        delete (window as Partial<Window>).MUYA_VERSION;
});

function bootMuya(markdown: string, options: Record<string, unknown> = {}): Muya {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const muya = new MuyaClass(host, { markdown, ...options } as ConstructorParameters<typeof MuyaClass>[1]);
    muya.init();
    bootedHosts.push(muya.domNode);
    return muya;
}

function selectWholeImage(muya: Muya): Format {
    const block = muya.editor.scrollPage!.firstContentInDescendant() as Format;
    const raw = block.text;
    const token = {
        type: 'image',
        raw,
        range: { start: 0, end: raw.length },
    } as unknown as ImageToken;
    muya.editor.selection.selectImage({ token, imageId: 'sel-img', block });

    // happy-dom doesn't round-trip the range that `setCursor` writes, so stub
    // `getSelection` to the image's range — what a real browser would report
    // after the replace path selects the old image.
    const path = block.path;
    muya.editor.selection.getSelection = () => ({
        anchor: { offset: 0, block, path },
        focus: { offset: raw.length, block, path },
        isCollapsed: false,
        isSelectionInSameBlock: true,
        direction: SelectionDirection.FORWARD,
        type: SelectionCaretType.RANGE,
    });
    return block;
}

function pasteEvent() {
    return {
        preventDefault() {},
        stopPropagation() {},
        clipboardData: { getData: () => '', files: [], items: [] },
    } as unknown as ClipboardEvent;
}

describe('paste — replace a selected inline image (muyajs parity)', () => {
    it('leaves the previous image alone when selection changes during a clipboard read', async () => {
        const markdown = '![old](https://example.com/old.png)\n';
        const muya = bootMuya(markdown, {
            clipboardFilePath: async () => {
                muya.editor.selection.clear();
                return '/tmp/new.png';
            },
        });
        selectWholeImage(muya);
        await muya.editor.clipboard.pasteHandler(pasteEvent(), '', '');
        muya.editor.jsonState.flush();
        expect(muya.getMarkdown()).toBe(markdown);
    });

    it('does not overwrite the old image after the user moves away during persistence', async () => {
        const markdown = '![old](https://example.com/old.png)\n';
        const muya = bootMuya(markdown, {
            clipboardFilePath: async () => '/tmp/new.png',
            imageAction: async () => {
                muya.editor.selection.clear();
                return 'assets/final.png';
            },
        });
        selectWholeImage(muya);
        await muya.editor.clipboard.pasteHandler(pasteEvent(), '', '');
        muya.flush();
        expect(muya.getMarkdown()).toBe(markdown);
        expect(muya.editor.selection.image).toBeNull();
    });

    it.each([true, false])('positions controls on load only if still selected (%s)', async (keepSelection) => {
        const muya = bootMuya('![old](https://example.com/old.png)\n');
        const block = selectWholeImage(muya);
        await muya.editor.clipboard.pasteHandler(pasteEvent(), '![new](new.png)', '');
        const positioned = vi.fn();
        muya.on('muya-image-toolbar', positioned);
        const container = block.domNode!.querySelector('.mu-image-container')!;
        const image = document.createElement('img');
        container.append(image);
        if (!keepSelection)
            muya.editor.selection.clear();
        image.dispatchEvent(new Event('load'));
        image.dispatchEvent(new Event('load'));
        expect(positioned).toHaveBeenCalledTimes(keepSelection ? 1 : 0);
    });

    it('pasting an image while one is selected replaces it', async () => {
        const muya = bootMuya('![old](https://example.com/old.png)\n', {
            clipboardFilePath: () => Promise.resolve('/tmp/new.png'),
        });
        selectWholeImage(muya);

        await muya.editor.clipboard.pasteHandler(pasteEvent(), '', '');
        muya.flush();

        expect(muya.getMarkdown()).toBe('![](/tmp/new.png)\n');
    });

    it('replaces by the token range even when the DOM selection clamps to one position', async () => {
        // Real browsers collapse a text selection spanning the atomic
        // (contenteditable=false) image to a single position — this is what
        // broke replacing a resized `<img>`: the splice consumed only the
        // leading character and orphaned the rest of the tag. The replace must
        // use the image token's range, not the clamped DOM selection.
        const muya = bootMuya('![old](https://example.com/old.png)\n', {
            clipboardFilePath: () => Promise.resolve('/tmp/new.png'),
        });
        const block = muya.editor.scrollPage!.firstContentInDescendant() as Format;
        const raw = block.text;
        muya.editor.selection.selectImage({
            token: { type: 'image', raw, range: { start: 0, end: raw.length } } as unknown as ImageToken,
            imageId: 'sel-img',
            block,
        });
        const path = block.path;
        muya.editor.selection.getSelection = () => ({
            anchor: { offset: 0, block, path },
            focus: { offset: 1, block, path }, // clamped across the atomic image
            isCollapsed: false,
            isSelectionInSameBlock: true,
            direction: SelectionDirection.FORWARD,
            type: SelectionCaretType.RANGE,
        });

        await muya.editor.clipboard.pasteHandler(pasteEvent(), '', '');
        muya.flush();

        // The WHOLE image is replaced, not just the first character.
        expect(muya.getMarkdown()).toBe('![](/tmp/new.png)\n');
    });

    it('leaves the replaced image selected so the toolbar / resize bar follow it', async () => {
        const muya = bootMuya('![old](https://example.com/old.png)\n', {
            clipboardFilePath: () => Promise.resolve('/tmp/new.png'),
        });
        selectWholeImage(muya);

        await muya.editor.clipboard.pasteHandler(pasteEvent(), '', '');
        muya.flush();

        const selected = muya.editor.selection.image;
        expect(selected).not.toBeNull();
        expect(selected!.token.attrs.src).toContain('/tmp/new.png');
    });

    it.each([
        '![new](https://example.com/a%20b.png "caption")',
        '<img src="https://example.com/p.png" width="15" alt="new">',
    ])('replaces the atomic image with the original source %s', async (raw) => {
        const muya = bootMuya('![old](https://example.com/old.png)\n');
        const block = selectWholeImage(muya);
        await muya.editor.clipboard.pasteHandler(pasteEvent(), raw, '<img data-marktext-image="1" src="other.png">');
        muya.flush();
        expect(block.text).toBe(raw);
        expect(muya.editor.selection.image?.token.raw).toBe(raw);
        muya.undo();
        expect(muya.getMarkdown()).toBe('![old](https://example.com/old.png)\n');
    });

    it('accepts a selected image from the text-only Android clipboard', async () => {
        const raw = '![替换](marktext-image://local/1.png)';
        const muya = bootMuya('![old](https://example.com/old.png)\n', { clipboardText: async () => raw });
        const block = selectWholeImage(muya);
        muya.editor.selection.getSelection = () => null;
        await muya.editor.clipboard.pasteFromClipboard();
        expect(block.text).toBe(raw);
    });

    it('does not overwrite a changed image range with stale clipboard data', async () => {
        const muya = bootMuya('![old](https://example.com/old.png)\n');
        const block = selectWholeImage(muya);
        block.text = 'changed';
        await muya.editor.clipboard.pasteHandler(pasteEvent(), '![new](new.png)', '');
        expect(block.text).toBe('changed');
    });
});
