// @vitest-environment happy-dom

import type Content from '../../block/base/content';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Muya } from '../../muya';
import { MAX_FULL_SEARCH_HIGHLIGHTS } from '../index';

// Coverage for the Search module (src/search/index.ts) — the find/replace
// engine the desktop "Find in document" / "Find and replace" surfaces drive.
// The module lives at muya.editor.searchModule and exposes search(value, opts),
// find('previous'|'next'), and replace(value, {isSingle, isRegexp}). Each match
// renders a highlight span into the live DOM: the active match gets
// `span.mu-highlight`, every other match gets `span.mu-selection`
// (Renderer.getHighlightClassName). block.update() patches the inline DOM
// synchronously, so the spans are queryable right after the call.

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

function placeCursorOnFirstBlock(muya: Muya): Content {
    const first = muya.editor.scrollPage!.firstContentInDescendant()!;
    muya.editor.activeContentBlock = first;
    return first;
}

function highlightCount(muya: Muya): number {
    return muya.domNode.querySelectorAll('span.mu-highlight').length;
}

function selectionCount(muya: Muya): number {
    return muya.domNode.querySelectorAll('span.mu-selection').length;
}

describe('find from the editing position', () => {
    it('starts at the caret, preserves it across queries and wraps around the document', () => {
        const muya = bootMuya('one hit\n\ntwo hit and hit\n');
        const block = muya.editor.scrollPage!.lastContentInDescendant()!;
        block.setCursor(8, 8, true);
        const search = muya.search('hi');
        expect(search.index).toBe(2);
        expect(search.search('hit').index).toBe(2);
        expect(search.find('next').index).toBe(0);
        expect(search.find('next').index).toBe(1);
        block.setCursor(block.text.length, block.text.length, true);
        expect(search.search('hit').index).toBe(0);
        expect(search.search('hit', { highlightIndex: 1 }).index).toBe(1);
    });

    it('resumes navigation from a manually moved cursor in either direction', () => {
        const muya = bootMuya('hit hit hit hit\n');
        const search = muya.search('hit');
        const block = search.matches[0].block;
        block.setCursor(8, 8, true);
        expect(search.find('next').index).toBe(2);
        expect(search.find('next').index).toBe(3);
        block.setCursor(4, 4, true);
        expect(search.find('previous').index).toBe(0);
        expect(search.find('previous').index).toBe(3);
    });

    it('navigates past the far edge of a manually selected range', () => {
        const muya = bootMuya('hit hit\n\nhit hit\n');
        const search = muya.search('hit');
        const first = search.matches[0].block;
        const last = search.matches[2].block;
        muya.editor.selection.adoptSelection(
            { block: last, offset: 3, path: last.path },
            { block: first, offset: 4, path: first.path },
        );
        expect(search.find('next').index).toBe(3);
    });
});

