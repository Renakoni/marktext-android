import type Content from '../block/base/content';
import type Parent from '../block/base/parent';
import type TreeNode from '../block/base/treeNode';
import type { Muya } from '../muya';
import type { TState } from '../state/types';
import type { Nullable } from '../types';
import type Clipboard from './index';
import CodeBlockContent from '../block/content/codeBlockContent';
import LangInputContent from '../block/content/langInputContent';
import { ScrollPage } from '../block/scrollPage';
import { tokenizer } from '../inlineRenderer/lexer';
import { atxHeadingBody, splitAtxHeading } from '../state/headings';
import HtmlToMarkdown from '../state/htmlToMarkdown';
import { MarkdownToState } from '../state/markdownToState';
import { isAnyListState, isParagraphState } from '../state/types';
import { getClipboardImageFile, getCopyTextType, isHttpUrl, isStandaloneTableHtml, normalizePastedHTML } from '../utils/paste';
import { mergePasteIntoHeading } from './mergePasteIntoHeading';
import { insertImageSrc, isClipboardImage, replaceSelectedImageSource, resolveImageSrc, tryReplaceSelectedImage } from './pasteImage';
import { tryPasteUrl } from './pasteUrl';
import { PasteType } from './types';

// Everything the per-anchor paste handlers need from the synchronous snapshot
// taken before any block mutation: the target leaf, its wrapper block, and the
// current selection range.
interface IPasteContext {
    anchorBlock: Content;
    wrapperBlock: Nullable<Parent>;
    originWrapperBlock: Nullable<Parent>;
    start: { offset: number };
    end: { offset: number };
    content: string;
}

/**
 * Whether the frozen table-cell selection covers exactly one cell. Mirrors
 * the single-cell shape check used by the copy path: one row containing one
 * cell. Used to decide between replacing a single cell's text and cancelling
 * a multi-cell paste.
 */
function isSingleCellSelected(clipboard: Clipboard): boolean {
    const state = clipboard.selection.table.getStateForCopy();
    if (state == null)
        return false;

    return state.children.length === 1 && state.children[0].children.length === 1;
}

// The deepest last text-bearing leaf of a parsed state (a paragraph inside a
// list / quote), used to sew the anchor's trailing text onto the last block.
function lastLeafState(state: TState): Nullable<{ text: string }> {
    const node = state as { children?: TState[]; text?: string };
    if (Array.isArray(node.children) && node.children.length > 0)
        return lastLeafState(node.children[node.children.length - 1]);

    return typeof node.text === 'string' ? (node as { text: string }) : null;
}

// Append the anchor's trailing text onto the last pasted block; return the caret
// offset (the length before the sewn tail) inside that leaf.
function sewTail(states: TState[], tail: string): number {
    const leaf = lastLeafState(states[states.length - 1]);
    if (leaf == null)
        return 0;

    const offset = leaf.text.length;
    if (tail.length > 0)
        leaf.text += tail;

    return offset;
}

function insertStatesAfter(
    muya: Muya,
    wrapperBlock: Nullable<Parent>,
    states: TState[],
): Nullable<Parent> {
    let wb = wrapperBlock;
    for (const state of states) {
        const newBlock = ScrollPage.loadBlock(state.name).create(muya, state);
        wb?.parent?.insertAfter(newBlock, wb);
        wb = newBlock;
    }

    return wb;
}

// Drop the anchor's wrapper when the paste emptied it. muyajs removes any
// emptied wrapper (removeBlock), so a heading whose text was consumed is
// cleaned up too — not just a paragraph.
function removeEmptyOriginWrapper(originWrapperBlock: Nullable<Parent>): void {
    const blockName = originWrapperBlock?.blockName;
    if (
        blockName !== 'paragraph'
        && blockName !== 'atx-heading'
        && blockName !== 'setext-heading'
    ) {
        return;
    }

    const originState = originWrapperBlock!.getState() as { text?: string };
    if (originState.text === '')
        originWrapperBlock!.remove();
}

