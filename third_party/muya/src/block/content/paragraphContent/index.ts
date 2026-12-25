import type { Muya } from '../../../index';
import type { CodeEmojiMathToken, HTMLTagToken, ImageToken, LinkToken, ReferenceLinkToken, Token } from '../../../inlineRenderer/types';
import type { IRenderCursor } from '../../../selection/types';
import type {
    IBlockQuoteState,
    IBulletListState,
    ICodeBlockState,
    IDiagramState,
    IListItemState,
    IOrderListState,
    IParagraphState,
    ITaskListItemState,
    ITaskListState,
} from '../../../state/types';
import type { Nullable } from '../../../types';
import type Content from '../../base/content';
import type Parent from '../../base/parent';
import type BulletList from '../../commonMark/bulletList';
import type Paragraph from '../../commonMark/paragraph';
import { HTML_TAGS, VOID_HTML_TAGS } from '../../../config';
import { tokenizer } from '../../../inlineRenderer/lexer';
import { tokenEvents } from '../../../inlineRenderer/tokenTraversal';
import { isBlockQuoteState, isListItemState, isTaskListItemState } from '../../../state/types';
import { isKeyboardEvent, isLengthEven } from '../../../utils';
import { blockFromOpeningFence } from '../../../utils/diagram/fence';
import logger from '../../../utils/logger';
import Format from '../../base/format';
import OrderList from '../../commonMark/orderList';
import TaskList from '../../gfm/taskList';
import { moveListItems } from '../../listOperations';
import { convertIndentedParagraphs } from '../../paragraphIndentation';
import { ScrollPage } from '../../scrollPage';

function isListItemBlock(block: Nullable<Parent>): block is Parent {
    return block?.blockName === 'list-item' || block?.blockName === 'task-list-item';
}

function isListBlock(block: Nullable<Parent>): block is Parent {
    return block?.blockName === 'bullet-list'
        || block?.blockName === 'order-list'
        || block?.blockName === 'task-list';
}

const debug = logger('paragraph:content');

const HTML_BLOCK_REG = /^<([a-z\d-]+)(?=\s|>)[^<>]*>$/i;
const MATH_BLOCK_REG = /^\$\$[ \t]*$/;
const MULTILINE_BLOCKQUOTE_REG = /^>>>[ \t]*$/;
// eslint-disable-next-line regexp/no-super-linear-backtracking
const TABLE_BLOCK_REG = /^\|.*?(\\*)\|.*?(\\*)\|/;

type BlockConversion
    = | { kind: 'math' }
        | { kind: 'code'; state: ICodeBlockState | IDiagramState }
        | { kind: 'table' }
        | { kind: 'html'; tagName: string }
        | { kind: 'multiline-blockquote' };

// Single source of truth for "what block, if any, does this paragraph text
// convert into on Enter". Shared by the enterHandler guard (to decide whether
// to convert in place) and `_enterConvert` (to perform it), so the match rules
// can never drift between the two.
function matchBlockConversion(
    text: string,
    texMathDollars: boolean,
    multilineBlockquote: boolean,
): BlockConversion | null {
    if (multilineBlockquote && MULTILINE_BLOCKQUOTE_REG.test(text))
        return { kind: 'multiline-blockquote' };

    // A `$$` paragraph only becomes a math block while the dollar syntax is
    // recognised; otherwise the block would serialize to markdown this editor
    // no longer reads back (#5446).
    if (texMathDollars && MATH_BLOCK_REG.test(text))
        return { kind: 'math' };

    const state = blockFromOpeningFence(text);
    if (state)
        return { kind: 'code', state };

    const tableMatch = TABLE_BLOCK_REG.exec(text);
    if (tableMatch && isLengthEven(tableMatch[1]) && isLengthEven(tableMatch[2]))
        return { kind: 'table' };

    const htmlMatch = HTML_BLOCK_REG.exec(text);
    const tagName = htmlMatch && htmlMatch[1] && HTML_TAGS.find(t => t === htmlMatch[1]);
    if (tagName && VOID_HTML_TAGS.every(tag => tag !== tagName))
        return { kind: 'html', tagName };

    return null;
}

interface IEndFormatHit {
    offset: number;
}

