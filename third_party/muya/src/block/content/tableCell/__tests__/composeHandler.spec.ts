// @vitest-environment happy-dom

import type Content from '../../../base/content';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Muya } from '../../../../muya';

// Empty cells share the soft-break composition anchor. An IME can insert
// before it or replace the seed entirely. Never strip the last user character.

const ZWSP = '\u200B';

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
    document.getSelection()?.removeAllRanges();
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

// Collect the table cell content blocks in document order.
function tableCells(muya: Muya): Content[] {
    const out: Content[] = [];
    const visit = (block: {
        constructor: { blockName?: string };
        children?: { forEach: (cb: (b: unknown) => void) => void };
    }) => {
        if (block.constructor.blockName === 'table.cell.content')
            out.push(block as unknown as Content);
        block.children?.forEach(b => visit(b as typeof block));
    };
    visit(muya.editor.scrollPage as unknown as Parameters<typeof visit>[0]);
    return out;
}

function flush(): Promise<void> {
    return new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
}

function composeEvent(type: 'compositionstart' | 'compositionend'): Event {
    return { type } as unknown as Event;
}

// A table with an empty first header cell and non-empty cells elsewhere.
const TABLE = '|  | b |\n| --- | --- |\n| c | d |\n';

describe('tableCellContent.composeHandler — empty-cell ZWSP guard', () => {
    it('compositionstart in an EMPTY cell places the caret before a zero-width space', async () => {
        const muya = bootMuya(TABLE);
        await flush();
        const cell = tableCells(muya)[0];
        expect(cell.text).toBe('');

        muya.editor.activeContentBlock = cell;
        cell.setCursor(0, 0, true);
        cell.composeHandler(composeEvent('compositionstart'));

        expect(cell.domNode!.textContent).toBe(ZWSP);
        expect(document.getSelection()?.anchorNode).toBe(cell.domNode!.firstChild);
        expect(document.getSelection()?.anchorOffset).toBe(0);
    });

    it('compositionstart in a NON-empty cell does NOT seed a zero-width space', async () => {
        const muya = bootMuya(TABLE);
        await flush();
        const cell = tableCells(muya)[1]; // header cell `b`
        expect(cell.text).toBe('b');
        const before = cell.domNode!.textContent;

        muya.editor.activeContentBlock = cell;
        cell.setCursor(1, 1, true);
        cell.composeHandler(composeEvent('compositionstart'));

        expect(cell.domNode!.textContent).not.toContain(ZWSP);
        expect(cell.domNode!.textContent).toBe(before);
    });

    it('compositionend strips the trailing seed, leaving the committed CJK text', async () => {
        const muya = bootMuya(TABLE);
        await flush();
        const cell = tableCells(muya)[0];
        muya.editor.activeContentBlock = cell;
        cell.setCursor(0, 0, true);

        cell.composeHandler(composeEvent('compositionstart'));
        const anchor = cell.domNode!.firstChild as Text;
        anchor.insertData(0, '你好');
        document.getSelection()?.collapse(anchor, 2);
        cell.composeHandler(new CompositionEvent('compositionend', { data: '你好' }));

        expect(cell.text).toBe('你好');
        expect(cell.text).not.toContain(ZWSP);
        expect(cell.domNode!.textContent).toBe('你好');
        const cursor = cell.getCursor();
        expect(cursor).not.toBeNull();
        expect(cursor!.start.offset).toBe('你好'.length);
    });

    it.each(['你好', '你好👩‍💻', '你\u200B好'])('keeps the final character when the IME replaces the seed with %s', async (text) => {
        const muya = bootMuya(TABLE);
        await flush();
        const cell = tableCells(muya)[0];
        cell.setCursor(0, 0, true);
        cell.composeHandler(composeEvent('compositionstart'));
        cell.domNode!.textContent = text;
        cell.setCursor(text.length, text.length);
        cell.composeHandler(new CompositionEvent('compositionend', { data: text }));
        expect(cell.text).toBe(text);
        expect(cell.domNode!.textContent).toBe(text);
    });

    it('removes the empty-cell seed without reclaiming a lost selection', async () => {
        const muya = bootMuya(TABLE);
        await flush();
        const cell = tableCells(muya)[0];
        cell.setCursor(0, 0, true);
        cell.composeHandler(composeEvent('compositionstart'));
        (cell.domNode!.firstChild as Text).insertData(0, '中文');
        document.getSelection()?.removeAllRanges();
        cell.finishComposition();
        expect(cell.text).toBe('中文');
        expect(cell.domNode!.textContent).toBe('中文');
        expect(document.getSelection()?.rangeCount).toBe(0);
    });
});
