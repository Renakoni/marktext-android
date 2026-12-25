// @vitest-environment happy-dom

import type Content from '../../block/base/content';
import type { Muya } from '../../muya';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tokenizer } from '../../inlineRenderer/lexer';
import { Muya as MuyaClass } from '../../muya';
import { SelectionCaretType, SelectionDirection } from '../../selection/types';
import { tryPasteUrl } from '../pasteUrl';
import { PasteType } from '../types';

vi.mock('../../utils/prism/index', () => ({
    default: {},
    walkTokens: () => null,
    loadedLanguages: new Set(),
    transformAliasToOrigin: (s: string) => s,
    loadLanguage: () => null,
    search: () => [],
}));

// DOMPurify requires a richer DOM; native HTML normalization is covered in browser tests.
vi.mock('../../utils/paste', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../utils/paste')>();
    return { ...actual, normalizePastedHTML: async (html: string) => html };
});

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

function bootMuya(markdown: string): Muya {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const muya = new MuyaClass(host, { markdown } as ConstructorParameters<typeof MuyaClass>[1]);
    muya.init();
    bootedHosts.push(muya.domNode);
    return muya;
}

function contentBlocks(muya: Muya): Content[] {
    const out: Content[] = [];
    let c: Content | null = muya.editor.scrollPage!.firstContentInDescendant();
    while (c) {
        out.push(c);
        c = c.nextContentInContext() ?? null;
    }
    return out;
}

function stubSelection(muya: Muya, block: Content, start: number, end: number) {
    const path = block.path;
    muya.editor.selection.getSelection = () => ({
        anchor: { offset: start, block, path },
        focus: { offset: end, block, path },
        isCollapsed: start === end,
        isSelectionInSameBlock: true,
        direction: start <= end ? SelectionDirection.FORWARD : SelectionDirection.BACKWARD,
        type: SelectionCaretType.RANGE,
    });
}

function selectAcross(muya: Muya) {
    const [first, last] = contentBlocks(muya);
    muya.editor.selection.setSelection(
        { block: first, path: first.path, offset: 1 },
        { block: last, path: last.path, offset: 1 },
    );
}

function pasteEvent(text: string) {
    return {
        preventDefault() {},
        stopPropagation() {},
        clipboardData: {
            getData: (t: string) => (t === 'text/plain' ? text : ''),
            files: [],
            items: [],
        },
    } as unknown as ClipboardEvent;
}

async function paste(muya: Muya, block: Content, start: number, end: number, text: string): Promise<string> {
    stubSelection(muya, block, start, end);
    await muya.editor.clipboard.pasteHandler(pasteEvent(text), text, '');
    muya.editor.jsonState.flush();
    return muya.getMarkdown();
}