type TEndFormatHandler = (token: Token, offset: number) => Nullable<IEndFormatHit>;

function endHitStrongLike(token: Token, offset: number): Nullable<IEndFormatHit> {
    const { end } = token.range;
    const { marker } = token as CodeEmojiMathToken;
    if (marker && offset === end - marker.length)
        return { offset: marker.length };

    return null;
}

function endHitImageLink(token: Token, offset: number): Nullable<IEndFormatHit> {
    const { end } = token.range;
    const { backlash } = token as ImageToken;
    const srcAndTitle = (token as ImageToken).srcAndTitle;
    const hrefAndTitle = (token as LinkToken).hrefAndTitle;
    const linkTitleLen = (srcAndTitle ?? hrefAndTitle).length;
    const secondLashLen
        = backlash && backlash.second ? backlash.second.length : 0;
    if (offset === end - 3 - (linkTitleLen + secondLashLen))
        return { offset: 2 };
    if (offset === end - 1)
        return { offset: 1 };

    return null;
}

function endHitReference(token: Token, offset: number): Nullable<IEndFormatHit> {
    const { end } = token.range;
    const { backlash, isFullLink, label } = token as ReferenceLinkToken;
    const labelLen = label ? label.length : 0;
    const secondLashLen
        = backlash && backlash.second ? backlash.second.length : 0;
    if (isFullLink) {
        if (offset === end - 3 - labelLen - secondLashLen)
            return { offset: 2 };
        if (offset === end - 1)
            return { offset: 1 };
        return null;
    }
    if (offset === end - 1)
        return { offset: 1 };

    return null;
}

function endHitHtmlTag(token: Token, offset: number): Nullable<IEndFormatHit> {
    const { end } = token.range;
    const { closeTag } = token as HTMLTagToken;
    if (closeTag && offset === end - closeTag.length)
        return { offset: closeTag.length };

    return null;
}

const END_FORMAT_HANDLERS: Record<string, TEndFormatHandler> = {
    strong: endHitStrongLike,
    em: endHitStrongLike,
    inline_code: endHitStrongLike,
    emoji: endHitStrongLike,
    del: endHitStrongLike,
    mark: endHitStrongLike,
    inline_math: endHitStrongLike,
    image: endHitImageLink,
    link: endHitImageLink,
    reference_image: endHitReference,
    reference_link: endHitReference,
    html_tag: endHitHtmlTag,
};

function parseTableHeader(text: string) {
    const rowHeader = [];
    const len = text.length;
    let i;

    for (i = 0; i < len; i++) {
        const char = text[i];
        if (/^[^|]$/.test(char))
            rowHeader[rowHeader.length - 1] += char;

        if (/\\/.test(char))
            rowHeader[rowHeader.length - 1] += text[++i];

        if (/\|/.test(char) && i !== len - 1)
            rowHeader.push('');
    }

    return rowHeader;
}

/**
 * ParagraphContent
 */
class ParagraphContent extends Format {
    public override parent: Nullable<Paragraph> = null;

    static override blockName = 'paragraph.content';

    static create(muya: Muya, text: string) {
        const content = new ParagraphContent(muya, text);

        return content;
    }

    constructor(muya: Muya, text: string) {
        super(muya, text);

        this.classList = [...this.classList, 'mu-paragraph-content'];
        this.attributes['empty-hint'] = muya.i18n.t('Type / to insert...');
        this.createDomNode();
    }

    override getAnchor() {
        return this.parent;
    }

    override update(cursor?: IRenderCursor, highlights = this.searchHighlights) {
        this.inlineRenderer.patch(this, cursor, highlights);
    }

    override backspaceHandler(event: Event) {
        const { start, end } = this.getCursor()!;
        const { eventCenter } = this.muya;

        if (start.offset !== 0 || end.offset !== 0) {
            super.backspaceHandler(event);
            eventCenter.emit('content-change', { block: this });
            return;
        }

        event.preventDefault();
        const type = this._paragraphParentType();

        switch (type) {
            case 'paragraph':
                return this._handleBackspaceInParagraph();

            case 'footnote':
                return this._handleBackspaceInFootnote();

            case 'block-quote':
                return this._handleBackspaceInBlockQuote();

            case 'list-item': // fall through
            case 'task-list-item':
                return this._handleBackspaceInList();

            default:
                debug.error('Unknown backspace type');
                break;
        }
    }

