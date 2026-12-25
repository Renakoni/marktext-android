import type Content from '../block/base/content';
import type TreeNode from '../block/base/treeNode';
import type { IHighlight } from '../inlineRenderer/types';
import type { Muya } from '../muya';
import type { IMatch, ISearchOption } from './types';
import { unfoldAllSections } from '../block/folding';
import { DEFAULT_SEARCH_OPTIONS } from '../config';
import { buildRegexValue } from '../utils/search';
import { matchBlock } from './blockMatches';

// Re-rendering inline DOM is substantially more expensive than collecting
// matches on Android WebView. Above this bound, keep the exact result set and
// navigation but render only the active match instead of blocking on hundreds
// or thousands of background highlights.
export const MAX_FULL_SEARCH_HIGHLIGHTS = 100;

interface ISearchPoint {
    block: Content;
    offset: number;
}

function comparePoints(a: ISearchPoint, b: ISearchPoint): number {
    if (a.block === b.block)
        return a.offset - b.offset;
    return a.block.domNode!.compareDocumentPosition(b.block.domNode!) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
}

export class Search {
    private _lastRange?: [ISearchPoint, ISearchPoint];
    private _value: string = '';
    private _options: ISearchOption = {};
    private _rendered = new WeakMap<Content, { text: string; highlights: IHighlight[] }>();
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

    // The find field owns DOM focus. Use Muya's cached editor endpoints,
    // ordered in document order even for a backwards selection.
    private _range(): [ISearchPoint, ISearchPoint] | undefined {
        const { anchorBlock, focusBlock, anchor, focus } = this._muya.editor.selection;
        if (!anchor || !focus || !anchorBlock?.domNode || !focusBlock?.domNode
            || !this._muya.domNode.contains(anchorBlock.domNode) || !this._muya.domNode.contains(focusBlock.domNode))
            return;
        const a = { block: anchorBlock, offset: anchor.offset };
        const b = { block: focusBlock, offset: focus.offset };
        return comparePoints(a, b) <= 0 ? [a, b] : [b, a];
    }

    private _fromPoint(matches: IMatch[], point: ISearchPoint, previous = false): number {
        if (previous) {
            for (let i = matches.length - 1; i >= 0; i--) {
                const match = matches[i];
                if (comparePoints({ block: match.block, offset: match.end }, point) <= 0)
                    return i;
            }
            return matches.length - 1;
        }

        const index = matches.findIndex(match => comparePoints({ block: match.block, offset: match.start }, point) >= 0);
        return index < 0 ? 0 : index;
    }

    // Drop match state when the document is replaced (e.g. a tab switch), so
    // stale matches don't reference the previous document's blocks (#1932).
    reset() {
        this._lastRange = undefined;
        this._value = '';
        this._options = {};
        this._rendered = new WeakMap();
        this._matchesByBlock.clear();
        this.matches = [];
        this.index = -1;
    }

    renderedHighlights(block: Content): IHighlight[] {
        const rendered = this._rendered.get(block);
        return rendered?.text === block.text ? rendered.highlights : [];
    }

    refresh() {
        if (!this._value)
            return;
        this._search(this._value, { ...this._options, selectHighlight: false }, 'refresh');
        this._muya.eventCenter.emit('search-refreshed', this);
    }

    private _highlightBlocks(): Iterable<Content> {
        if (this.matches.length <= MAX_FULL_SEARCH_HIGHLIGHTS)
            return this._matchesByBlock.keys();

        const active = this.matches[this.index];
        return active ? [active.block] : [];
    }