function canPlainUrlFallbackAutoLink(
    text: string,
    content: string,
    start: { offset: number },
    end: { offset: number },
): boolean {
    const candidate
        = content.substring(0, start.offset)
            + text
            + content.substring(end.offset);

    return tokenizer(candidate, { hasBeginRules: false }).some(token =>
        token.type === 'auto_link_extension'
        && token.linkType === 'url'
        && token.range.start === start.offset
        && token.range.end === start.offset + text.length,
    );
}

function shouldPreserveBareUrlLinkForPaste(
    text: string,
    content: string,
    start: { offset: number },
    end: { offset: number },
): boolean {
    return isHttpUrl(text) && !canPlainUrlFallbackAutoLink(text, content, start, end);
}

function seatCursorAtSeam(last: Nullable<Parent>, offset: number): void {
    last?.lastContentInDescendant()?.setCursor(offset, offset, true);
}

// muyajs `checkPasteType`: a paragraph always merges inline into the anchor; a
// heading merges (with its marker dropped) only into a non-empty anchor;
// anything else starts a new block. Returns the inline text to merge, or null
// for the NEWLINE path.
function inlineMergeText(state: TState, anchorHasText: boolean): Nullable<string> {
    switch (state.name) {
        case 'paragraph':
            return state.text;
        case 'atx-heading':
            return anchorHasText ? atxHeadingBody(state.text) : null;
        case 'setext-heading':
            return anchorHasText ? state.text : null;
        default:
            return null;
    }
}

// The suffix of a closed heading stays on the heading when the rest of the
// text moves to the final pasted block.
function finishPaste(muya: Muya, ctx: IPasteContext, remaining: TState[], tail: string, removeEmptyOrigin = false): void {
    const { anchorBlock } = ctx;

    if (remaining.length === 0) {
        const offset = anchorBlock.text.length;
        if (tail.length > 0) {
            anchorBlock.text += tail;
            anchorBlock.update();
        }
        anchorBlock.setCursor(offset, offset, true);

        return;
    }

    if (ctx.wrapperBlock?.blockName === 'atx-heading') {
        const split = splitAtxHeading(ctx.content, ctx.start.offset, ctx.end.offset);
        if (split.suffix) {
            anchorBlock.text += split.suffix;
            anchorBlock.update();
        }
        tail = split.tail;
    }
    const sewOffset = sewTail(remaining, tail);
    const last = insertStatesAfter(muya, ctx.wrapperBlock, remaining);
    if (removeEmptyOrigin)
        removeEmptyOriginWrapper(ctx.originWrapperBlock);
    seatCursorAtSeam(last, sewOffset);
}

// MERGE: splice the first state's text into the anchor (head + pasted), sewing
// the anchor's tail onto the last pasted block — or back onto the anchor when
// the paste is a single state.
function pasteInlineMerge(
    muya: Muya,
    ctx: IPasteContext,
    states: TState[],
    mergeText: string,
    head: string,
    tail: string,
): void {
    const { anchorBlock } = ctx;
    const rest = states.slice(1);

    if (rest.length === 0) {
        anchorBlock.text = head + mergeText + tail;
        anchorBlock.update();
        const offset = head.length + mergeText.length;
        anchorBlock.setCursor(offset, offset, true);

        return;
    }

    anchorBlock.text = head + mergeText;
    anchorBlock.update();
    finishPaste(muya, ctx, rest, tail);
}

// NEWLINE: the first state cannot merge into the anchor — insert every state as
// a new block, sewing the tail onto the last and dropping an emptied anchor.
function pasteNewline(
    muya: Muya,
    ctx: IPasteContext,
    states: TState[],
    head: string,
    tail: string,
): void {
    const { anchorBlock } = ctx;
    if (anchorBlock.text !== head) {
        anchorBlock.text = head;
        anchorBlock.update();
    }

    finishPaste(muya, ctx, states, tail, head.length === 0);
}

// The content leaf of the `paraIndex`-th block inside the `itemIndex`-th list
// item — used to seat the caret after a list-merge rebuilds the list block.
function itemParaContent(list: Parent, itemIndex: number, paraIndex: number): Nullable<Content> {
    const item = list.find(itemIndex) as Parent | undefined;
    const para = item?.find(paraIndex) as Parent | undefined;

    return para?.firstContentInDescendant() ?? null;
}

