import type { IReadingSpan } from '../../inlineRenderer/readingText';
import type { IHighlight } from '../../inlineRenderer/types';
import type { Muya } from '../../muya';
import type { IContentCursor, INodeOffset, IRenderCursor } from '../../selection/types';
import type { Nullable } from '../../types';
import type { TBlockPath } from '../types';
import type Parent from './parent';
import diff from 'fast-diff';
import TreeNode from '../../block/base/treeNode';
import { ScrollPage } from '../../block/scrollPage';
import { BACK_HASH, BRACKET_HASH, CLASS_NAMES, EVENT_KEYS } from '../../config';
import Selection from '../../selection';
import { getTextContent, offsetInBlockAtPoint, trailingBlankLine } from '../../selection/dom';
import {
    adjustOffset,
    diffToTextOp,
    isCompositionEndEvent,
    isInputEvent,
    isKeyboardEvent,
    isMouseEvent,
} from '../../utils';
import { editTab } from '../../utils/tab';
import { isFoldableHeading } from '../commonMark/atxHeading/foldSection';
import { revealBlock } from '../folding';

// import logger from './utils/logger'

// const debug = logger('block.content:')

// Word boundary regexes derived from VSCode's wordHelper. Used by `extractWord`
// to find the word at the cursor for spell-check replacement.
const WORD_SEPARATORS = /[`~!@#$%^&*()\-=+[{\]}\\|;:'",.<>/?\s]/g;
const WORD_DEFINITION = /-?\d*\.\d\w*|[^`~!@#$%^&*()\-=+[{\]}\\|;:'",.<>/?\s]+/g;

/**
 * Extract the word at the given offset from the text.
 *
 * @param text The line text.
 * @param offset Normalized cursor offset (e.g. `ab|c def` -> 2).
 * @returns The matched word with its `left`/`right` offsets, or null when the
 * cursor is not inside a word.
 */
function extractWord(
    text: string,
    offset: number,
): { left: number; right: number; word: string } | null {
    if (!text || text.length === 0) {
        return null;
    }
    else if (offset < 0) {
        offset = 0;
    }
    else if (offset >= text.length) {
        offset = text.length - 1;
    }

    // Matches all words starting at a good position.
    WORD_DEFINITION.lastIndex = text.lastIndexOf(' ', offset - 1) + 1;
    let match: RegExpExecArray | null = null;
    let left = -1;
    // eslint-disable-next-line no-cond-assign
    while ((match = WORD_DEFINITION.exec(text))) {
        if (match && match.index <= offset) {
            if (WORD_DEFINITION.lastIndex > offset)
                left = match.index;
        }
        else {
            break;
        }
    }
    WORD_DEFINITION.lastIndex = 0;

    // Cursor is between two word separators (e.g. `*|*` or ` |*`).
    if (left <= -1)
        return null;

    // Find word ending.
    WORD_SEPARATORS.lastIndex = offset;
    match = WORD_SEPARATORS.exec(text);
    let right = -1;
    if (match)
        right = match.index;

    WORD_SEPARATORS.lastIndex = 0;

    // The last word in the string is a special case.
    if (right < 0) {
        return {
            left,
            right: text.length,
            word: text.slice(left),
        };
    }

    return {
        left,
        right,
        word: text.slice(left, right),
    };
}

const COMPOSITION_ANCHOR = '\u200B';

function shouldRemoveClosingChar(
    inputChar: string,
    preInputChar: string,
    options: { autoPairBracket: boolean; autoPairMarkdownSyntax: boolean; autoPairQuote: boolean },
) {
    const { autoPairBracket, autoPairMarkdownSyntax, autoPairQuote } = options;

    return (
        (autoPairQuote && /'/.test(inputChar))
        || (autoPairQuote && /"/.test(inputChar))
        || (autoPairBracket && /[}\])]/.test(inputChar))
        || (autoPairMarkdownSyntax && /\$/.test(inputChar))
        || (autoPairMarkdownSyntax
            && /[*$`~_]/.test(inputChar)
            && preInputChar !== inputChar)
    );
}

function shouldInsertClosingPair(
    inputChar: string,
    preInputChar: string,
    postIsNotTouching: boolean,
    ctx: {
        autoPairBracket: boolean;
        autoPairMarkdownSyntax: boolean;
        autoPairQuote: boolean;
        isInInlineMath: boolean;
        isInInlineCode: boolean;
        type: string;
    },
) {
    const {
        autoPairBracket,
        autoPairMarkdownSyntax,
        autoPairQuote,
        isInInlineMath,
        isInInlineCode,
        type,
    } = ctx;

    return (
        (autoPairQuote
            && /'/.test(inputChar)
            && postIsNotTouching
            && !/[a-z\d]/i.test(preInputChar))
        || (autoPairQuote && /"/.test(inputChar) && postIsNotTouching)
        || (autoPairBracket && /[{[(]/.test(inputChar) && postIsNotTouching)
        || (type === 'format'
            && !isInInlineMath
            && !isInInlineCode
            && autoPairMarkdownSyntax
            && !/[a-z0-9]/i.test(preInputChar)
            && /[*$`~_]/.test(inputChar))
    );
}