    private _updateMatches(blocks: Iterable<Content>, restore?: IMatch) {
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

            // A blur or caret render may immediately draw this same block again.
            if (highlights.length)
                this._rendered.set(block, { text: block.text, highlights });
            else
                this._rendered.delete(block);

            // Keep Android's find input and its IME selection intact. A reading
            // highlight only needs a render, never an editing caret or focus.
            if (this._muya.isReadOnly) {
                block.update({}, highlights);
                if (block === restore?.block && this._muya.hasFocus())
                    this._muya.editor.selection.setSelection(
                        { block, path: block.path, offset: restore.start },
                        { block, path: block.path, offset: restore.end },
                    );
                continue;
            }

            // Restore in one render so a matching image stays editable while
            // the caret is being placed inside its Markdown source.
            if (block === restore?.block) {
                block.setCursor(restore.start, restore.end, true);
                continue;
            }

            // Search also refreshes while typing. Preserve the active syntax
            // and trailing spaces at the editing caret (#6026).
            const cursor = block.getCursor();
            block.update(cursor ? { ...cursor, block } : undefined, highlights);
            if (cursor)
                block.setCursor(cursor.anchor.offset, cursor.focus.offset);

            if (block.parent?.active && block !== active?.block && !cursor)
                block.blurHandler();

            if (block === active?.block) {
                block.focusHandler();
            }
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
        if (!this._muya.canMutate)
            return this;
        const { isSingle = true, ...rest } = opt;
        const options = Object.assign({}, DEFAULT_SEARCH_OPTIONS, rest);
        const { matches, index } = this;
        const value = this._value;

        // A single replace needs an active match to consume; index is -1
        // after a previous replace exhausted every match outside its own
        // insertion (see below). find() navigates out of that state.
        if (isSingle && index < 0)
            return this;

        const selected = isSingle ? [matches[index]] : matches;
        if (!selected.length)
            return this;

        // A native edit or undo may arrive before the find bar refreshes.
        if (selected.some(({ block, start, end, match }) => !block.outMostBlock || block.text.slice(start, end) !== match))
            return this.search(value, options);

        const replacementOf = (match: IMatch) => options.isRegexp ? buildRegexValue(match, replaceValue) : replaceValue;
        if (!isSingle) {
            this._innerReplace(selected, replacementOf);
            return this.search(value, options);
        }

        const target = selected[0];
        const inserted = replacementOf(target);
        this._innerReplace(selected, () => inserted);
        return this._search(value, options, { target, end: target.start + inserted.length });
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

        const range = this._range();
        const last = this._lastRange;
        if (range && (!last || range.some((point, i) => point.block !== last[i].block || point.offset !== last[i].offset))) {
            // A manual move starts a new navigation sequence. Subsequent
            // arrow presses continue from the result, not the unchanged caret.
            index = action === 'next'
                ? this._fromPoint(matches, range[1])
                : this._fromPoint(matches, range[0], true);
        }
        else {
            index = action === 'next' ? index + 1 : index - 1;
        }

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
        this._lastRange = this._range();

        return this;
    }

    /**
     * Search value in current document.
     * @param {string} value
     * @param {object} opts
     */
    search(value: string, opts: ISearchOption = {}) {
        return this._search(value, opts);
    }

    private _search(value: string, opts: ISearchOption, change?: { target: IMatch; end: number } | 'refresh') {
        const replacement = change === 'refresh' ? undefined : change;
        const matches: IMatch[] = [];
        const options = Object.assign({}, DEFAULT_SEARCH_OPTIONS, opts);
        const { highlightIndex, selectHighlight } = options;
        let index = -1;
        let overlapsInsertion = false;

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
            if (this._scrollPage)
                unfoldAllSections(this._scrollPage);
            this._scrollPage?.depthFirstTraverse((block: TreeNode) => {
                if (block.isContent()) {
                    const { text } = block;
                    // Select the first match past a single replacement before
                    // painting. A new match can span either insertion boundary.
                    const atTarget = replacement?.target.block === block;
                    if (atTarget)
                        index = matches.length;
                    if (text && typeof text === 'string') {
                        for (const match of matchBlock(block, value, options, this._muya.isReadOnly)) {
                            const { start, end } = match;
                            matches.push(match);
                            if (atTarget && (start < replacement.end || (!replacement.target.match && start === replacement.end))) {
                                index = matches.length;
                                overlapsInsertion = end > replacement.target.start || !replacement.target.match;
                            }
                        }
                    }
                }
            });
        }

        if (replacement) {
            // Only step back when doing so cannot compound the insertion.
            if (index >= matches.length)
                index = overlapsInsertion ? -1 : matches.length - 1;
        }
        else if (change === 'refresh' && this.matches.length) {
            // The ordinal can change when an earlier block gains or loses
            // matches. Prefer the same range, including an unchanged suffix
            // moved by an edit earlier in this block.
            if (prevActiveMatch) {
                const { block, start, end } = prevActiveMatch;
                const before = this._rendered.get(block)?.text;
                let offset = start;
                if (before !== undefined && before !== block.text
                    && !block.text.startsWith(before.slice(0, end))
                    && block.text.endsWith(before.slice(start))) {
                    offset += block.text.length - before.length;
                }
                index = matches.findIndex(match => match.block === block && match.start === offset && match.end === offset + end - start);
                // Renderer rebuilds replace the blocks. Fall back to the
                // previous ordinal only when the old range no longer exists.
                if (index < 0)
                    index = Math.min(this.index, matches.length - 1);
            }
            // Preserve -1 after replacing the last original occurrence.
        }
        else if (highlightIndex >= 0 && highlightIndex < matches.length) {
            // If set a valid highlight index, highlight that match.
            index = highlightIndex;
        }
        else if (matches.length) {
            const start = this._range()?.[0];
            index = start ? this._fromPoint(matches, start) : 0;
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
            _options: options,
            _matchesByBlock: matchesByBlock,
            matches,
            index,
        });

        for (const block of this._highlightBlocks())
            changedBlocks.add(block);
        this._updateMatches(changedBlocks, selectHighlight ? matches[index] ?? prevActiveMatch : undefined);
        this._lastRange = value ? this._range() : undefined;

        return this;
    }
}