interface IListMergeSeam {
    foldedOnly: boolean;
    itemIndex: number;
    paraIndex: number;
    head: string;
    sewOffset: number;
    canFold: boolean;
    pastedCount: number;
    trailingStates: TState[];
}

// Seat the caret after a list-merge rebuilds the list block: inside the folded
// paragraph, on trailing non-list content, or on the last pasted item.
function seatListMergeCursor(muya: Muya, newList: Parent, seam: IListMergeSeam): void {
    const { foldedOnly, itemIndex, paraIndex, head, sewOffset, canFold, pastedCount, trailingStates } = seam;
    if (foldedOnly) {
        const cursor = itemParaContent(newList, itemIndex, paraIndex);
        const offset = head.length + sewOffset;
        cursor?.setCursor(offset, offset, true);

        return;
    }
    if (trailingStates.length > 0) {
        const last = insertStatesAfter(muya, newList, trailingStates);
        seatCursorAtSeam(last, sewOffset);

        return;
    }
    const lastPastedIndex = itemIndex + pastedCount - (canFold ? 1 : 0);
    seatCursorAtSeam(newList.find(lastPastedIndex) as Nullable<Parent>, sewOffset);
}

// Same list kind + same bullet marker / order delimiter.
function listMarkersMatch(a: TState, b: TState): boolean {
    if (a.name === 'order-list' && b.name === 'order-list')
        return a.meta.delimiter === b.meta.delimiter;
    if (a.name === 'bullet-list' && b.name === 'bullet-list')
        return a.meta.marker === b.meta.marker;
    if (a.name === 'task-list' && b.name === 'task-list') {
        // Ordered and unordered task lists are never the same list.
        if (!!a.meta.ordered !== !!b.meta.ordered)
            return false;

        return a.meta.ordered && b.meta.ordered
            ? a.meta.delimiter === b.meta.delimiter
            : ('marker' in a.meta && 'marker' in b.meta && a.meta.marker === b.meta.marker);
    }

    return false;
}

// A5: pasting a same-kind, same-marker list into a list item merges it into the
// enclosing list (muyajs `pasteCtrl` LIST MERGE) — the first pasted item folds
// inline into the current item, the rest append to the list, and loose/tight
// reconcile (`a.loose || b.loose`). Returns false to fall through to a normal
// paste (no enclosing list, or a mismatched kind/marker).
function tryMergeListPaste(
    clipboard: Clipboard,
    ctx: IPasteContext,
    states: TState[],
    head: string,
    tail: string,
): boolean {
    const firstState = states[0];
    if (!isAnyListState(firstState))
        return false;

    const listItemName = firstState.name === 'task-list' ? 'task-list-item' : 'list-item';
    const listItem = ctx.anchorBlock.closestBlock(listItemName);
    const listBlock = listItem?.parent;
    if (listItem == null || listBlock == null || listBlock.blockName !== firstState.name)
        return false;

    const listState = listBlock.getState();
    if (!isAnyListState(listState) || !listMarkersMatch(listState, firstState))
        return false;

    const itemIndex = listBlock.offset(listItem);
    // The cursor lives in a specific paragraph of the item — not necessarily the
    // first (loose list items hold several blocks). Merge into that paragraph.
    const paraIndex = ctx.wrapperBlock ? (listItem as Parent).offset(ctx.wrapperBlock) : 0;
    const currentItem = listState.children[itemIndex];
    const anchorPara = currentItem?.children[paraIndex];
    if (anchorPara == null || !isParagraphState(anchorPara))
        return false;

    // Sew the anchor's tail onto the last pasted leaf; the head stays here.
    const sewOffset = sewTail(states, tail);
    const pastedItems = firstState.children;
    const pastedFirst = pastedItems[0].children[0];

    // A task list never folds its first item: muyajs prepends an `input` child
    // so its `liChildren[0].type === 'p'` check is false and it appends every
    // pasted item. Bullet/order lists fold the first item's paragraph inline.
    const canFold = firstState.name !== 'task-list' && isParagraphState(pastedFirst);

    const mergedChildren = [...listState.children];
    let foldedOnly = false;
    if (canFold) {
        anchorPara.text = head + pastedFirst.text;
        currentItem.children = [...currentItem.children, ...pastedItems[0].children.slice(1)];
        mergedChildren.splice(itemIndex + 1, 0, ...pastedItems.slice(1));
        // The whole paste folded into `anchorPara` (no extra blocks/items): the
        // caret stays in that paragraph at the seam.
        foldedOnly
            = pastedItems.length === 1
                && pastedItems[0].children.length === 1
                && states.length === 1;
    }
    else {
        anchorPara.text = head;
        mergedChildren.splice(itemIndex + 1, 0, ...pastedItems);
    }

    const loose = listState.meta.loose || firstState.meta.loose;
    const mergedListState = {
        ...listState,
        meta: { ...listState.meta, loose },
        children: mergedChildren,
    };

    const newList = ScrollPage.loadBlock(mergedListState.name).create(
        clipboard.muya,
        mergedListState,
    );
    listBlock.replaceWith(newList);

    seatListMergeCursor(clipboard.muya, newList as Parent, {
        foldedOnly,
        itemIndex,
        paraIndex,
        head,
        sewOffset,
        canFold,
        pastedCount: pastedItems.length,
        trailingStates: states.slice(1),
    });

    return true;
}