describe('Find across renders and hidden Markdown syntax', () => {
    it('refreshes the active match and case sensitivity on the new tree only', () => {
        const muya = bootMuya('Word\n\nword one\n\nword two\n');
        const search = muya.search('word', { isCaseSensitive: true });
        search.find('next');
        const previous = search.matches[1].block;
        const refreshed = vi.fn();
        muya.on('search-refreshed', refreshed);
        muya.setListIndentation(4);
        expect(search.matches).toHaveLength(2);
        expect(search.index).toBe(1);
        expect(search.matches[1].block).not.toBe(previous);
        expect(search.matches[1].block.domNode?.isConnected).toBe(true);
        expect(highlightCount(muya)).toBe(1);
        expect(selectionCount(muya)).toBe(1);
        expect(refreshed).toHaveBeenCalledOnce();
        muya.search('');
        muya.setListIndentation(2);
        expect(refreshed).toHaveBeenCalledOnce();
        expect(highlightCount(muya)).toBe(0);
    });

    it('keeps the same hit when an earlier paragraph gains or loses matches', () => {
        const muya = bootMuya('hit one\n\nhit two\n\nhit three\n');
        const search = muya.search('hit', { highlightIndex: 1 });
        const first = search.matches[0].block;
        const active = search.matches[1].block;
        first.text = 'hit and hit';
        search.refresh();
        expect(search.index).toBe(2);
        expect(search.matches[search.index].block).toBe(active);
        first.text = 'gone';
        search.refresh();
        expect(search.index).toBe(0);
        expect(search.matches[0].block).toBe(active);
        search.replace('found');
        expect(active.text).toBe('found two');
    });

    it('follows a shifted suffix but does not shift a hit before the edit', () => {
        const muya = bootMuya('hit then hit here\n');
        const search = muya.search('hit', { highlightIndex: 1 });
        const active = search.matches[1].block;
        active.text = 'new hit and hit then hit here';
        search.refresh();
        expect(search.index).toBe(2);
        active.text += ' hit here';
        search.refresh();
        expect(search.index).toBe(2);
        search.replace('found');
        expect(active.text).toBe('new hit and hit then found here hit here');
    });

    it('does not reactivate an insertion when an edit refreshes the query', () => {
        const muya = bootMuya('hit\n');
        const search = muya.search('hit');
        search.replace('hit hit');
        search.refresh();
        expect(search.index).toBe(-1);
        expect(highlightCount(muya)).toBe(0);
    });

    it('keeps a pending edit and adjusts the match index if the result set shrinks', () => {
        const muya = bootMuya('match\n\nmatch\n\nmatch\n');
        const search = muya.search('match', { highlightIndex: 2 });
        search.matches[0].block.text = 'edited';
        muya.setListIndentation(4);
        expect(muya.getMarkdown()).toContain('edited');
        expect(search.matches).toHaveLength(2);
        expect(search.index).toBe(1);
    });

    it('keeps highlight ranges for caret renders and drops them once the text changes', () => {
        const muya = bootMuya('R&amp;D and R&amp;D\n');
        const search = muya.search('amp');
        const block = search.matches[0].block;
        block.update();
        expect(muya.domNode.querySelectorAll('.mu-html-escape.mu-gray')).toHaveLength(2);
        expect(highlightCount(muya) + selectionCount(muya)).toBe(2);
        block.text = 'changed';
        block.update();
        expect(highlightCount(muya) + selectionCount(muya)).toBe(0);
    });

    it('reveals only matching syntax and hides it again after clearing', () => {
        const muya = bootMuya('Hello **word** and **other**\n\n[link](https://needle.test)\n');
        muya.search('word');
        expect(muya.domNode.querySelectorAll('.mu-remove.mu-gray')).toHaveLength(2);
        muya.search('needle');
        expect(muya.domNode.querySelector('.mu-link-in-bracket .mu-highlight')?.textContent).toBe('needle');
        muya.search('');
        expect(muya.domNode.querySelector('.mu-link-in-bracket')).toBeNull();
        expect(highlightCount(muya)).toBe(0);
    });

    it('leaves editable text around a selected match in image syntax until the caret departs', () => {
        const muya = bootMuya('before ![needle](pic.png) after\n');
        const block = muya.search('needle').matches[0].block;
        expect(muya.domNode.querySelector('.mu-image-source .mu-highlight')?.textContent).toBe('needle');
        muya.search('', { selectHighlight: true });
        expect(muya.editor.selection.getSelection()).toMatchObject({
            anchor: { offset: 9 }, focus: { offset: 15 },
        });
        expect(muya.domNode.querySelector('.mu-image-source')).not.toBeNull();
        block.setCursor(0, 0, true);
        expect(muya.domNode.querySelector('.mu-image-source')).toBeNull();
        expect(muya.domNode.querySelector('.mu-inline-image')).not.toBeNull();
    });
});