    override inputHandler(event: Event) {
        super.inputHandler(event);
        const { eventCenter } = this.muya;

        eventCenter.emit('content-change', { block: this });
    }

    private _enterConvert(event: KeyboardEvent) {
        event.preventDefault();
        event.stopPropagation();

        const match = matchBlockConversion(
            this.text,
            this.muya.options.texMathDollars,
            this.muya.options.multilineBlockquote,
        );
        if (!match)
            return super.enterHandler(event);

        switch (match.kind) {
            case 'math': {
                const state = {
                    name: 'math-block',
                    text: '',
                    meta: {
                        mathStyle: '',
                    },
                };
                const mathBlock = ScrollPage.loadBlock('math-block').create(
                    this.muya,
                    state,
                );
                this.parent!.replaceWith(mathBlock);
                mathBlock.firstContentInDescendant().setCursor(0, 0);
                break;
            }

            case 'code': {
                const { state } = match;
                const block = ScrollPage.loadBlock(state.name).create(this.muya, state);
                this.parent!.replaceWith(block);
                block.lastContentInDescendant()?.setCursor(0, 0, state.name === 'diagram');
                break;
            }

            case 'table': {
                const tableHeader = parseTableHeader(this.text);
                // Table extends the base `create` shape with a static
                // `createWithHeader(muya, header)` factory; the registry-level
                // IConstructor doesn't surface it. Cast to a structural view
                // that names only the static slot we read.
                const tableCtor = ScrollPage.loadBlock('table') as {
                    createWithHeader?: (muya: Muya, header: string[]) => Parent;
                };
                const tableBlock = tableCtor.createWithHeader!(this.muya, tableHeader);

                this.parent!.replaceWith(tableBlock);

                // Set cursor at the first cell of second row. The runtime chain
                // is: table → table-body (Parent.firstChild) → row (find(1)) →
                // first cell content (firstContentInDescendant). Asserted as
                // Parent at each container hop since createWithHeader guarantees
                // a populated structure.
                const tableBody = tableBlock.firstChild as Parent;
                const secondRow = tableBody.find(1) as Parent;
                secondRow.firstContentInDescendant()?.setCursor(0, 0, true);
                break;
            }

            case 'html': {
                const { tagName } = match;
                const state = {
                    name: 'html-block',
                    text: `<${tagName}>\n\n</${tagName}>`,
                };
                const htmlBlock = ScrollPage.loadBlock('html-block').create(
                    this.muya,
                    state,
                );
                this.parent!.replaceWith(htmlBlock);
                const offset = tagName.length + 3;
                htmlBlock.firstContentInDescendant().setCursor(offset, offset);
                break;
            }

            case 'multiline-blockquote': {
                const state: IBlockQuoteState = {
                    name: 'block-quote',
                    meta: { style: 'fenced' },
                    children: [{ name: 'paragraph', text: '' }],
                };
                const blockQuote = ScrollPage.loadBlock('block-quote').create(
                    this.muya,
                    state,
                );
                this.parent!.replaceWith(blockQuote);
                blockQuote.firstContentInDescendant().setCursor(0, 0, true);
                break;
            }
        }
    }