// Parse a paste into real blocks. A heading anchor keeps the first line; a
// same-kind list merges into the enclosing list; otherwise a non-heading anchor
// merges the first paragraph/heading inline (head + pasted + tail) or, for
// non-mergeable content, starts new blocks below.
function applyParsedPaste(
    clipboard: Clipboard,
    ctx: IPasteContext,
    markdown: string,
): void {
    const { muya } = clipboard;
    const { anchorBlock, start, end, content } = ctx;

    // An empty / whitespace-only paste is a no-op while parsing; non-empty
    // inline whitespace from text/plain is routed through literal insertion.
    if (markdown.trim().length === 0)
        return;

    const {
        footnote,
        texMathDollars,
        isGitlabCompatibilityEnabled,
        trimUnnecessaryCodeBlockEmptyLines,
        frontMatter,
    } = muya.options;

    const states = new MarkdownToState({
        footnote,
        texMathDollars,
        isGitlabCompatibilityEnabled,
        trimUnnecessaryCodeBlockEmptyLines,
        frontMatter,
    }).generate(markdown);

    if (states.length === 0)
        return;

    const head = content.substring(0, start.offset);
    const tail = content.substring(end.offset);

    const remaining = mergePasteIntoHeading(
        anchorBlock,
        ctx.wrapperBlock,
        states,
        { startOffset: start.offset, endOffset: end.offset },
    );
    if (remaining !== states) {
        finishPaste(muya, ctx, remaining, tail);

        return;
    }

    if (tryMergeListPaste(clipboard, ctx, states, head, tail))
        return;

    let mergeText = inlineMergeText(states[0], head.length > 0);

    // Pasting into a link destination `[text](|)`: a pasted whole markdown link
    // (e.g. a URL the clipboard delivered as a smart-link `[Title](url)`) must
    // contribute only its URL, otherwise it nests as `[text]([Title](url))`.
    if (mergeText != null && head.endsWith('](') && tail.startsWith(')')) {
        const linkMatch = mergeText.match(/^\[.*?\]\((.*)\)$/);
        if (linkMatch)
            mergeText = linkMatch[1];
    }

    if (mergeText != null)
        pasteInlineMerge(muya, ctx, states, mergeText, head, tail);
    else
        pasteNewline(muya, ctx, states, head, tail);
}