function selectionPairForKey(
    key: string,
    options: {
        autoPairBracket: boolean;
        autoPairMarkdownSyntax: boolean;
        autoPairQuote: boolean;
    },
    type: string,
) {
    if (key.length !== 1)
        return null;

    const close = key === '`' ? '`' : BRACKET_HASH[key];
    if (!close)
        return null;

    const { autoPairBracket, autoPairMarkdownSyntax, autoPairQuote } = options;
    if (autoPairQuote && /['"]/.test(key))
        return { open: key, close };
    if (autoPairBracket && /[{[(]/.test(key))
        return { open: key, close };
    if (type === 'format' && autoPairMarkdownSyntax && /[*$~_`]/.test(key))
        return { open: key, close };

    return null;
}

interface IAutoPairCollapsedContext {
    blockText: string;
    options: {
        autoPairBracket: boolean;
        autoPairMarkdownSyntax: boolean;
        autoPairQuote: boolean;
    };
    isInInlineMath: boolean;
    isInInlineCode: boolean;
    type: string;
}

function deleteAutoPair(
    event: InputEvent,
    text: string,
    start: INodeOffset,
    end: INodeOffset,
    offset: number,
    inputChar: string,
    postInputChar: string,
    blockText: string,
) {
    let needRender = false;
    // handle `deleteContentBackward` or `deleteContentForward`
    const deletedChar = blockText[offset];
    if (
        event.inputType === 'deleteContentBackward'
        && postInputChar === BRACKET_HASH[deletedChar]
    ) {
        needRender = true;
        text = text.substring(0, offset) + text.substring(offset + 1);
    }

    if (
        event.inputType === 'deleteContentForward'
        && inputChar === BACK_HASH[deletedChar]
    ) {
        needRender = true;
        start.offset -= 1;
        end.offset -= 1;
        text = text.substring(0, offset - 1) + text.substring(offset);
    }

    return { text, needRender };
}

function collapsedInputAutoPair(
    event: InputEvent,
    text: string,
    start: INodeOffset,
    end: INodeOffset,
    ctx: IAutoPairCollapsedContext,
) {
    const { blockText, options, isInInlineMath, isInInlineCode, type } = ctx;
    const { autoPairBracket, autoPairMarkdownSyntax, autoPairQuote } = options;
    const { offset } = start;
    const inputChar = text.charAt(+offset - 1);
    const preInputChar = text.charAt(+offset - 2);
    const postInputChar = text.charAt(+offset);
    let needRender = false;

    if (event.inputType.startsWith('delete'))
        return deleteAutoPair(event, text, start, end, offset, inputChar, postInputChar, blockText);

    if (
        !event.inputType.includes('delete')
        && inputChar === postInputChar
        && shouldRemoveClosingChar(inputChar, preInputChar, options)
    ) {
        needRender = true;
        text = text.substring(0, offset) + text.substring(offset + 1);

        return { text, needRender };
    }

    // Not Unicode aware, since things like \p{Alphabetic} or \p{L} are not supported yet

    // Only pair quotes/brackets when the cursor is at
    // end-of-line or before whitespace.
    // Inserting `"foo` would otherwise become `""foo` and force
    // the user to immediately delete the spurious closing char.
    const postIsNotTouching = !/\S/.test(postInputChar);
    if (
        !/\\/.test(preInputChar)
        && shouldInsertClosingPair(inputChar, preInputChar, postIsNotTouching, {
            autoPairBracket,
            autoPairMarkdownSyntax,
            autoPairQuote,
            isInInlineMath,
            isInInlineCode,
            type,
        })
    ) {
        needRender = true;
        text
            = typeof event.data === 'string' && BRACKET_HASH[event.data]
                ? text.substring(0, offset)
                + BRACKET_HASH[inputChar]
                + text.substring(offset)
                : text;
    }

    // Delete the last `*` of `**` when you insert one space between `**` to create a bullet list.
    if (
        type === 'format'
        && typeof event.data === 'string'
        && /\s/.test(event.data)
        && /^\* /.test(text)
        && preInputChar === '*'
        && postInputChar === '*'
    ) {
        text = text.substring(0, offset) + text.substring(offset + 1);
        needRender = true;
    }

    return { text, needRender };
}

function lineBreakAutoPair(
    event: InputEvent | CompositionEvent,
    text: string,
    start: INodeOffset,
    end: INodeOffset,
    oldStart: INodeOffset,
    blockText: string,
) {
    const inputType = isInputEvent(event) ? event.inputType : '';

    // Just work for `Shift + Enter` to create a soft and hard line break.
    if (
        blockText.endsWith('\n')
        && start.offset === text.length
        && typeof event.data === 'string'
        && (inputType === 'insertText' || event.type === 'compositionend')
    ) {
        text = blockText + event.data;
        // Re-anchor to the rebuilt text instead of nudging the DOM offset: how
        // far the DOM drifted depends on whether the browser kept the trailing
        // newline (Firefox does, Chromium overwrites it) and on whether the
        // caret sat in a composition anchor. The end of the rebuilt text is the
        // one answer that holds in every case.
        // For more info: https://github.com/marktext/muya/issues/130
        start.offset = text.length;
        end.offset = text.length;
    }
    else if (
        blockText.length === oldStart.offset
        && blockText[oldStart.offset - 2] === '\n'
        && inputType === 'deleteContentBackward'
    ) {
        text = blockText.substring(0, oldStart.offset - 1);
        start.offset = text.length;
        end.offset = text.length;
    }

    return text;
}

class Content extends TreeNode {
    private _text: string;
    protected isComposed: boolean;
    private _compositionAnchor: Nullable<Text> = null;
    private _compositionLineEnd: Nullable<Element> = null;

    static override blockName = 'content';

    protected get searchHighlights(): IHighlight[] {
        return this.muya.editor.searchModule.renderedHighlights(this);
    }

    protected get hasSelection() {
        return !!this.getCursor();
    }

    protected get selection() {
        return this.muya.editor.selection;
    }

    renderedSpans?: IReadingSpan[];

    getReadingSpans(): IReadingSpan[] {
        return this.renderedSpans ?? [];
    }

    protected get inlineRenderer() {
        return this.muya.editor.inlineRenderer;
    }

    protected get autoPairType() {
        return this.blockName;
    }

    get path(): TBlockPath {
        if (this.parent == null)
            return ['text'];

        const { path: pPath } = this.parent;

        return [...pPath, 'text'];
    }

    get text() {
        return this._text;
    }

    set text(text) {
        if (!this.muya.canMutate)
            return;
        const oldText = this._text;
        this._text = text;
        const { path } = this;
        if (this.blockName === 'language-input') {
            path.pop();
            path.push('meta', 'lang');
        }

        // dispatch change to modify json state
        if (oldText !== text) {
            const diffs = diff(oldText, text);

            this.jsonState.editOperation(path, diffToTextOp(diffs));
        }
    }

    protected get isCollapsed() {
        const { isCollapsed } = this.getCursor() ?? {};

        return isCollapsed;
    }

    get isContainerBlock() {
        return false;
    }

    constructor(muya: Muya, text: string) {
        super(muya);

        this.tagName = 'span';
        this.classList = ['mu-content'];
        this.attributes = {
            contenteditable: !muya.isReadOnly,
        };
        this._text = text;
        this.isComposed = false;
    }

    getAnchor(): Nullable<Parent> {
        return null;
    }

    clickHandler(event: Event): void {
        if (!isMouseEvent(event))
            return;

        // Chromium synthesizes this click from taps. On touch, re-applying
        // the (identical) range with setCursor would tear down the native
        // touch-selection session and its drag handles — a double-tap word
        // selection lost its handles one frame after they appeared. Adopt the
        // browser's selection into the block model without touching the DOM.
        const isTouchDerived
            = 'pointerType' in event
                && (event as PointerEvent).pointerType === 'touch';

        requestAnimationFrame(() => {
            if (event.shiftKey && this.selection.anchorBlock !== this)
                return;

            const cursor = this.getCursor();
            if (!cursor)
                return;

            if (isTouchDerived)
                this.adoptCursor(cursor.start.offset, cursor.end.offset, 'user-pointer');
            else
                this.setCursor(cursor.start.offset, cursor.end.offset, false, 'user-pointer');
        });
    }

    tabHandler(_event: Event): void {
    // Do nothing.
    }

    keyupHandler(_event: Event): void {
    // Do nothing.
    }

    inputHandler(_event: Event): void {
    // Do nothing.
    }

    backspaceHandler(_event: Event): void {
    // Do nothing.
    }

    /** Return true to consume a block shortcut before the default key routing. */
    beforeKeydown(_event: KeyboardEvent): boolean {
        return false;
    }

    enterHandler(_event: Event): void {
    // Do nothing.
    }

    deleteHandler(event: Event): void {
        const { start, end } = this.getCursor()!;
        const { text } = this;
        // Only `languageInputContent` and `codeBlockContent` will call this method.
        if (start.offset === end.offset && start.offset === text.length)
            event.preventDefault();
    }

    private _revealArrowSelectionTarget(event: KeyboardEvent, start: number, end: number): void {
        const rtl = this.domNode?.closest('[dir]')?.getAttribute('dir') === 'rtl';
        const backwards = event.key === EVENT_KEYS.ArrowUp || event.key === (rtl ? EVENT_KEYS.ArrowRight : EVENT_KEYS.ArrowLeft);
        if (backwards ? start !== 0 : end !== this.text.length)
            return;
        const target = backwards ? this.previousContentInContext() : this.nextContentInContext();
        if (target)
            revealBlock(target);
    }

    arrowHandler(event: Event) {
        if (!isKeyboardEvent(event))
            return;

        const cursor = this.getCursor();
        if (!cursor)
            return;

        if (event.shiftKey) {
            this._revealArrowSelectionTarget(event, cursor.start.offset, cursor.end.offset);
            return;
        }
        if (!cursor.isCollapsed)
            return;
        const { start } = cursor;

        if (event.key === EVENT_KEYS.ArrowUp || event.key === EVENT_KEYS.ArrowDown) {
            const down = event.key === EVENT_KEYS.ArrowDown;
            const rows = Selection.getCursorYOffset(this.domNode!);
            // Chromium stops above an inline trailing break. Move onto it
            // only from the preceding visual row, never across wrapped rows.
            if (down && (rows?.bottomOffset ?? 0) <= 1 && trailingBlankLine(this.domNode!)
                && this.text.indexOf('\n', start.offset) === this.text.length - 1) {
                event.preventDefault();
                event.stopPropagation();
                this.setCursor(this.text.length, this.text.length, true);

                return;
            }

            if (rows) {
                if ((down ? rows.bottomOffset : rows.topOffset) > 0)
                    return;
            }
            else if (down ? this.text.includes('\n', start.offset) : this.text.slice(0, start.offset).includes('\n')) {
                return;
            }
        }

        const { muya } = this;
        let cursorBlock = null;
        let offset = 0;
        // In RTL the physical Left/Right arrows are visually mirrored, so the
        // cross-block boundary keys swap (offset 0 is the visual right end).
        const isRtl = this.domNode?.closest('[dir]')?.getAttribute('dir') === 'rtl';
        const prevKey = isRtl ? EVENT_KEYS.ArrowRight : EVENT_KEYS.ArrowLeft;
        const nextKey = isRtl ? EVENT_KEYS.ArrowLeft : EVENT_KEYS.ArrowRight;

        if (
            event.key === EVENT_KEYS.ArrowUp
            || (event.key === prevKey && start.offset === 0)
        ) {
            event.preventDefault();
            event.stopPropagation();

            const previousContentBlock = this.previousContentInContext(true);
            if (!previousContentBlock) {
                // First block, no previous: ArrowUp moves the caret to the
                // start of the line (offset 0) instead of staying put (#3193).
                // A boundary ArrowLeft has nowhere to go, so leave it. Skip the
                // re-set when the caret is already at offset 0, so a no-op
                // ArrowUp doesn't emit a spurious selection-change or re-render.
                if (event.key === EVENT_KEYS.ArrowUp && start.offset !== 0)
                    this.setCursor(0, 0, true);

                return;
            }

            cursorBlock = previousContentBlock;
            offset = previousContentBlock.text.length;
        }
        else if (
            event.key === EVENT_KEYS.ArrowDown
            || (event.key === nextKey && start.offset === this.text.length)
        ) {
            event.preventDefault();
            event.stopPropagation();
            const targetContentBlock
                = this.resolveNextContentInContext(true);
            if (targetContentBlock) {
                cursorBlock = targetContentBlock;
            }
            // Only append a trailing paragraph when the last block has content.
            // Otherwise ArrowDown in an already-empty last paragraph would keep
            // creating empty paragraphs on every keypress (#3520).
            else if (this.text.length > 0 && !(isFoldableHeading(this.parent) && this.parent.folded)) {
                const newNodeState = {
                    name: 'paragraph',
                    text: '',
                };
                const newNode = ScrollPage.loadBlock(newNodeState.name).create(
                    muya,
                    newNodeState,
                );
                this.scrollPage?.append(newNode, 'user');
                cursorBlock = newNode.children.head;
            }
            if (cursorBlock)
                offset = adjustOffset(0, cursorBlock, event);
        }

        if (cursorBlock) {
            if (event.key === EVENT_KEYS.ArrowUp || event.key === EVENT_KEYS.ArrowDown) {
                const x = Selection.getCursorCoords()?.x;
                const down = event.key === EVENT_KEYS.ArrowDown;
                if (x != null) {
                    const hit = offsetInBlockAtPoint(document, cursorBlock, x, down ? 'top' : 'bottom');
                    if (hit != null)
                        offset = down ? Math.max(offset, hit) : hit;
                }
            }
            this.update();
            cursorBlock.setCursor(offset, offset, true);
        }
    }

    override createDomNode() {
        super.createDomNode();
        this.update();
    }

    /**
     * Get cursor if selection is in this block.
     */
    getCursor(): IContentCursor | null {
        const selection = this.selection.getSelection();
        if (selection == null)
            return null;

        const {
            anchor,
            focus,
            isCollapsed,
            isSelectionInSameBlock, // This is always be true.
            direction,
            type,
        } = selection;

        if (anchor.block !== this || focus.block !== this)
            return null;

        return {
            start: { offset: Math.min(anchor.offset, focus.offset) },
            end: { offset: Math.max(anchor.offset, focus.offset) },
            anchor,
            focus,
            isCollapsed,
            isSelectionInSameBlock,
            direction,
            type,
        };
    }

    /**
     * Set cursor at the special position
     * @param {number} begin
     * @param {number} end
     * @param {boolean} needUpdate
     */
    setCursor(
        begin: number,
        end: number,
        needUpdate = false,
        source: 'programmatic' | 'user-pointer' = 'programmatic',
    ) {
        const anchor = { offset: begin, block: this, path: this.path };
        const focus = { offset: end, block: this, path: this.path };

        if (needUpdate)
            this.update({ anchor, focus, block: this });

        this.muya.editor.activeContentBlock = this;

        this.selection.setSelection(anchor, focus, source);
    }

    // Record an existing browser selection in the block model without
    // re-applying it to the DOM (see clickHandler: a programmatic range
    // replacement dismisses Android's touch-selection drag handles).
    adoptCursor(
        begin: number,
        end: number,
        source: 'programmatic' | 'user-pointer' = 'programmatic',
    ) {
        const anchor = { offset: begin, block: this, path: this.path };
        const focus = { offset: end, block: this, path: this.path };

        this.muya.editor.activeContentBlock = this;

        this.selection.adoptSelection(anchor, focus, source);
    }

    update(_cursor?: IRenderCursor, _highlights: IHighlight[] = []) {
        const { text } = this;
        this.domNode!.innerHTML = `<span class="mu-syntax-text">${text}</span>`;
    }

    composeHandler(event: Event) {
        if (event.type === 'compositionstart') {
            this.isComposed = true;
            this._seedCompositionAnchor();
        }
        else if (event.type === 'compositionend') {
            this.isComposed = false;
            this._consumeCompositionAnchor();
            // Because the compose event will not cause `input` event, So need call `inputHandler` by ourself
            this.inputHandler(event);
        }
    }

    // The Android menu can take the selection before compositionend. The
    // regular input handler requires that cursor and may also move it back.
    finishComposition(): void {
        if (!this.isComposed || !this.domNode)
            return;
        this.isComposed = false;
        this._consumeCompositionAnchor();
        this.text = getTextContent(this.domNode, [CLASS_NAMES.MU_MATH_RENDER, CLASS_NAMES.MU_RUBY_RENDER]);
    }

    // Chromium overwrites a trailing soft break and Safari can corrupt an
    // empty table cell. Give the IME a temporary text position in both cases.
    private _seedCompositionAnchor() {
        const { domNode } = this;
        const emptyCell = this.blockName === 'table.cell.content' && !this.text;
        if (domNode == null || (!emptyCell && !this.text.endsWith('\n')))
            return;

        const cursor = this.getCursor();
        if (!cursor || cursor.start.offset !== cursor.end.offset || cursor.start.offset !== this.text.length)
            return;

        const anchor = document.createTextNode(COMPOSITION_ANCHOR);
        if (emptyCell)
            domNode.replaceChildren(anchor);
        else
            // Keep the IME on the last code line, before its layout-only break.
            domNode.insertBefore(anchor, domNode.querySelector(`:scope > .${CLASS_NAMES.MU_TRAILING_BREAK}`));
        this._compositionAnchor = anchor;

        // The new text node makes the last line visible on its own.
        this._compositionLineEnd = domNode.querySelector('.' + CLASS_NAMES.MU_LINE_END);
        this._compositionLineEnd?.classList.remove(CLASS_NAMES.MU_LINE_END);
        document.getSelection()?.collapse(anchor, 0);
    }

    private _consumeCompositionAnchor() {
        const anchor = this._compositionAnchor;
        if (!anchor)
            return;

        this._compositionAnchor = null;
        this._compositionLineEnd?.classList.add(CLASS_NAMES.MU_LINE_END);
        this._compositionLineEnd = null;

        // The IME inserts before the marker. Removing just that character
        // keeps the browser's live range and any user-entered spaces intact.
        if (anchor.data.endsWith(COMPOSITION_ANCHOR))
            anchor.deleteData(anchor.length - 1, 1);

        if (anchor.length === 0) {
            const restoreCaret = document.getSelection()?.anchorNode === anchor;
            anchor.remove();
            if (restoreCaret)
                this.setCursor(this.text.length, this.text.length);
        }
    }

    /**
     * used in input handler
     * @param {input event} event
     */
    autoPair(
        event: Event,
        text: string,
        start: INodeOffset,
        end: INodeOffset,
        isInInlineMath = false,
        isInInlineCode = false,
        type = 'format',
    ) {
    // TODO: @JOCS, remove use this selection directly.
        const { anchor, focus } = this.selection;
        const oldStart = anchor!.offset <= focus!.offset ? anchor : focus;
        let needRender = false;

        // A composition commit has data but no inputType. Task-list clicks have neither.
        if ((!isInputEvent(event) && !isCompositionEndEvent(event)) || !oldStart)
            return { text, needRender };

        if (this.text !== text) {
            if (isInputEvent(event) && start.offset === end.offset && event.type === 'input') {
                const collapsed = collapsedInputAutoPair(event, text, start, end, {
                    blockText: this.text,
                    options: this.muya.options,
                    isInInlineMath,
                    isInInlineCode,
                    type,
                });
                text = collapsed.text;
                needRender = collapsed.needRender || needRender;
            }

            text = lineBreakAutoPair(event, text, start, end, oldStart, this.text);
        }

        return { text, needRender };
    }

    protected insertTab(unindent = false) {
        const cursor = this.getCursor();
        if (!cursor)
            return;
        const edit = editTab(this.text, cursor.anchor.offset, cursor.focus.offset, this.muya.options.tabSize, unindent);
        if (edit.text !== this.text)
            this.text = edit.text;
        this.setCursor(edit.anchor, edit.focus, true);
    }

    /**
     * Replace the word at/around the current cursor with `replacement`.
     *
     * Used by the desktop spell checker: right
     * clicking a misspelled word selects the whole word via Chromium, and
     * choosing a suggestion replaces it inline. `extractWord` uses
     * VSCode-derived word boundaries.
     *
     * Unsafe: the caller asserts that exactly the word `word` is selected. If
     * the word found at the cursor does not match `word` the call is a no-op
     * (returns false) — this guards against a Chromium selection mismatch.
     *
     * @param word The expected word at the cursor; the whole word must be selected.
     * @param replacement The replacement text.
     * @returns True when the replacement was applied.
     */
    replaceCurrentWordInlineUnsafe(word: string, replacement: string): boolean {
        const cursor = this.getCursor();
        if (cursor == null)
            return false;

        const { text } = this;
        // Use the start offset of the (possibly whole-word) selection as the
        // probe point.
        const wordInfo = extractWord(text, cursor.start.offset);
        if (wordInfo == null)
            return false;

        const { left, right, word: selectedWord } = wordInfo;
        if (selectedWord !== word)
            return false;

        // Reuse the text setter so the change dispatches a json edit op.
        this.text = text.substring(0, left) + replacement + text.substring(right);

        const offset = left + replacement.length;
        this.setCursor(offset, offset, true);

        return true;
    }

    private _snapDeletionCursorToCodePointBoundary(event: KeyboardEvent) {
        if (event.key !== EVENT_KEYS.Backspace && event.key !== EVENT_KEYS.Delete)
            return;

        const cursor = this.getCursor();
        if (!cursor?.isCollapsed)
            return;

        const offset = cursor.start.offset;
        const previous = this.text.charCodeAt(offset - 1);
        const next = this.text.charCodeAt(offset);
        const splitsSurrogatePair
            = previous >= 0xD800
                && previous <= 0xDBFF
                && next >= 0xDC00
                && next <= 0xDFFF;

        // Native deletion at this invalid UTF-16 boundary leaves a lone
        // surrogate that text-unicode cannot encode (#4926).
        if (splitsSurrogatePair) {
            const safeOffset
                = event.key === EVENT_KEYS.Backspace ? offset + 1 : offset - 1;
            this.setCursor(safeOffset, safeOffset);
        }
    }

    keydownHandler = (event: Event) => {
        if (!isKeyboardEvent(event))
            return;

        if (!this.isComposed && !event.isComposing && this.beforeKeydown(event))
            return;

        if (this.muya.ui.handleContentKeydown(event))
            return;

        if (this._wrapSelectionWithAutoPair(event))
            return;

        // The IME owns both the uncommitted text and the deletion caret.
        if (this.isComposed && (event.key === EVENT_KEYS.Backspace || event.key === EVENT_KEYS.Delete))
            return;

        this._snapDeletionCursorToCodePointBoundary(event);

        switch (event.key) {
            case EVENT_KEYS.Backspace:
                this.backspaceHandler(event);
                break;

            case EVENT_KEYS.Delete:
                this.deleteHandler(event);
                break;

            case EVENT_KEYS.Enter:
                if (!this.isComposed)
                    this.enterHandler(event);

                break;

            case EVENT_KEYS.ArrowUp: // fallthrough

            case EVENT_KEYS.ArrowDown: // fallthrough

            case EVENT_KEYS.ArrowLeft: // fallthrough

            case EVENT_KEYS.ArrowRight: // fallthrough
                if (!this.isComposed)
                    this.arrowHandler(event);

                break;

            case EVENT_KEYS.Tab:
                if (!this.isComposed)
                    this.tabHandler(event);

                break;
            default:
                break;
        }
    };

    private _wrapSelectionWithAutoPair(event: KeyboardEvent) {
        if (
            this.isComposed
            || event.defaultPrevented
            || event.ctrlKey
            || event.metaKey
            || event.altKey
        ) {
            return false;
        }

        const cursor = this.getCursor();
        if (!cursor || cursor.start.offset === cursor.end.offset)
            return false;

        const pair = selectionPairForKey(event.key, this.muya.options, this.autoPairType);
        if (!pair)
            return false;

        event.preventDefault();
        event.stopPropagation();
        this.muya.editor.history.markInputBoundary('insertText', event.key);

        const { start, end } = cursor;
        const selectedText = this.text.substring(start.offset, end.offset);
        const wrappedText = `${pair.open}${selectedText}${pair.close}`;
        this.text
            = this.text.substring(0, start.offset)
                + wrappedText
                + this.text.substring(end.offset);

        const selectionStart = start.offset + pair.open.length;
        const selectionEnd = selectionStart + selectedText.length;
        this.setCursor(selectionStart, selectionEnd, true);

        return true;
    }

    blurHandler() {
        this.scrollPage?.handleBlurFromContent(this);
    }

    focusHandler() {
        this.scrollPage?.handleFocusFromContent(this);
    }

    getAncestors() {
        const ancestors = [];
        let block = this.parent;

        while (block && block.isParent && block.isParent()) {
            ancestors.push(block);
            block = block.parent;
        }

        return ancestors;
    }

    override remove(source = 'user') {
        super.remove(source);

        return this;
    }
}

export default Content;