    private _enterInBlockQuote(event: KeyboardEvent) {
        const { text, parent } = this;
        if (text.length !== 0)
            return super.enterHandler(event);

        event.preventDefault();
        event.stopPropagation();

        const newNode = parent!.clone() as Paragraph;
        const blockQuote = parent!.parent;

        switch (true) {
            case parent!.isOnlyChild():
                blockQuote!.parent!.insertBefore(newNode, blockQuote);
                blockQuote!.remove();
                break;

            case parent!.isFirstChild():
                blockQuote!.parent!.insertBefore(newNode, blockQuote);
                parent!.remove();
                break;

            case parent!.isLastChild():
                blockQuote!.parent!.insertAfter(newNode, blockQuote);
                parent!.remove();
                break;

            default: {
                const quoteState = blockQuote!.getState();
                const fenced = isBlockQuoteState(quoteState)
                    && quoteState.meta?.style === 'fenced';
                const newBlockState: IBlockQuoteState = {
                    name: 'block-quote',
                    ...(fenced ? { meta: { style: 'fenced' as const } } : {}),
                    children: [],
                };
                const offset = blockQuote!.offset(parent!);
                blockQuote!.forEachAt(offset + 1, undefined, (node) => {
                    // forEachAt's callback gets `TreeNode` but the runtime
                    // children of a blockquote are always Parent-derived
                    // blocks (paragraph, list, …). isParent() narrows so
                    // `getState()` (defined on Parent, not TreeNode) resolves.
                    if (node.isParent())
                        newBlockState.children.push(node.getState());
                    node.remove();
                });
                const newBlockQuote = ScrollPage.loadBlock(newBlockState.name).create(
                    this.muya,
                    newBlockState,
                );
                blockQuote!.parent!.insertAfter(newNode, blockQuote);
                blockQuote!.parent!.insertAfter(newBlockQuote, newNode);
                parent!.remove();
                break;
            }
        }

        (newNode.children.head as ParagraphContent).setCursor(0, 0, true);
    }

    private _enterInListItem(event: KeyboardEvent) {
        event.preventDefault();
        event.stopPropagation();

        const { text, parent, muya } = this;
        const { start, end } = this.getCursor()!;
        const listItem = parent!.parent!;
        const list = listItem!.parent! as BulletList | OrderList | TaskList;

        if (text.length === 0) {
            if (parent!.isOnlyChild()) {
                switch (true) {
                    case listItem.isOnlyChild(): {
                        const newParagraph = parent!.clone() as Paragraph;
                        list.replaceWith(newParagraph);
                        newParagraph?.firstContentInDescendant()?.setCursor(0, 0);
                        break;
                    }

                    case listItem.isFirstChild(): {
                        const newParagraph = parent!.clone() as Paragraph;
                        listItem.remove();
                        list.parent!.insertBefore(newParagraph, list);
                        newParagraph?.firstContentInDescendant()?.setCursor(0, 0);
                        break;
                    }

                    case listItem.isLastChild(): {
                        const newParagraph = parent!.clone() as Paragraph;
                        listItem.remove();
                        list.parent!.insertAfter(newParagraph, list);
                        newParagraph?.firstContentInDescendant()?.setCursor(0, 0);
                        break;
                    }

                    default: {
                        const newParagraph = parent!.clone() as Paragraph;
                        const newListState: IBulletListState | IOrderListState | ITaskListState
                            = list instanceof TaskList
                                ? { name: 'task-list', meta: { ...list.meta }, children: [] }
                                : list instanceof OrderList
                                    ? { name: 'order-list', meta: { ...list.meta }, children: [] }
                                    : { name: 'bullet-list', meta: { ...list.meta }, children: [] };
                        const offset = list.offset(listItem);
                        list.forEachAt(offset + 1, undefined, (node) => {
                            if (node.isParent()) {
                                const childState = node.getState();
                                if (newListState.name === 'task-list') {
                                    if (isTaskListItemState(childState))
                                        newListState.children.push(childState);
                                }
                                else if (isListItemState(childState)) {
                                    newListState.children.push(childState);
                                }
                            }
                            node.remove();
                        });
                        const newList = ScrollPage.loadBlock(newListState.name).create(
                            this.muya,
                            newListState,
                        );
                        list.parent!.insertAfter(newParagraph, list);
                        list.parent!.insertAfter(newList, newParagraph);
                        listItem.remove();
                        newParagraph?.firstContentInDescendant()?.setCursor(0, 0);
                        break;
                    }
                }
            }
            else {
                const newListItemState: IListItemState | ITaskListItemState
                    = listItem.blockName === 'task-list-item'
                        ? { name: 'task-list-item', meta: { checked: false }, children: [] }
                        : { name: 'list-item', children: [] };

                const offset = listItem.offset(parent!);
                // Splitting from index 0 would empty the original list item,
                // leaving a childless list-item that breaks arrow navigation
                // (#4644). Keep the empty first paragraph and split below it.
                const from = offset === 0 ? 1 : offset;
                listItem.forEachAt(from, undefined, (node) => {
                    if (node.isParent())
                        newListItemState.children.push(node.getState());
                    node.remove();
                });

                const newListItem = ScrollPage.loadBlock(newListItemState.name).create(
                    this.muya,
                    newListItemState,
                );
                list.insertAfter(newListItem, listItem);

                newListItem.firstContentInDescendant().setCursor(0, 0);
            }
        }
        else {
            if (parent!.isOnlyChild()) {
                this.text = text.substring(0, start.offset);
                const paragraphChild: IParagraphState = {
                    name: 'paragraph',
                    text: text.substring(end.offset),
                };
                const newNodeState: IListItemState | ITaskListItemState
                    = listItem.blockName === 'task-list-item'
                        ? { name: 'task-list-item', meta: { checked: false }, children: [paragraphChild] }
                        : { name: 'list-item', children: [paragraphChild] };

                const newListItem = ScrollPage.loadBlock(newNodeState.name).create(
                    muya,
                    newNodeState,
                );

                list.insertAfter(newListItem, listItem);

                this.update();
                newListItem.firstContentInDescendant().setCursor(0, 0, true);
            }
            else {
                super.enterHandler(event);
            }
        }
    }