// `language-input`, `table.cell.content` and `codeblock.content` never parse a
// paste into blocks — they take the text literally.
function applyLiteralPaste(
    clipboard: Clipboard,
    ctx: IPasteContext,
    initialMarkdown: string,
): void {
    const { anchorBlock, start, end, content } = ctx;
    let markdown = initialMarkdown;

    // A frozen table-cell selection scopes the paste: a single cell gets its
    // text replaced (with `\n` → `<br/>`); a multi-cell rectangle cancels the
    // paste.
    if (
        anchorBlock.blockName === 'table.cell.content'
        && clipboard.selection.table.hasSelection
    ) {
        if (!isSingleCellSelected(clipboard))
            return;

        anchorBlock.text = markdown.trim().replace(/\n/g, '<br/>');
        const offset = anchorBlock.text.length;
        anchorBlock.setCursor(offset, offset, true);
        clipboard.selection.table.clear();

        return;
    }

    // language-input: only the first line is the language; propagate it to the
    // code block (re-highlight + language selector) rather than splicing raw.
    if (anchorBlock.blockName === 'language-input') {
        const firstLine = initialMarkdown.split('\n')[0];
        const newLang
            = content.substring(0, start.offset)
                + firstLine
                + content.substring(end.offset);
        const offset = start.offset + firstLine.length;
        if (anchorBlock instanceof LangInputContent)
            anchorBlock.updateLanguage(newLang);
        else
            anchorBlock.text = newLang;
        anchorBlock.setCursor(offset, offset, true);

        return;
    }

    // A table cell holds a single visual line: trim and fold newlines to
    // `<br/>` (muyajs trims pasted cell text on both the framed and normal path).
    if (anchorBlock.blockName === 'table.cell.content')
        markdown = markdown.trim().replace(/\n/g, '<br/>');

    anchorBlock.text
        = content.substring(0, start.offset)
            + markdown
            + content.substring(end.offset);
    const offset = start.offset + markdown.length;
    anchorBlock.setCursor(offset, offset, true);
    // Update html preview if the out container is `html-block`
    if (
        anchorBlock instanceof CodeBlockContent
        && anchorBlock.outContainer
        && /html-block|math-block|diagram/.test(
            anchorBlock.outContainer.blockName,
        )
    ) {
        // The attachments list of html-block / math-block / diagram blocks
        // always opens with the render preview node, which exposes an
        // `update(text)` method. The LinkedList itself is typed loosely;
        // narrow via a structural shape check before calling.
        const head = anchorBlock.outContainer.attachments.head;
        const updater = head as TreeNode & { update?: (text: string) => void };
        if (typeof updater.update === 'function')
            updater.update(anchorBlock.text);
    }
}

// A8: under Paste as Plain Text, block-level HTML follows muyajs's
// `pasteAsPlainText` copyAsHtml branch — its first line folds into the anchor as
// literal text (the open tag stays visible at the seam), and any remaining lines
// become a single live html-block below, matching muyajs's
// `createBlockP(lines.slice(1).join('\n')) + insertHtmlBlock`.
function applyPlainTextBlockHtml(clipboard: Clipboard, ctx: IPasteContext, text: string): void {
    const { anchorBlock, start, end, content } = ctx;
    const head = content.substring(0, start.offset);
    const tail = content.substring(end.offset);
    const lines = text.trim().split('\n');

    anchorBlock.text = head + lines[0] + tail;
    anchorBlock.update();
    const offset = head.length + lines[0].length;
    anchorBlock.setCursor(offset, offset, true);

    if (lines.length === 1)
        return;

    const htmlState = { name: 'html-block', text: lines.slice(1).join('\n') };
    const newBlock = ScrollPage.loadBlock(htmlState.name).create(clipboard.muya, htmlState);
    ctx.wrapperBlock?.parent?.insertAfter(newBlock, ctx.wrapperBlock);
}

// Block-level HTML (`<ul>`/`<ol>`/`<pre>`/`<blockquote>` … — tags in
// `PARAGRAPH_TYPES`) lands as a live html-block, not a fenced ```html code
// block, so the markup renders in place.
function applyHtmlBlockPaste(
    clipboard: Clipboard,
    ctx: IPasteContext,
    text: string,
): void {
    const { muya } = clipboard;
    const { wrapperBlock, originWrapperBlock } = ctx;
    const state = {
        name: 'html-block',
        text: text.trim(),
    };
    const newBlock = ScrollPage.loadBlock(state.name).create(muya, state);
    wrapperBlock?.parent?.insertAfter(newBlock, wrapperBlock);

    // Drop the empty wrapper the html-block replaced.
    removeEmptyOriginWrapper(originWrapperBlock);

    const offset = state.text.length;
    newBlock.lastContentInDescendant().setCursor(offset, offset, true);
}