describe('search.search()', () => {
    it('keeps the editing cursor when clearing and navigating highlights', () => {
        const muya = bootMuya('apple \n\napple\n');
        const block = placeCursorOnFirstBlock(muya);
        block.setCursor(5, 5, true);
        const update = vi.spyOn(block, 'update');
        const search = muya.editor.searchModule;
        search.search('apple');
        const keepsCursor = () => update.mock.calls[update.mock.calls.length - 1]?.[0]?.block === block;
        expect(keepsCursor()).toBe(true);
        search.find('next');
        expect(keepsCursor()).toBe(true);
        search.search('');
        expect(keepsCursor()).toBe(true);
    });

    it('collects every match and highlights the first (one mu-highlight, rest mu-selection)', () => {
        const muya = bootMuya('apple banana apple cherry\n');
        placeCursorOnFirstBlock(muya);

        const search = muya.editor.searchModule;
        search.search('apple');

        expect(search.matches.length).toBe(2);
        expect(search.index).toBe(0);
        // First match active, second selected.
        expect(search.matches[0].start).toBe(0);
        expect(search.matches[1].start).toBe(13);

        // Active match -> span.mu-highlight, the remaining match -> span.mu-selection.
        expect(highlightCount(muya)).toBe(1);
        expect(selectionCount(muya)).toBe(search.matches.length - 1);
        expect(selectionCount(muya)).toBe(1);
    });

    it('clears highlights when searching for an empty value', () => {
        const muya = bootMuya('apple banana apple cherry\n');
        placeCursorOnFirstBlock(muya);

        const search = muya.editor.searchModule;
        search.search('apple');
        expect(highlightCount(muya)).toBe(1);

        search.search('');
        expect(search.matches.length).toBe(0);
        expect(search.index).toBe(-1);
        expect(highlightCount(muya)).toBe(0);
        expect(selectionCount(muya)).toBe(0);
    });

    it('can navigate the last match of a single long paragraph', () => {
        const text = 'a'.repeat(150_000);
        const muya = bootMuya(text + '\n');
        const search = muya.editor.searchModule;
        search.search('a').find('previous');
        expect(search.matches).toHaveLength(text.length);
        expect(search.matches[search.index].end).toBe(text.length);
    });

    it('keeps an exact large result set but renders only its active match', () => {
        const markdown = Array.from(
            { length: MAX_FULL_SEARCH_HIGHLIGHTS + 1 },
            (_, index) => `x result ${index}`,
        ).join('\n\n');
        const muya = bootMuya(markdown);
        placeCursorOnFirstBlock(muya);

        const search = muya.editor.searchModule;
        search.search('x');

        expect(search.matches.length).toBe(MAX_FULL_SEARCH_HIGHLIGHTS + 1);
        expect(highlightCount(muya)).toBe(1);
        expect(selectionCount(muya)).toBe(0);

        search.find('next');
        expect(search.index).toBe(1);
        expect(highlightCount(muya)).toBe(1);
        expect(selectionCount(muya)).toBe(0);
    });
});

describe('search.search() — regexp \\n matches on line breaks', () => {
    it('bands every soft line break and keeps the lines split', () => {
        const muya = bootMuya('line one\nline two\nline three\n');
        placeCursorOnFirstBlock(muya);

        const search = muya.editor.searchModule;
        search.search('\\n', { isRegexp: true });

        expect(search.matches.length).toBe(2);
        expect(highlightCount(muya)).toBe(1);
        expect(selectionCount(muya)).toBe(1);

        const breaks = muya.domNode.querySelectorAll('span.mu-soft-line-break');
        expect(breaks.length).toBe(2);
        expect(Array.from(breaks).every(el => el.textContent === '\n')).toBe(true);
        expect((muya.domNode.textContent ?? '').split('\n').length).toBe(3);
    });

    it('bands every hard line break', () => {
        const muya = bootMuya('line one  \nline two  \nline three\n');
        placeCursorOnFirstBlock(muya);

        const search = muya.editor.searchModule;
        search.search('\\n', { isRegexp: true });

        expect(search.matches.length).toBe(2);
        expect(highlightCount(muya)).toBe(1);
        expect(selectionCount(muya)).toBe(1);
        expect(muya.domNode.querySelectorAll('span.mu-hard-line-break').length).toBe(2);
    });
});

describe('search.search() — selectHighlight restores the editor cursor', () => {
    it('skips a detached active match when closing search (#5163)', () => {
        const muya = bootMuya('# foo\n\nbar\n');
        const search = muya.editor.searchModule;
        search.search('foo');
        expect(search.matches).toHaveLength(1);
        search.matches[0].block.parent!.remove();
        expect(() => search.search('', { selectHighlight: true })).not.toThrow();
        expect(search.matches).toEqual([]);
    });

    it('places the cursor on the last active match when closing the search bar (empty value + selectHighlight)', () => {
        const muya = bootMuya('apple banana apple cherry\n');
        const block = placeCursorOnFirstBlock(muya);

        const search = muya.editor.searchModule;
        search.search('apple');
        // Move the active match to the second "apple" (offset 13-18).
        search.find('next');
        expect(search.index).toBe(1);

        // Closing the search bar empties the search with selectHighlight, which
        // must drop the editor cursor back onto the last active match so the
        // user can keep typing where the highlight was.
        search.search('', { selectHighlight: true });

        expect(highlightCount(muya)).toBe(0);
        expect(muya.editor.activeContentBlock).toBe(block);
        expect(muya.editor.selection.anchorBlock).toBe(block);
        expect(muya.editor.selection.focusBlock).toBe(block);
        expect(muya.editor.selection.anchor!.offset).toBe(13);
        expect(muya.editor.selection.focus!.offset).toBe(18);
    });
});