    override enterHandler(event: Event) {
        if (!isKeyboardEvent(event))
            return;

        if (event.shiftKey && this.shiftEnterHandler(event))
            return;

        // Any paragraph that would convert to a block (code fence, math block,
        // table, HTML block) converts in place, even inside a block-quote or
        // list item — the resulting block stays nested in its container
        // (matches muyajs). Otherwise typing the block syntax in a list would
        // split the item and strand an empty list entry (#2276, plus table /
        // HTML block).
        const conversion = matchBlockConversion(
            this.text,
            this.muya.options.texMathDollars,
            this.muya.options.multilineBlockquote,
        );
        if (conversion)
            return this._enterConvert(event);

        const type = this._paragraphParentType();

        if (type === 'block-quote')
            this._enterInBlockQuote(event);
        else if (type === 'list-item' || type === 'task-list-item')
            this._enterInListItem(event);
        else
            this._enterConvert(event);
    }

    private _paragraphParentType() {
        if (this.blockName !== 'paragraph.content') {
            debug.warn('Only paragraph content can call _paragraphParentType');

            return;
        }

        // Only the container that holds this paragraph counts: the handlers
        // edit `this.parent.parent` as that container, so a list item or quote
        // further up (around a footnote) must not decide the handling.
        const container = this.parent?.parent?.blockName;

        switch (container) {
            case 'block-quote':
            case 'list-item':
            case 'task-list-item':
            case 'footnote':
                return container;

            default:
                return 'paragraph';
        }
    }

    private _handleBackspaceInParagraph(this: ParagraphContent) {
        const previousContentBlock = this.previousContentInContext();
        // Handle no previous content block, the first paragraph in document.
        if (!previousContentBlock)
            return;

        const { text: oldText } = previousContentBlock;
        const offset = oldText.length;
        previousContentBlock.text += this.text;
        this.parent!.remove();
        previousContentBlock.setCursor(offset, offset, true);
    }

    // Backspace at the start of a footnote definition removes the definition,
    // not its text: every block it held takes its place.
    private _handleBackspaceInFootnote() {
        const parent = this.parent!;
        const footnote = parent.parent!;

        if (!parent.isFirstChild())
            return this._handleBackspaceInParagraph();

        let first: Parent | undefined;
        footnote.forEach((node) => {
            const block = (node as Parent).clone() as Parent;
            footnote.parent!.insertBefore(block, footnote);
            first ??= block;
        });

        footnote.remove();
        first?.firstContentInDescendant()?.setCursor(0, 0, true);
    }

    private _handleBackspaceInBlockQuote() {
        const parent = this.parent!;
        const blockQuote = parent!.parent!;
        let cursorBlock: Content | null;

        if (!parent!.isOnlyChild() && !parent!.isFirstChild())
            return this._handleBackspaceInParagraph();

        if (parent.isOnlyChild()) {
            blockQuote.replaceWith(parent);
            cursorBlock = parent.firstContentInDescendant();
        }
        else if (parent.isFirstChild()) {
            const cloneParagraph = parent.clone() as Paragraph;
            blockQuote.parent!.insertBefore(cloneParagraph, blockQuote);
            parent.remove();
            cursorBlock = cloneParagraph.firstContentInDescendant();
        }

        cursorBlock!.setCursor(0, 0, true);
    }

