import type Content from '../block/base/content';
import type TreeNode from '../block/base/treeNode';
import type { IHighlight } from '../inlineRenderer/types';
import type { Muya } from '../muya';
import type { IMatch, ISearchOption } from './types';
import { DEFAULT_SEARCH_OPTIONS } from '../config';
import { buildRegexValue, matchString } from '../utils/search';

// Re-rendering inline DOM is substantially more expensive than collecting
// matches on Android WebView. Above this bound, keep the exact result set and
// navigation but render only the active match instead of blocking on hundreds
// or thousands of background highlights.
export const MAX_FULL_SEARCH_HIGHLIGHTS = 100;

export class Search {
    private _value: string = '';
    private _matchesByBlock = new Map<Content, IMatch[]>();
    public matches: IMatch[] = [];
    public index: number = -1;

    get value() {
        return this._value;
    }

    private get _scrollPage() {
        return this._muya.editor.scrollPage;
    }

    constructor(private _muya: Muya) {}

    // Drop match state when the document is replaced (e.g. a tab switch), so
    // stale matches don't reference the previous document's blocks (#1932).
    reset() {
        this._value = '';
        this._matchesByBlock.clear();
        this.matches = [];
        this.index = -1;
    }

    private _highlightBlocks(): Iterable<Content> {
        if (this.matches.length <= MAX_FULL_SEARCH_HIGHLIGHTS)
            return this._matchesByBlock.keys();

        const active = this.matches[this.index];
        return active ? [active.block] : [];
    }

    private _updateMatches(blocks: Iterable<Content> = this._highlightBlocks()) {
        const active = this.matches[this.index];
        const activeOnly = this.matches.length > MAX_FULL_SEARCH_HIGHLIGHTS;

        for (const block of blocks) {
            if (!block.outMostBlock)
                continue;

            const highlights: IHighlight[] = [];
            if (activeOnly) {
                if (active?.block === block)
                    highlights.push({ start: active.start, end: active.end, active: true });
            }
            else {
                for (const match of this._matchesByBlock.get(block) ?? [])
                    highlights.push({ start: match.start, end: match.end, active: match === active });
            }

            // Search also refreshes while typing. Preserve the active syntax
            // and trailing spaces at the editing caret (#6026).
            const cursor = block.getCursor();
            block.update(cursor ? { ...cursor, block } : undefined, highlights);
            if (cursor)
                block.setCursor(cursor.anchor.offset, cursor.focus.offset);

            if (block.parent?.active && block !== active?.block && !cursor)
                block.blurHandler();

            if (block === active?.block)
                block.focusHandler();
        }
    }

    private _innerReplace(matches: IMatch[], replacementOf: (match: IMatch) => string) {
        if (!matches.length)
            return;

        let tempText = '';
        let lastBlock = matches[0].block;
        let lastEnd = 0;

        for (const match of matches) {
            const { start, end, block } = match;
            if (lastBlock !== block) {
                if (lastBlock)
                    lastBlock.text = tempText + lastBlock.text.substring(lastEnd);

                tempText = '';
                lastEnd = 0;
                lastBlock = block;
            }

            tempText += block.text.substring(lastEnd, start);
            tempText += replacementOf(match);
            lastEnd = end;
        }

        lastBlock.text = tempText + lastBlock.text.substring(lastEnd);
    }