// Everything the paste pipeline needs, snapshotted up front so it survives the
// async hops (image hook, HTML normalization) without re-reading a possibly
// detached clipboard.
interface IPasteData {
    text: string;
    html: string;
    imageFile: File | null;
    pasteType: PasteType;
}

// A paste can wait for a system clipboard read, image data or HTML cleanup.
// Across blocks the middle of the selection can change without moving either end.
export function capturePasteTarget(clipboard: Clipboard) {
    const selection = clipboard.selection.getSelection();
    if (!selection)
        return null;

    const { anchor, focus } = selection;
    if (selection.isSelectionInSameBlock) {
        const block = anchor.block;
        const cursor = block.getCursor();
        if (!cursor)
            return null;
        const text = block.text;
        const isCurrent = () => {
            const current = block.getCursor();
            return current?.start.offset === cursor.start.offset
                && current.end.offset === cursor.end.offset && block.text === text;
        };
        return { selection, cursor, isCurrent };
    }

    const { jsonState } = clipboard.muya.editor;
    jsonState.flush();
    const revision = jsonState.revision;
    const isCurrent = () => {
        jsonState.flush();
        const current = clipboard.selection.getSelection();
        return revision === jsonState.revision
            && current?.anchor.block === anchor.block && current.anchor.offset === anchor.offset
            && current.focus.block === focus.block && current.focus.offset === focus.offset;
    };
    return { selection, cursor: null, isCurrent };
}

// Shared by trusted paste events, IME commits and explicit clipboard reads.
async function applyPaste(clipboard: Clipboard, data: IPasteData): Promise<void> {
    const { muya } = clipboard;
    const { bulletListMarker } = muya.options;

    // A file-only clipboard can carry no representation that Muya can insert.
    if (!data.text && !data.html && !data.imageFile && !muya.options.clipboardFilePath)
        return;

    const copiedImage = data.pasteType === PasteType.NORMAL
        && isClipboardImage(data.text, data.html, !!clipboard.selection.image);
    if (copiedImage && clipboard.selection.image)
        return replaceSelectedImageSource(clipboard, data.text);

    // A selected inline image collapses the text selection, so handle the
    // "paste an image over a selected image" replace before reading the
    // (now absent) text selection.
    if (clipboard.selection.image && await tryReplaceSelectedImage(clipboard, data.imageFile))
        return;

    const target = capturePasteTarget(clipboard);
    if (!target)
        return;
    const { selection } = target;
    const { pasteType } = data;
    const imageFile = copiedImage ? null : data.imageFile;
    const text = data.text.replace(/\r\n?/g, '\n');
    let html = copiedImage ? '' : data.html;

    if (target.cursor && !imageFile && !clipboard.selection.image
        && tryPasteUrl(clipboard, selection.anchor.block, text, pasteType))
        return;

    let src: Nullable<string> = null;
    if (!copiedImage && (imageFile || muya.options.clipboardFilePath)) {
        src = await resolveImageSrc(clipboard, imageFile);
        if (!target.isCurrent())
            return;
    }

    // A code cell owns the literal text, even if a second clipboard format
    // contains a link or the text itself looks like block HTML.
    const literalCode = text && target.cursor && selection.anchor.block.blockName === 'codeblock.content';
    if (!literalCode && !src && pasteType === PasteType.NORMAL) {
        const hasClipboardHtml = !!html;
        // Firefox URLs and spreadsheet tables can arrive as text only.
        if (!html && isHttpUrl(text)) {
            const link = document.createElement('a');
            link.setAttribute('href', text);
            link.textContent = text;
            html = link.outerHTML;
        }
        else if (!html && isStandaloneTableHtml(text))
            html = text;

        if (html) {
            const cursor = target.cursor;
            html = await normalizePastedHTML(html, {
                preserveBareUrlLinks: hasClipboardHtml && (cursor
                    ? shouldPreserveBareUrlLinkForPaste(text, selection.anchor.block.text, cursor.start, cursor.end)
                    : isHttpUrl(text)),
            });
            if (!target.isCurrent())
                return;
        }
    }

    const copyType = literalCode ? 'text' : getCopyTextType(html, text, pasteType);
    const converted = !src && copyType === 'html'
        ? new HtmlToMarkdown({ bulletListMarker }).generate(html)
        : '';
    if (!src && !converted && !text)
        return;
    const isPlainInlineSpaces = /^ +$/.test(text);

    // Do not delete anything until all asynchronous work has succeeded.
    let anchorBlock = selection.anchor.block;
    let cursor = target.cursor;
    if (!selection.isSelectionInSameBlock) {
        // Parsed paste ignores whitespace-only Markdown, except literal spaces.
        if (!src && !isPlainInlineSpaces && !(converted || text).trim())
            return;
        clipboard.cutHandler();
        const current = clipboard.selection.getSelection();
        if (!current?.isSelectionInSameBlock)
            return;
        anchorBlock = current.anchor.block;
        cursor = anchorBlock.getCursor();
    }
    if (!cursor)
        return;
    if (src)
        return insertImageSrc(clipboard, anchorBlock, src);

    const { start, end } = cursor;
    const { text: content } = anchorBlock;
    const wrapperBlock = anchorBlock.getAnchor();
    const ctx: IPasteContext = {
        anchorBlock,
        wrapperBlock,
        originWrapperBlock: wrapperBlock,
        start,
        end,
        content,
    };

    if (/html|text/.test(copyType)) {
        const markdown = anchorBlock.blockName === 'codeblock.content' && text ? text : converted || text;

        // Every non-literal anchor always parses through `MarkdownToState`,
        // regardless of line count, so a single line of `# heading` / `- list`
        // / a one-row table becomes real structure.
        const isLiteralAnchor
            = anchorBlock.blockName === 'language-input'
                || anchorBlock.blockName === 'table.cell.content'
                || anchorBlock.blockName === 'codeblock.content';

        if (isLiteralAnchor || isPlainInlineSpaces)
            applyLiteralPaste(clipboard, ctx, isPlainInlineSpaces ? text : markdown);
        else
            applyParsedPaste(clipboard, ctx, markdown);
    }
    else if (pasteType === PasteType.PASTE_AS_PLAIN_TEXT) {
        // Paste as Plain Text inserts block-level HTML as literal text, not a
        // live html-block (muyajs `pasteAsPlainText` copyAsHtml branch).
        applyPlainTextBlockHtml(clipboard, ctx, text);
    }
    else {
        applyHtmlBlockPaste(clipboard, ctx, text);
    }
}