describe('search.find() — cursor navigation across matches', () => {
    it('recovers when the configured highlight index is outside the result set', () => {
        const muya = bootMuya('x and x and x\n');
        placeCursorOnFirstBlock(muya);

        const search = muya.editor.searchModule;
        search.search('x', { highlightIndex: 100 });

        expect(search.index).toBe(0);
        expect(() => search.find('next')).not.toThrow();
        expect(search.index).toBe(1);
        expect(highlightCount(muya)).toBe(1);
    });

    it('wraps forward 0 -> 1 -> 2 -> 0 and backward 0 -> 2, moving the active mu-highlight', () => {
        const muya = bootMuya('x and x and x\n');
        placeCursorOnFirstBlock(muya);

        const search = muya.editor.searchModule;
        search.search('x');
        expect(search.matches.length).toBe(3);
        expect(search.index).toBe(0);
        expect(highlightCount(muya)).toBe(1);
        expect(selectionCount(muya)).toBe(2);

        // next three times wraps forward: 1, 2, 0
        search.find('next');
        expect(search.index).toBe(1);
        search.find('next');
        expect(search.index).toBe(2);
        search.find('next');
        expect(search.index).toBe(0);

        // The single active highlight follows the index.
        expect(highlightCount(muya)).toBe(1);
        expect(selectionCount(muya)).toBe(2);

        // previous from index 0 wraps backward to the last match (2).
        search.find('previous');
        expect(search.index).toBe(2);
        expect(highlightCount(muya)).toBe(1);
        expect(selectionCount(muya)).toBe(2);
    });

    it('redraws only the blocks whose active match changed', () => {
        const muya = bootMuya('x first\n\nx second\n\nx third\n');
        placeCursorOnFirstBlock(muya);

        const search = muya.editor.searchModule;
        search.search('x');
        const blocks = search.matches.map(match => match.block);
        const updateSpies = blocks.map(block => vi.spyOn(block, 'update'));

        search.find('next');

        expect(updateSpies[0]).toHaveBeenCalledTimes(1);
        expect(updateSpies[1]).toHaveBeenCalledTimes(1);
        expect(updateSpies[2]).not.toHaveBeenCalled();
        expect(highlightCount(muya)).toBe(1);
        expect(selectionCount(muya)).toBe(2);
    });
});

describe('search.replace() — replace all across multiple blocks', () => {
    it('replaces every occurrence of the needle in every block (replace-all flush)', async () => {
        const muya = bootMuya('x foo x foo end\n\n# foo here\n\n- foo\n');
        placeCursorOnFirstBlock(muya);

        const search = muya.editor.searchModule;
        search.search('foo');
        // Two in the paragraph, one in the heading, one in the list item.
        expect(search.matches.length).toBe(4);

        search.replace('BAR', { isSingle: false, isRegexp: false });

        // block.text writes are batched into the json state on the next rAF, so
        // wait for getMarkdown (which serializes the json state) to settle.
        await vi.waitFor(() => {
            const md = muya.getMarkdown();
            expect(md).not.toContain('foo');
        });

        const md = muya.getMarkdown();
        // Paragraph with two occurrences plus trailing text survives intact.
        expect(md).toContain('x BAR x BAR end');
        // Heading block.
        expect(md).toContain('# BAR here');
        // List item block.
        expect(md).toContain('- BAR');

        // A fresh search for the old needle finds nothing.
        search.search('foo');
        expect(search.matches.length).toBe(0);
    });
});