    replace(
        replaceValue: string,
        opt: ISearchOption & { isSingle?: boolean } = { isSingle: true, isRegexp: false },
    ) {
        const { isSingle = true, ...rest } = opt;
        const options = Object.assign({}, DEFAULT_SEARCH_OPTIONS, rest);
        const { matches, index } = this;
        const value = this._value;

        // A single replace needs an active match to consume; index is -1
        // after a previous replace exhausted every match outside its own
        // insertion (see below). find() navigates out of that state.
        if (isSingle && index < 0)
            return this;

        if (matches.length) {
            const replacementOf = (match: IMatch) => options.isRegexp ? buildRegexValue(match, replaceValue) : replaceValue;

            if (isSingle) {
                const inserted = replacementOf(matches[index]);
                this._innerReplace([matches[index]], () => inserted);

                // After the re-search the match array is [before (index
                // entries), inserted (matches the replacement itself
                // contains), after]. The active match must never land inside
                // an insertion — a replacement that still contains the query
                // (cat -> wildcat) would otherwise compound the same spot on
                // every tap. Prefer the first match after the insertion. When
                // none remains: an inert replacement steps back to the last
                // match before it (the classic behavior — nothing it could
                // select is ever an insertion), while a query-containing one
                // deselects (-1), because earlier "before" matches may be
                // this session's own previous insertions. The surviving
                // highlights stay reachable through deliberate arrow
                // navigation, and find() recovers from -1.
                const inside = matchString(inserted, value, options).length;
                this.search(value, { ...options, highlightIndex: -1 });
                const total = this.matches.length;
                let desired = index + inside;
                if (desired > total - 1)
                    desired = inside === 0 ? index - 1 : -1;
                if (desired !== this.index) {
                    this.index = desired;
                    this._updateMatches();
                }
            }
            else {
                // replace all
                this._innerReplace(matches, replacementOf);
                this.search(value, { ...options, highlightIndex: -1 });
            }
        }

        return this;
    }

    /**
     * Find preview or next value, and highlight it.
     * @param {string} action : previous or next.
     */
    find(action: 'previous' | 'next'): this {
        const { matches } = this;
        let { index } = this;
        const len = matches.length;

        if (!len)
            return this;

        index = action === 'next' ? index + 1 : index - 1;

        if (index < 0)
            index = len - 1;

        if (index >= len)
            index = 0;

        const previousBlock = matches[this.index]?.block;
        this.index = index;
        const changedBlocks = new Set<Content>([matches[index].block]);
        if (previousBlock)
            changedBlocks.add(previousBlock);
        this._updateMatches(changedBlocks);

        return this;
    }

    /**
     * Search value in current document.
     * @param {string} value
     * @param {object} opts
     */
    search(value: string, opts = {}) {
        const matches: IMatch[] = [];
        const options = Object.assign({}, DEFAULT_SEARCH_OPTIONS, opts);
        const { highlightIndex, selectHighlight } = options;
        let index = -1;

        // The currently active match, captured before it is cleared below, so a
        // `selectHighlight` request can drop the cursor back onto it when the
        // new search has no match of its own (e.g. closing the search bar).
        const prevActiveMatch = this.matches[this.index];

        // Refresh both sets once. Clearing first would detach the live caret
        // before the newly matching text was rendered.
        const changedBlocks = new Set(this._highlightBlocks());

        // Highlight current search.
        if (value) {
            // Search walks the LIVE tree; a progressive mount still in flight
            // would silently drop tail matches (#4887). Searching is an
            // explicit user action, so completing the mount here is the
            // documented trade.
            this._scrollPage?.flushPendingMount();
            this._scrollPage?.depthFirstTraverse((block: TreeNode) => {
                if (block.isContent()) {
                    const { text } = block;
                    if (text && typeof text === 'string') {
                        for (const { index, match, subMatches } of matchString(text, value, options))
                            matches.push({ block, start: index, end: index + match.length, match, subMatches });
                    }
                }
            });
        }

        if (highlightIndex >= 0 && highlightIndex < matches.length) {
            // If set a valid highlight index, highlight that match.
            index = highlightIndex;
        }
        else if (matches.length) {
            // highlight the first word that matches.
            index = 0;
        }

        const matchesByBlock = new Map<Content, IMatch[]>();
        for (const match of matches) {
            const blockMatches = matchesByBlock.get(match.block);
            if (blockMatches)
                blockMatches.push(match);
            else
                matchesByBlock.set(match.block, [match]);
        }

        Object.assign(this, {
            _value: value,
            _matchesByBlock: matchesByBlock,
            matches,
            index,
        });

        for (const block of this._highlightBlocks())
            changedBlocks.add(block);
        this._updateMatches(changedBlocks);

        // Restore the editor cursor onto the active match. Mirrors muyajs's
        // `render(selectHighlight)` -> `setCursor()` path: closing the search
        // bar empties the search with `selectHighlight`, which must place the
        // cursor where the highlight was so the user can keep typing there.
        if (selectHighlight) {
            const activeMatch = matches[index] ?? prevActiveMatch;
            if (activeMatch?.block.outMostBlock) {
                const { block, start, end } = activeMatch;
                block.setCursor(start, end, true);
            }
        }

        return this;
    }
}