// Entry for a trusted DOM `paste` event (native Cmd/Ctrl+V).
export function pasteSelection(
    clipboard: Clipboard,
    event: ClipboardEvent,
    // `event.clipboardData` is only valid synchronously while the paste event
    // is being dispatched. Once the pipeline yields at its first `await`, the
    // browser may detach the DataTransfer and subsequent `getData()` calls
    // return ''. Snapshot text, HTML and image synchronously below.
    rawText?: string,
    rawHtml?: string,
): Promise<void> {
    event.preventDefault();
    event.stopPropagation();

    if (!event.clipboardData)
        return Promise.resolve();

    const text = rawText ?? event.clipboardData.getData('text/plain');
    const html = rawHtml ?? event.clipboardData.getData('text/html');
    // Snapshot any in-memory image File (the bitmap / "Copy Image" /
    // screenshot case) synchronously too — `clipboardData.files` is also
    // detached after the first `await`.
    const imageFile = getClipboardImageFile(event.clipboardData);

    return applyPaste(clipboard, { text, html, imageFile, pasteType: clipboard.pasteType });
}

// Entry for IME-committed paste-like insertions (for example Android
// keyboard clipboard chips, which insert through InputConnection.commitText
// and never dispatch a DOM paste event). Same normal-paste semantics as
// `pasteSelection`, but fed from a text snapshot instead of a ClipboardEvent.
export function pasteRawText(clipboard: Clipboard, text: string, pasteType = clipboard.pasteType): Promise<void> {
    return applyPaste(clipboard, { text, html: '', imageFile: null, pasteType });
}