describe('search.replace() — single replace advances past the insertion', () => {
    it('leaves a single highlight in the next block after replacing a later result', () => {
        const muya = bootMuya('cat\n\ncat\n\n' + 'cat '.repeat(MAX_FULL_SEARCH_HIGHLIGHTS) + '\n');
        const search = muya.editor.searchModule;
        search.search('cat').find('next').replace('dog');
        expect(search.index).toBe(1);
        expect(highlightCount(muya)).toBe(1);
        search.search('');
        expect(highlightCount(muya)).toBe(0);
    });

    it('skips a new match spanning the left edge of the replacement', () => {
        const muya = bootMuya('aab ab\n');
        const search = muya.editor.searchModule;
        search.search('ab').replace('b');
        expect(search.matches[search.index].start).toBe(3);
        search.replace('done');
        muya.editor.jsonState.flush();
        expect(muya.getMarkdown()).toBe('ab done\n');
    });

    it('refreshes a stale result instead of overwriting newly typed text', () => {
        const muya = bootMuya('cat dog\n');
        const block = placeCursorOnFirstBlock(muya);
        const search = muya.editor.searchModule;
        search.search('cat');
        block.text = 'new cat dog';
        search.replace('bird');
        expect(block.text).toBe('new cat dog');
        expect(search.matches[0].start).toBe(4);
    });

    it('does not consume the same zero-width result repeatedly', () => {
        const muya = bootMuya('a a\n');
        const search = muya.editor.searchModule;
        search.search('(?=a)', { isRegexp: true });
        search.replace('x', { isRegexp: true });
        expect(search.matches[search.index].start).toBe(3);
        search.replace('x', { isRegexp: true });
        expect(search.index).toBe(-1);
        muya.editor.jsonState.flush();
        expect(muya.getMarkdown()).toBe('xa xa\n');
    });

    it('keeps the classic next-match behavior when the replacement is inert', () => {
        const muya = bootMuya('cat dog cat dog cat\n');
        placeCursorOnFirstBlock(muya);

        const search = muya.editor.searchModule;
        search.search('cat');
        expect(search.matches.length).toBe(3);
        expect(search.index).toBe(0);

        // Replacing the first match slides the former second match into
        // index 0, which stays active.
        search.replace('bird', { isSingle: true, isRegexp: false });
        expect(search.matches.length).toBe(2);
        expect(search.index).toBe(0);

        // Consuming the LAST match steps back to the one before it.
        search.find('next');
        expect(search.index).toBe(1);
        search.replace('bird', { isSingle: true, isRegexp: false });
        expect(search.matches.length).toBe(1);
        expect(search.index).toBe(0);
    });

    it('skips matches the replacement itself contains instead of compounding them', () => {
        const muya = bootMuya('cat dog cat\n');
        placeCursorOnFirstBlock(muya);

        const search = muya.editor.searchModule;
        search.search('cat');
        expect(search.matches.length).toBe(2);
        expect(search.index).toBe(0);

        // "wildcat" still contains "cat": the re-search finds it inside the
        // fresh insertion, and the active match must move PAST it to the
        // next original occurrence — not sit inside the text just inserted.
        search.replace('wildcat', { isSingle: true, isRegexp: false });
        expect(search.matches.length).toBe(2);
        expect(search.index).toBe(1);
        expect(search.matches[1].start).toBe('wildcat dog '.length);

        // The second replace consumes the LAST original occurrence. Every
        // surviving match now sits inside an insertion, so nothing may stay
        // auto-selected — the earlier clamp left the active match on the cat
        // inside the second wildcat, where a habitual third tap compounded
        // it to wildwildcat.
        search.replace('wildcat', { isSingle: true, isRegexp: false });
        expect(search.matches.length).toBe(2);
        expect(search.index).toBe(-1);

        // With no active match a further single replace is a no-op…
        search.replace('wildcat', { isSingle: true, isRegexp: false });

        // block.text writes land in the json state on flush.
        muya.editor.jsonState.flush();
        expect(muya.getMarkdown()).toContain('wildcat dog wildcat');
        expect(muya.getMarkdown()).not.toContain('wildwildcat');

        // …and the arrows deliberately navigate back into the survivors.
        search.find('next');
        expect(search.index).toBe(0);
    });
});

describe('search.replace() — undo boundaries under the cutoff/flush sequence', () => {
    // The mobile find bar wraps every replace in history.cutoff() +
    // jsonState.flush() + history.cutoff() so each user-visible replace
    // action is exactly one undo step, never coalesced with neighbours by
    // the history's time window.
    function replaceAsBoundary(muya: Muya, value: string, isSingle: boolean) {
        muya.editor.history.cutoff();
        muya.editor.searchModule.replace(value, { isSingle, isRegexp: false });
        muya.editor.jsonState.flush();
        muya.editor.history.cutoff();
    }

    it('reverts a whole replace-all in a single undo step', () => {
        const muya = bootMuya('foo a\n\n# foo b\n\n- foo c\n');
        placeCursorOnFirstBlock(muya);

        muya.editor.searchModule.search('foo');
        expect(muya.editor.searchModule.matches.length).toBe(3);

        replaceAsBoundary(muya, 'BAR', false);
        expect(muya.getMarkdown()).not.toContain('foo');

        muya.undo();
        const restored = muya.getMarkdown();
        expect(restored).toContain('foo a');
        expect(restored).toContain('# foo b');
        expect(restored).toContain('- foo c');
    });

    it('keeps two quick single replaces as two separate undo steps', () => {
        const muya = bootMuya('foo one foo two\n');
        placeCursorOnFirstBlock(muya);

        muya.editor.searchModule.search('foo');
        replaceAsBoundary(muya, 'BAR', true);
        replaceAsBoundary(muya, 'BAR', true);
        expect(muya.getMarkdown()).toContain('BAR one BAR two');

        // Both replaces ran inside the history's 1s coalescing window; the
        // explicit cutoffs must still keep them apart.
        muya.undo();
        expect(muya.getMarkdown()).toContain('BAR one foo two');

        muya.undo();
        expect(muya.getMarkdown()).toContain('foo one foo two');
    });
});

