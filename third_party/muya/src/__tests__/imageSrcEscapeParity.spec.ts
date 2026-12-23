// @vitest-environment happy-dom

import type Format from '../block/base/format';
import type { IImageInfo } from '../utils/image';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pasteImageSrc } from '../clipboard/pasteImage';
import { tokenizer } from '../inlineRenderer/lexer';
import { Muya } from '../muya';

// Every image entry point must produce the same destination. Text mutations
// flush on the next animation frame, so read the result inside vi.waitFor.

const RAW_SRC = '/my photos/a#b.png';
const ESCAPED_SRC = '/my%20photos/a%23b.png';

const bootedHosts: HTMLElement[] = [];
let originalVersion: string | undefined;
let hadVersion = false;

beforeEach(() => {
    hadVersion = 'MUYA_VERSION' in window;
    originalVersion = window.MUYA_VERSION;
    window.MUYA_VERSION = 'test';
});

afterEach(() => {
    while (bootedHosts.length) {
        const host = bootedHosts.pop()!;
        host.remove();
    }
    if (hadVersion)
        window.MUYA_VERSION = originalVersion as string;
    else
        delete (window as Partial<Window>).MUYA_VERSION;
});

function bootMuya(markdown: string): Muya {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const muya = new Muya(host, { markdown } as ConstructorParameters<typeof Muya>[1]);
    muya.init();
    bootedHosts.push(muya.domNode);
    return muya;
}

function placeCursorOnFirstBlock(muya: Muya, offset = 0): Format {
    const first = muya.editor.scrollPage!.firstContentInDescendant()! as Format;
    first.setCursor(offset, offset, true);
    muya.editor.activeContentBlock = first;
    return first;
}

// Pull the `(...)` target out of the first `![alt](src)` in the serialized markdown.
function srcFromMarkdown(markdown: string): string {
    const match = /!\[[^\]]*\]\(([^)]*)\)/.exec(markdown);
    if (!match)
        throw new Error(`no inline image found in markdown: ${JSON.stringify(markdown)}`);
    return match[1];
}

// Drive each path on a freshly booted engine and return the escaped src it produced.

async function viaInsertImage(raw = RAW_SRC): Promise<string> {
    const muya = bootMuya('\n');
    placeCursorOnFirstBlock(muya, 0);
    muya.insertImage({ src: raw, alt: 'pic' });
    let src = '';
    await vi.waitFor(() => {
        src = srcFromMarkdown(muya.getMarkdown());
        expect(src).not.toBe('');
    });
    return src;
}

async function viaClipboardPaste(raw = RAW_SRC): Promise<string> {
    const muya = bootMuya('\n');
    placeCursorOnFirstBlock(muya, 0);
    // pasteImageSrc resolves the anchor from the live selection; with no
    // `imageAction` configured it writes the final image directly via
    // insertImageText (the duplicated escape under test).
    await pasteImageSrc(muya.editor.clipboard, raw);
    let src = '';
    await vi.waitFor(() => {
        src = srcFromMarkdown(muya.getMarkdown());
        expect(src).not.toBe('');
    });
    return src;
}

async function viaReplaceImage(raw = RAW_SRC): Promise<string> {
    // Boot with an existing image so replaceImage has a real token + range to
    // splice over (the image-edit-tool confirm path).
    const muya = bootMuya('![old](/old.png)\n');
    const block = placeCursorOnFirstBlock(muya, 0);
    const token = tokenizer(block.text)[0];
    const imageInfo = { token, imageId: 'id' } as unknown as IImageInfo;
    block.replaceImage(imageInfo, { alt: 'pic', src: raw, title: '' });
    let src = '';
    await vi.waitFor(() => {
        src = srcFromMarkdown(muya.getMarkdown());
        expect(src).not.toBe('/old.png');
    });
    return src;
}

describe('image src escaping parity', () => {
    it.each([
        '/tmp/a&copy;.png',
        'https://example.org/images/a%20b.svg?x=1&y=2#layer',
        'https://example.org/a&#x41;.png',
    ])('keeps the requested destination through insert, paste and replacement: %s', async (src) => {
        for (const insert of [viaInsertImage, viaClipboardPaste, viaReplaceImage]) {
            const destination = await insert(src);
            expect(tokenizer('![pic](' + destination + ')')[0]).toMatchObject({ attrs: { src } });
        }
    });

    it('replaceImage percent-encodes spaces (%20) and # (%23)', async () => {
        const src = await viaReplaceImage();
        expect(src).toBe(ESCAPED_SRC);
    });

    it('insertImage percent-encodes spaces (%20) and # (%23)', async () => {
        const src = await viaInsertImage();
        expect(src).toBe(ESCAPED_SRC);
    });

    it('clipboard paste percent-encodes spaces (%20) and # (%23)', async () => {
        const src = await viaClipboardPaste();
        expect(src).toBe(ESCAPED_SRC);
    });

    it('insertImage / clipboard paste / replaceImage produce byte-identical escaped src', async () => {
        const [insertImageSrc, pasteSrc, replaceImageSrc] = await Promise.all([
            viaInsertImage(),
            viaClipboardPaste(),
            viaReplaceImage(),
        ]);

        expect(insertImageSrc).toBe(ESCAPED_SRC);
        expect(pasteSrc).toBe(insertImageSrc);
        expect(replaceImageSrc).toBe(insertImageSrc);
    });
});
