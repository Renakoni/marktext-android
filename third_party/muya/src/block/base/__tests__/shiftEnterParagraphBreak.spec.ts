// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { Muya } from '../../../muya';

let muya: Muya;

function boot(markdown: string) {
    vi.stubGlobal('MUYA_VERSION', 'test');
    const host = document.createElement('div');
    document.body.appendChild(host);
    muya = new Muya(host, { markdown });
    muya.init();
    return muya.editor.scrollPage!.firstContentInDescendant()!;
}

afterEach(() => {
    muya.destroy();
    document.getSelection()?.removeAllRanges();
    vi.unstubAllGlobals();
});

async function shiftEnter() {
    muya.editor.activeContentBlock!.keydownHandler(new KeyboardEvent('keydown', {
        key: 'Enter',
        shiftKey: true,
        cancelable: true,
    }));
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
}

describe('Shift+Enter in paragraphs and Setext headings (#5300)', () => {
    it.each([[3, 6], [6, 3]])('collapses a replaced selection (%i, %i) before the suffix', async (start, end) => {
        const content = boot('abcXYZdef\n');
        content.setCursor(start, end, true);
        await shiftEnter();
        expect(content.text).toBe('abc\ndef');
        expect(content.getCursor()).toMatchObject({ isCollapsed: true, start: { offset: 4 } });
    });

    it.each([
        ['abc\n \t', 'abc'],
        ['abc  \n', 'abc'],
        ['abc\\\n', 'abc'],
        ['abc\\\\\n', 'abc\\\\'],
    ])('splits after %j and removes only the break marker', async (text, expected) => {
        const content = boot('abc\n');
        content.text = text;
        content.setCursor(text.length, text.length, true);
        await shiftEnter();
        expect(muya.getState()).toMatchObject([
            { name: 'paragraph', text: expected },
            { name: 'paragraph', text: '' },
        ]);
    });

    it('preserves unselected text when splitting at an existing soft break', async () => {
        const content = boot('abc\nXYZdef\n');
        content.setCursor(4, 7, true);
        await shiftEnter();
        expect(muya.getState()).toMatchObject([
            { name: 'paragraph', text: 'abc' },
            { name: 'paragraph', text: 'def' },
        ]);
        expect(muya.editor.activeContentBlock!.getCursor()?.start.offset).toBe(0);
    });

    it.each([
        ['- abc\n', 'bullet-list', 'list-item'],
        ['> abc\n', 'block-quote', 'paragraph'],
    ])('uses the normal Enter behavior inside %s', async (markdown, parent, child) => {
        const content = boot(markdown);
        content.setCursor(3, 3, true);
        await shiftEnter();
        await shiftEnter();
        expect(muya.getState()).toMatchObject([{ name: parent, children: [{ name: child }, { name: child }] }]);
    });

    it('keeps the heading when splitting a Setext heading', async () => {
        const content = boot('abc\n===\n');
        content.setCursor(3, 3, true);
        await shiftEnter();
        await shiftEnter();
        expect(muya.getState()).toMatchObject([
            { name: 'setext-heading', text: 'abc' },
            { name: 'paragraph', text: '' },
        ]);
    });

    it('undoes the split separately from the first soft break', async () => {
        const content = boot('abc\n');
        content.setCursor(3, 3, true);
        await shiftEnter();
        await shiftEnter();
        muya.undo();
        await vi.waitFor(() => expect(muya.getState()).toMatchObject([{ name: 'paragraph', text: 'abc\n' }]));
    });
});