describe('search.replace() — regexp matches keep emoji whole', () => {
    it('replaces a whole emoji matched by a negated class', async () => {
        const muya = bootMuya('abc\u{1F642}\n');
        placeCursorOnFirstBlock(muya);

        const search = muya.editor.searchModule;
        search.search('[^a-z]', { isRegexp: true });
        expect(search.matches.map(m => m.match)).toEqual(['\u{1F642}']);

        search.replace('x', { isSingle: true, isRegexp: true });

        await vi.waitFor(() => {
            expect(muya.getMarkdown()).toBe('abcx\n');
        });
    });

    it('replaces a ZWJ sequence as one character', async () => {
        const family = '\u{1F9D1}\u200D\u{1F9D1}\u200D\u{1F9D2}\u200D\u{1F9D2}';
        const muya = bootMuya(`${family}z\n`);
        placeCursorOnFirstBlock(muya);

        const search = muya.editor.searchModule;
        search.search('.', { isRegexp: true });
        expect(search.matches.map(m => m.match)).toEqual([family, 'z']);

        search.replace('x', { isSingle: false, isRegexp: true });

        await vi.waitFor(() => {
            expect(muya.getMarkdown()).toBe('xx\n');
        });
    });

    it('does not find a code point inside a ZWJ sequence with a literal search', () => {
        const muya = bootMuya('\u{1F9D1}\u200D\u{1F9D1}\u200D\u{1F9D2}\u200D\u{1F9D2}\n');
        placeCursorOnFirstBlock(muya);

        const search = muya.editor.searchModule;
        search.search('\u{1F9D1}');
        expect(search.matches).toHaveLength(0);
    });
});

describe('search.replace() — a capture holding a dollar sign', () => {
    it('writes back a `$$` capture unchanged', async () => {
        const muya = bootMuya('The shell variable $$ holds the pid.\n');
        placeCursorOnFirstBlock(muya);

        const search = muya.editor.searchModule;
        search.search('(\\$\\$)', { isRegexp: true });
        expect(search.matches.map(m => m.match)).toEqual(['$$']);

        search.replace('`$1`', { isSingle: true, isRegexp: true });

        await vi.waitFor(() => {
            expect(muya.getMarkdown()).toBe('The shell variable `$$` holds the pid.\n');
        });
    });
});

describe('search.replace() — regexp capture groups', () => {
    it('expands every match with its own groups when replacing all', async () => {
        const muya = bootMuya('a1 b2\n\nc3\n');
        placeCursorOnFirstBlock(muya);

        const search = muya.editor.searchModule;
        search.search('([a-z])(\\d)', { isRegexp: true });
        search.find('next');

        search.replace('$2$1', { isSingle: false, isRegexp: true });

        await vi.waitFor(() => {
            expect(muya.getMarkdown()).toBe('1a 2b\n\n3c\n');
        });
    });

    it('expands only the active match when replacing one', async () => {
        const muya = bootMuya('a1 b2 c3\n');
        placeCursorOnFirstBlock(muya);

        const search = muya.editor.searchModule;
        search.search('([a-z])(\\d)', { isRegexp: true });
        search.find('next');

        search.replace('$2$1', { isSingle: true, isRegexp: true });
        expect(search.matches.map(m => m.match)).toEqual(['a1', 'c3']);
        expect(search.matches[search.index].match).toBe('c3');

        await vi.waitFor(() => {
            expect(muya.getMarkdown()).toBe('a1 2b c3\n');
        });
    });

    it('writes nothing for a group that did not take part in the match', async () => {
        const muya = bootMuya('color colour\n');
        placeCursorOnFirstBlock(muya);

        const search = muya.editor.searchModule;
        search.search('colo(u)?r', { isRegexp: true });

        search.replace('colo$1$1r', { isSingle: false, isRegexp: true });

        await vi.waitFor(() => {
            expect(muya.getMarkdown()).toBe('color colouur\n');
        });
    });
});
