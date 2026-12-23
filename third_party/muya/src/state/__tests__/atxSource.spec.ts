// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { Muya } from '../../muya';
import { splitAtxHeading } from '../headings';
import { MarkdownToState } from '../markdownToState';
import ExportMarkdown from '../stateToMarkdown';

const parser = new MarkdownToState();
const printer = new ExportMarkdown();
let editor: Muya | undefined;

afterEach(() => {
    editor?.destroy();
    editor = undefined;
    document.getSelection()?.removeAllRanges();
    vi.unstubAllGlobals();
});

function boot(markdown: string) {
    vi.stubGlobal('MUYA_VERSION', 'test');
    const host = document.createElement('div');
    document.body.appendChild(host);
    editor = new Muya(host, { markdown });
    editor.init();
    return editor;
}

describe('ATX heading source (#5878)', () => {
    it.each([
        '#\n',
        '# \t\n',
        '## #\n',
        '##   title  ###  \n',
        '  ###\ttitle\t##\t\n',
        '# body#\n',
        '# body \\#\n',
        '# title # #\n',
        '-\n    ## title\n\n  tail\n',
        '1.\n     ## title\n\n   tail\n',
    ])('preserves marker whitespace and container indentation for %j', (source) => {
        const state = parser.generate(source);
        expect(printer.generate(state)).toBe(source);
    });

    it('keeps the closing marker on the heading after Enter and undo', async () => {
        const original = '  ##  Hello world  ###  \n';
        const muya = boot(original);
        const content = muya.editor.scrollPage!.firstContentInDescendant()!;
        content.setCursor(11, 11, true);
        content.keydownHandler(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
        await vi.waitFor(() => expect(muya.getMarkdown()).toBe('  ##  Hello  ###  \n\n world\n'));
        muya.undo();
        await vi.waitFor(() => expect(muya.getMarkdown()).toBe(original));
    });

    it('omits closing hashes from the outline and keeps literal hashes in the body', () => {
        const muya = boot('## A# title  ###\n');
        expect(muya.getTOC()[0]).toMatchObject({ content: 'A# title', githubSlug: 'a-title' });
    });

    it.each([
        ['  ##\t title rest  ####  ', 11, { head: '  ##\t title', tail: ' rest', suffix: '  ####  ' }],
        ['# title # #', 7, { head: '# title', tail: ' #', suffix: ' #' }],
        ['# title \\#', 7, { head: '# title', tail: ' \\#', suffix: '' }],
    ])('separates only actual closing syntax during a structural edit: %j', (text, offset, expected) => {
        expect(splitAtxHeading(text, offset, offset)).toEqual(expected);
    });

    it.each([
        ['# title ###\n', 4, 4, 2, 2],
        ['# title  ###  \n', 4, 6, 2, 4],
        ['# title  ###  \n', 1, 12, 0, 5],
        ['# title  ###  \n', 6, 4, 4, 2],
    ])('maps conversion selection through the heading body: %j', async (source, start, end, expectedStart, expectedEnd) => {
        const muya = boot(source);
        muya.editor.scrollPage!.firstContentInDescendant()!.setCursor(start, end, true);
        muya.updateParagraph('paragraph');
        expect(muya.editor.selection.anchor?.offset).toBe(expectedStart);
        expect(muya.editor.selection.focus?.offset).toBe(expectedEnd);
        await vi.waitFor(() => expect(muya.getMarkdown()).toBe('title\n'));
    });

    it('preserves body selection when toggling off a closed heading', () => {
        const muya = boot('  ##   title  ###  \n');
        muya.editor.scrollPage!.firstContentInDescendant()!.setCursor(9, 11, true);
        muya.updateParagraph('heading 2');
        expect(muya.editor.selection.anchor?.offset).toBe(2);
        expect(muya.editor.selection.focus?.offset).toBe(4);
        expect(muya.editor.activeContentBlock?.text).toBe('title');
    });

    it('maps body selection across an ATX level change with retained closing syntax', async () => {
        const muya = boot('  ##   title  ###  \n');
        muya.editor.scrollPage!.firstContentInDescendant()!.setCursor(9, 11, true);
        muya.updateParagraph('heading 1');
        expect(muya.editor.selection.anchor?.offset).toBe(8);
        expect(muya.editor.selection.focus?.offset).toBe(10);
        await vi.waitFor(() => expect(muya.getMarkdown()).toBe('  #   title  ###  \n'));
    });

    it('keeps syntax endpoints when a list conversion leaves the heading text unchanged', () => {
        const muya = boot('- ## title ###\n');
        muya.editor.scrollPage!.firstContentInDescendant()!.setCursor(1, 12, true);
        muya.updateParagraph('ul-task');
        expect(muya.editor.activeContentBlock?.text).toBe('## title ###');
        expect(muya.editor.selection.anchor?.offset).toBe(1);
        expect(muya.editor.selection.focus?.offset).toBe(12);
    });
});