    private _handleBackspaceInList() {
        const parent = this.parent!;
        const listItem = parent.parent!;
        const list = listItem.parent!;

        if (!parent.isFirstChild())
            return this._handleBackspaceInParagraph();

        if (listItem.isOnlyChild()) {
            listItem.forEach((node, i: number) => {
                const paragraph = (node as Parent).clone() as Parent;
                list.parent!.insertBefore(paragraph, list);
                if (i === 0)
                    paragraph?.firstContentInDescendant()?.setCursor(0, 0, true);
            });

            list.remove();
        }
        else if (listItem.isFirstChild()) {
            listItem.forEach((node, i: number) => {
                const paragraph = (node as Parent).clone() as Parent;
                list.parent!.insertBefore(paragraph, list);
                if (i === 0)
                    paragraph?.firstContentInDescendant()?.setCursor(0, 0, true);
            });

            listItem.remove();
        }
        else {
            const previousListItem = listItem.prev;
            listItem.forEach((node, i: number) => {
                const paragraph = (node as Parent).clone() as Parent;
                previousListItem!.append(paragraph, 'user');
                if (i === 0)
                    paragraph?.firstContentInDescendant()?.setCursor(0, 0, true);
            });

            listItem.remove();
        }
    }

    private _canUnindentListItem() {
        const item = this.parent?.parent;
        const list = item?.parent;
        return this.isCollapsed && isListItemBlock(item) && isListBlock(list) && isListItemBlock(list.parent);
    }

    private _canIndentListItem() {
        const item = this.parent?.parent;
        return this.isCollapsed && isListItemBlock(item) && !!item.prev;
    }

    private _moveListItem(direction: 'indent' | 'outdent') {
        const item = this.parent?.parent;
        const cursor = this.getCursor();
        if (!item || !cursor)
            return;
        const replacements = moveListItems([item], direction);
        replacements?.get(this)?.setCursor(cursor.anchor.offset, cursor.focus.offset, true);
    }

    private _checkCursorAtEndFormat(): Nullable<{ offset: number }> {
        const { offset } = this.getCursor()!.start;
        const { muya, text } = this;
        const tokens = tokenizer(text, {
            hasBeginRules: false,
            labels: this.inlineRenderer.labels,
            options: muya.options,
        });
        for (const { token, exiting } of tokenEvents(tokens)) {
            if (exiting || offset <= token.range.start || offset >= token.range.end)
                continue;
            const hit = END_FORMAT_HANDLERS[token.type]?.(token, offset);
            if (hit)
                return hit;
        }
        return null;
    }

    override tabHandler(event: Event) {
    // disable tab focus
        event.preventDefault();

        if (!isKeyboardEvent(event))
            return;

        const { start, end } = this.getCursor()!;
        if (!start || !end)
            return;

        if (event.shiftKey) {
            if (this._canUnindentListItem()) {
                this._moveListItem('outdent');
                return;
            }

            const lineStart = start.offset === 0 ? 0 : this.text.lastIndexOf('\n', start.offset - 1) + 1;
            if (!this.isCollapsed || /^[ \t]+$/.test(this.text.slice(lineStart, Math.max(lineStart + 1, start.offset)))) {
                this.insertTab(true);
                convertIndentedParagraphs([this], this.getCursor()!);
            }
            return;
        }

        // Handle `tab` to jump to the end of format when the cursor is at the end of format content.
        if (this.isCollapsed) {
            const atEnd = this._checkCursorAtEndFormat();

            if (atEnd) {
                const offset = start.offset + atEnd.offset;

                this.setCursor(offset, offset, true);
                return;
            }
        }

        if (start.offset === 0 && this._canIndentListItem()) {
            this._moveListItem('indent');
            return;
        }

        if (this.isCollapsed && start.offset === 0 && isListItemBlock(this.parent?.parent))
            return;

        this.insertTab();
        convertIndentedParagraphs([this], this.getCursor()!);
    }
}

export default ParagraphContent;
