// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Muya } from '../../muya';

// Coverage for the selection-change payload extras added for the
// muyajs -> @muyajs/core desktop migration: `cursorCoords` (typewriter-mode
// scrolling) and `formats` (active inline formats, for lighting up the
// desktop toolbar). The legacy engine put both on its `selectionChange`
// event; the desktop reads `changes.cursorCoords.y` and the format list.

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

describe('cross-paragraph drag selection', () => {
    function startDrag() {
        const muya = bootMuya('before\n\nfirst\n\nlast\n');
        const page = muya.editor.scrollPage!;
        const before = page.firstContentInDescendant()!;
        const first = before.outMostBlock!.next!.firstContentInDescendant()!;
        const last = page.lastContentInDescendant()!;
        const mouse = (type: string) => {
            const event = new MouseEvent(type, { bubbles: true });
            // happy-dom omits the MouseEvent.x alias checked by isMouseEvent.
            if (!('x' in event))
                Object.defineProperty(event, 'x', { value: 0 });
            muya.domNode.dispatchEvent(event);
        };
        mouse('mousedown');
        muya.editor.selection.setSelection(
            { offset: 1, block: first, path: first.path },
            { offset: 2, block: last, path: last.path },
        );
        expect(muya.editor.selection.getSelection()?.isSelectionInSameBlock).toBe(false);
        mouse('mousemove');
        return { muya, mouse, before, first, last };
    }

    it.each(['mouseup', 'mouseleave'])('ignores either detached endpoint on %s', (event) => {
        for (const removeAnchor of [true, false]) {
            const { muya, mouse, first, last } = startDrag();
            const survivor = removeAnchor ? last : first;
            (removeAnchor ? first : last).outMostBlock!.remove();
            survivor.setCursor(2, 2, true);
            mouse(event);
            expect(muya.editor.selection.anchorBlock).toBe(survivor);
            expect(muya.editor.selection.focusBlock).toBe(survivor);
            expect(muya.editor.selection.getSelection()?.isCollapsed).toBe(true);
        }
    });

    it('does not resurrect a cross-block selection after dragging back into the first paragraph', () => {
        const { muya, mouse, first } = startDrag();
        first.setCursor(1, 3, true);
        mouse('mousemove');
        mouse('mouseup');
        expect(muya.editor.selection.focusBlock).toBe(first);
        expect(muya.editor.selection.getSelection()?.focus.offset).toBe(3);
    });

    it('uses updated paths when a preceding paragraph was removed', () => {
        const { muya, mouse, before, first, last } = startDrag();
        before.outMostBlock!.remove();
        mouse('mouseup');
        expect(muya.editor.selection.anchorPath).toEqual(first.path);
        expect(muya.editor.selection.focusPath).toEqual(last.path);
        expect(muya.editor.selection.anchor?.offset).toBe(1);
        expect(muya.editor.selection.focus?.offset).toBe(2);
    });

    it('discards a pending drag on a document switch', () => {
        const { muya, mouse } = startDrag();
        muya.setContent('replacement');
        mouse('mouseleave');
        expect(muya.editor.selection.anchorBlock).toBeNull();
        expect(muya.editor.selection.focusBlock).toBeNull();
    });
});