describe('paste URL over selected text (#2029)', () => {
    it.each([
        'https://home.com',
        'http://localhost:3000',
        'https://example.com/path?q=中文#section',
        '  https://home.com  ',
    ])('keeps the selected label for %s', async (url) => {
        const muya = bootMuya('foo bar foo\n');
        expect(await paste(muya, contentBlocks(muya)[0], 4, 7, url))
            .toBe(`foo [bar](${url.trim()}) foo\n`);
    });

    it.each([
        ['# foo bar', 6, 9, '# foo [bar](https://home.com)\n'],
        ['- foo bar', 4, 7, '- foo [bar](https://home.com)\n'],
        ['> foo bar', 4, 7, '> foo [bar](https://home.com)\n'],
        ['foo **bar**', 4, 11, 'foo [**bar**](https://home.com)\n'],
        ['foo **bar**', 6, 9, 'foo **[bar](https://home.com)**\n'],
        ['foo 中文😀', 4, 8, 'foo [中文😀](https://home.com)\n'],
        ['foo [bar]', 4, 9, 'foo [\\[bar\\]](https://home.com)\n'],
    ])('supports inline selections in %s', async (source, start, end, expected) => {
        const muya = bootMuya(`${source}\n`);
        expect(await paste(muya, contentBlocks(muya)[0], start, end, 'https://home.com')).toBe(expected);
    });

    it('uses the original label even with rich clipboard HTML', async () => {
        const muya = bootMuya('foo bar foo\n');
        stubSelection(muya, contentBlocks(muya)[0], 7, 4);
        await muya.editor.clipboard.pasteHandler(pasteEvent('https://home.com'), 'https://home.com', '<a href="https://home.com">Page title</a>');
        muya.editor.jsonState.flush();
        expect(muya.getMarkdown()).toBe('foo [bar](https://home.com) foo\n');
    });

    it('preserves literal entity text in a URL pasted over selected text', async () => {
        const muya = bootMuya('bar\n');
        const url = 'https://example.com/?x=1&copy;';
        const markdown = await paste(muya, contentBlocks(muya)[0], 0, 3, url);
        expect(tokenizer(markdown)[0]).toMatchObject({ type: 'link', href: url });
    });

    it('escapes parentheses in URL destinations', async () => {
        const muya = bootMuya('bar\n');
        expect(await paste(muya, contentBlocks(muya)[0], 0, 3, 'https://home.com/a(b)'))
            .toBe('[bar](https://home.com/a\\(b\\))\n');
    });

    it.each([
        ['foo bar', 4, 7, 'javascript:alert(1)'],
        ['foo bar', 4, 7, 'See https://home.com'],
        ['foo bar', 4, 7, 'https://home.com\nhttps://other.com'],
        ['foo bar', 4, 4, 'https://home.com'],
        ['foo bar', 3, 4, 'https://home.com'],
        ['foo\nbar', 0, 7, 'https://home.com'],
        ['foo **bar**', 5, 9, 'https://home.com'],
        ['foo `bar`', 5, 8, 'https://home.com'],
        ['foo $bar$', 5, 8, 'https://home.com'],
        ['foo [bar](https://old.com)', 5, 8, 'https://home.com'],
        ['foo ![bar](image.png)', 6, 9, 'https://home.com'],
        ['```\nbar\n```', 0, 3, 'https://home.com'],
    ])('leaves unsupported selection/payload on the normal path: %s', (source, start, end, url) => {
        const muya = bootMuya(`${source}\n`);
        const block = contentBlocks(muya).find(block => block.blockName !== 'language-input')!;
        stubSelection(muya, block, start, end);
        expect(tryPasteUrl(muya.editor.clipboard, block, url, PasteType.NORMAL)).toBe(false);
    });

    it('creates a link inside one table cell', async () => {
        const muya = bootMuya('| foo bar | other |\n| --- | --- |\n| x | y |\n');
        const block = contentBlocks(muya).find(block => block.text === 'foo bar')!;
        expect(await paste(muya, block, 4, 7, 'https://home.com')).toContain('foo [bar](https://home.com)');
    });

    it('does not wrap a reference link', () => {
        const muya = bootMuya('[bar][ref]\n\n[ref]: https://old.com\n');
        const block = contentBlocks(muya)[0];
        stubSelection(muya, block, 1, 4);
        expect(tryPasteUrl(muya.editor.clipboard, block, 'https://home.com', PasteType.NORMAL)).toBe(false);
    });

    it('does not handle a table rectangle or cross-block selection', () => {
        const muya = bootMuya('foo bar\n\nother\n');
        const block = contentBlocks(muya)[0];
        stubSelection(muya, block, 4, 7);
        vi.spyOn(muya.editor.selection.table, 'hasSelection', 'get').mockReturnValue(true);
        expect(tryPasteUrl(muya.editor.clipboard, block, 'https://home.com', PasteType.NORMAL)).toBe(false);
        vi.restoreAllMocks();
        const selection = muya.editor.selection.getSelection()!;
        muya.editor.selection.getSelection = () => ({ ...selection, isSelectionInSameBlock: false });
        expect(tryPasteUrl(muya.editor.clipboard, block, 'https://home.com', PasteType.NORMAL)).toBe(false);
    });

    it('does not overwrite a new selection while reading the clipboard', async () => {
        const muya = bootMuya('foo bar foo\n');
        const block = contentBlocks(muya)[0];
        stubSelection(muya, block, 4, 7);
        muya.options.clipboardText = async () => {
            stubSelection(muya, block, 8, 11);
            return 'https://home.com';
        };
        await muya.editor.clipboard.pasteFromClipboard();
        muya.editor.jsonState.flush();
        expect(muya.getMarkdown()).toBe('foo bar foo\n');
    });

    it('ignores a clipboard without supported content without erasing selected text', async () => {
        const muya = bootMuya('foo bar foo\n');
        expect(await paste(muya, contentBlocks(muya)[0], 4, 7, '')).toBe('foo bar foo\n');
    });

    it('keeps both sides of a range if an image path is unavailable', async () => {
        const muya = bootMuya('foo\n\nbar\n');
        selectAcross(muya);
        muya.options.clipboardFilePath = async () => '';
        await muya.editor.clipboard.pasteHandler(pasteEvent(''));
        muya.editor.jsonState.flush();
        expect(muya.getMarkdown()).toBe('foo\n\nbar\n');
        expect(muya.editor.selection.getSelection()?.isSelectionInSameBlock).toBe(false);
    });

    it.each(['image', 'html'])('does not cut either block while resolving %s', async (kind) => {
        const muya = bootMuya('foo\n\nbar\n');
        selectAcross(muya);
        if (kind === 'image')
            muya.options.clipboardFilePath = async () => 'image.png';
        const cut = vi.spyOn(muya.editor.clipboard, 'cutHandler');
        const pending = muya.editor.clipboard.pasteHandler(pasteEvent('replace'), 'replace', kind === 'html' ? '<b>replace</b>' : '');
        expect(cut).not.toHaveBeenCalled();
        contentBlocks(muya)[0].setCursor(2, 2, true);
        await pending;
        muya.editor.jsonState.flush();
        expect(muya.getMarkdown()).toBe('foo\n\nbar\n');
    });

    it('preserves an intervening edit even when the selection endpoints have not moved', async () => {
        const muya = bootMuya('foo\n\nmiddle\n\nbar\n');
        const [first, middle, last] = contentBlocks(muya);
        muya.editor.selection.setSelection(
            { block: first, path: first.path, offset: 1 },
            { block: last, path: last.path, offset: 1 },
        );
        muya.options.clipboardText = async () => {
            middle.text = 'edited';
            return 'X';
        };
        await muya.editor.clipboard.pasteFromClipboard();
        muya.editor.jsonState.flush();
        expect(muya.getMarkdown()).toBe('foo\n\nedited\n\nbar\n');
    });

    it('keeps a pending replacement atomic when a plain-text fallback is available', async () => {
        const muya = bootMuya('foo\n\nbar\n');
        selectAcross(muya);
        muya.options.clipboardFilePath = async () => '';
        await muya.editor.clipboard.pasteHandler(pasteEvent('X'));
        muya.editor.jsonState.flush();
        expect(muya.getMarkdown()).toBe('fXar\n');
    });

    it('accepts an HTML-only clipboard over a range', async () => {
        const muya = bootMuya('foo\n\nbar\n');
        selectAcross(muya);
        await muya.editor.clipboard.pasteHandler(pasteEvent(''), '', '<p>X</p>');
        muya.editor.jsonState.flush();
        expect(muya.getMarkdown()).toBe('fXar\n');
    });

    it.each([['', 'X'], ['plain', 'plain']])('pastes HTML in code only when plain text is missing (%s)', async (text, expected) => {
        const muya = bootMuya('```\nbar\n```\n');
        const block = contentBlocks(muya).find(block => block.text === 'bar')!;
        stubSelection(muya, block, 0, 3);
        await muya.editor.clipboard.pasteHandler(pasteEvent(text), text, '<p>X</p>');
        expect(block.text).toBe(expected);
    });

    it('stops after one cut if the cross-block selection remains', async () => {
        const muya = bootMuya('foo\n\nbar\n');
        const [first, last] = contentBlocks(muya);
        stubSelection(muya, first, 1, 2);
        const selection = muya.editor.selection.getSelection()!;
        muya.editor.selection.getSelection = () => ({
            ...selection,
            focus: { block: last, path: last.path, offset: 1 },
            isSelectionInSameBlock: false,
        });
        const cut = vi.spyOn(muya.editor.clipboard, 'cutHandler').mockImplementationOnce(() => {}).mockImplementation(() => {
            throw new Error('retried cut without progress');
        });

        await muya.editor.clipboard.pasteHandler(pasteEvent(''));
        await muya.editor.clipboard.pasteHandler(pasteEvent('\n'));
        expect(cut).not.toHaveBeenCalled();
        await muya.editor.clipboard.pasteHandler(pasteEvent('text'));
        expect(cut).toHaveBeenCalledTimes(1);
        expect(muya.getMarkdown()).toBe('foo\n\nbar\n');
    });

    it.each(['', 'image.png'])('ignores a stale target while reading the clipboard image path %s', async (path) => {
        const muya = bootMuya('foo bar foo\n');
        const block = contentBlocks(muya)[0];
        stubSelection(muya, block, 4, 7);
        muya.options.clipboardFilePath = async () => {
            stubSelection(muya, block, 8, 11);
            return path;
        };
        await muya.editor.clipboard.pasteHandler(pasteEvent('replacement'));
        muya.editor.jsonState.flush();
        expect(muya.getMarkdown()).toBe('foo bar foo\n');
    });

    it('plain-text paste still replaces the selection', async () => {
        const muya = bootMuya('foo bar foo\n');
        stubSelection(muya, contentBlocks(muya)[0], 4, 7);
        muya.options.clipboardText = async () => 'https://home.com';
        await muya.pasteAsPlainText();
        muya.editor.jsonState.flush();
        expect(muya.getMarkdown()).toBe('foo https://home.com foo\n');
    });
});