describe('selection-change payload', () => {
    it('reports whether the caret came from a user pointer or a programmatic selection', () => {
        const muya = bootMuya('hello world\n');
        const first = muya.editor.scrollPage!.firstContentInDescendant()!;
        const sources: unknown[] = [];
        muya.on('selection-change', (payload: unknown) => {
            sources.push((payload as Record<string, unknown>).source);
        });

        const point = { offset: 2, block: first, path: first.path };
        muya.editor.selection.setSelection(point, point);
        muya.editor.selection.adoptSelection(point, point, 'user-pointer');

        expect(sources).toEqual(['programmatic', 'user-pointer']);
    });

    it('includes cursorCoords and a formats array', () => {
        const muya = bootMuya('hello world\n');
        const first = muya.editor.scrollPage!.firstContentInDescendant()!;

        let payload: Record<string, unknown> | null = null;
        muya.on('selection-change', (p: unknown) => {
            payload = p as Record<string, unknown>;
        });

        muya.editor.selection.setSelection(
            { offset: 0, block: first, path: first.path },
            { offset: 5, block: first, path: first.path },
        );

        expect(payload).not.toBeNull();
        // cursorCoords is a DOMRect | null (null under happy-dom, which has no
        // real layout) — assert the key is present so the desktop typewriter
        // path always receives it.
        expect(payload!).toHaveProperty('cursorCoords');
        expect(Array.isArray(payload!.formats)).toBe(true);
    });

    it('reports the active inline format when the cursor is inside bold text', () => {
        const muya = bootMuya('**bold**\n');
        const first = muya.editor.scrollPage!.firstContentInDescendant()!;

        let payload: Record<string, unknown> | null = null;
        muya.on('selection-change', (p: unknown) => {
            payload = p as Record<string, unknown>;
        });

        // `**bold**` — place the selection inside the bolded word (offsets 3–5).
        muya.editor.selection.setSelection(
            { offset: 3, block: first, path: first.path },
            { offset: 5, block: first, path: first.path },
        );

        expect(payload).not.toBeNull();
        const formats = payload!.formats as Array<{ type: string }>;
        expect(formats.some(f => f.type === 'strong')).toBe(true);
    });

    it('reports BOTH strong and em when the cursor is inside overlapping markers', () => {
        // `**_x_**` nests an emphasis token inside a strong token. With the
        // selection inside the shared `x`, `getFormatsInRange` recurses into the
        // strong token's children and surfaces both inline formats so the
        // desktop toolbar lights up bold AND italic at once.
        const muya = bootMuya('**_x_**\n');
        const first = muya.editor.scrollPage!.firstContentInDescendant()!;

        let payload: Record<string, unknown> | null = null;
        muya.on('selection-change', (p: unknown) => {
            payload = p as Record<string, unknown>;
        });

        // Text is `**_x_**`: `**_` is offsets 0-3, the `x` is offset 3-4, the
        // closing `_**` is 4-7. Select just the `x` (3..4) — inside both ranges.
        muya.editor.selection.setSelection(
            { offset: 3, block: first, path: first.path },
            { offset: 4, block: first, path: first.path },
        );

        expect(payload).not.toBeNull();
        const formats = (payload!.formats as Array<{ type: string }>).map(f => f.type);
        expect(formats).toContain('strong');
        expect(formats).toContain('em');
    });

    it('forwards the caret rect with a numeric cursorCoords.y for typewriter scrolling', () => {
        // happy-dom has no real layout, so `range.getClientRects()` returns an
        // empty list and `getCursorCoords()` yields null. Stub the Range rects
        // with a numeric `.y` to prove the engine forwards it unchanged — this
        // is the value the desktop typewriter scroll reads as `cursorCoords.y`.
        const muya = bootMuya('hello world\n');
        const first = muya.editor.scrollPage!.firstContentInDescendant()!;

        let payload: Record<string, unknown> | null = null;
        muya.on('selection-change', (p: unknown) => {
            payload = p as Record<string, unknown>;
        });

        const fakeRect = { x: 7, y: 123, width: 1, height: 18, top: 123, left: 7, right: 8, bottom: 141 } as DOMRect;
        const fakeRects = Object.assign([fakeRect], { item: (i: number) => [fakeRect][i] ?? null }) as unknown as DOMRectList;
        const original = Range.prototype.getClientRects;
        Range.prototype.getClientRects = function getClientRects(): DOMRectList {
            return fakeRects;
        };

        try {
            muya.editor.selection.setSelection(
                { offset: 0, block: first, path: first.path },
                { offset: 5, block: first, path: first.path },
            );
        }
        finally {
            Range.prototype.getClientRects = original;
        }

        expect(payload).not.toBeNull();
        const cursorCoords = payload!.cursorCoords as DOMRect;
        expect(cursorCoords).not.toBeNull();
        expect(typeof cursorCoords.y).toBe('number');
        expect(cursorCoords.y).toBe(123);
    });
});
