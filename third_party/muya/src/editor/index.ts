import type { JSONOp, JSONOpComponent, JSONOpList } from 'ot-json1';
import type Content from '../block/base/content';
import type Format from '../block/base/format';
import type { Muya } from '../muya';
import type { IHistorySelection } from '../selection/types';
import type { TState } from '../state/types';
import type { Nullable } from '../types';
import * as otText from 'ot-text-unicode';
import { fromEvent, merge } from 'rxjs';
import { registerBlocks } from '../block';
import { ScrollPage } from '../block/scrollPage';
import Clipboard from '../clipboard';
import { CLASS_NAMES, isFirefox } from '../config';
import History from '../history';
import InlineRenderer from '../inlineRenderer';
import { Search } from '../search';
import Selection from '../selection';
import { SelectionType } from '../selection/types';
import JSONState from '../state';
import { hasPick, isHTMLElement, isHTMLInputElement } from '../utils';
import { getBlock } from '../utils/dom';
import logger from '../utils/logger';
import { isIndentShortcut } from '../utils/tab';
import { attachDragDropImageHandlers } from './dragDropImage';
import { TextDrag } from './dragDropText';
import { attachLinkMouseHandlers } from './linkMouseEvents';
import { handleIndentShortcut, handleTabSelection, shouldHandleTabSelection } from './tab';

const debug = logger('editor:');

const NATIVE_FORMATS: Record<string, string> = {
    formatBold: 'strong',
    formatItalic: 'em',
    formatUnderline: 'u',
    formatStrikeThrough: 'del',
    formatSuperscript: 'sup',
    formatSubscript: 'sub',
    formatRemove: 'clear',
};

// The pick/drop walkers operate on live block-tree nodes (ScrollPage,
// Parent, Content). The tree's instance methods (queryBlock, find,
// insertBefore, etc.) are not all exposed on a single TS type, and
// ot-json1 op descents are dynamically shaped — so we type these as
// BlockNode (loose structural alias) inside the inner walkers and let
// the runtime branches do the actual narrowing.
type BlockNode = {
    queryBlock?: (path: (string | number)[]) => BlockNode | undefined;
    find?: (key: number | string) => BlockNode;
    remove?: (source: string) => void;
    replaceWith?: (newBlock: BlockNode, source: string) => void;
    insertBefore?: (newBlock: BlockNode, ref: BlockNode, source: string) => void;
    append?: (newBlock: BlockNode, source: string) => void;
    update?: (value?: unknown, source?: string) => void;
    blockName?: string;
    align?: string;
    _text?: string;
    text?: string;
    meta?: { lang?: string; type?: string };
    parent?: BlockNode;
} | undefined;

function descend(
    subDoc: BlockNode,
    descent: JSONOpList,
    stack: BlockNode[],
): { subDoc: BlockNode; i: number } {
    let i = 0;

    for (; i < descent.length; i++) {
        const d = descent[i];
        if (Array.isArray(d))
            break;
        if (typeof d === 'object')
            continue;
        stack.push(subDoc);
        // Its valid to descend into a null space - just we can't pick there.
        subDoc = subDoc == null ? undefined : subDoc.queryBlock?.([d]);
    }

    return { subDoc, i };
}

function restore(
    subDoc: BlockNode,
    descent: JSONOpList,
    stack: BlockNode[],
    i: number,
): BlockNode {
    // Then back again.
    for (--i; i >= 0; i--) {
        const d = descent[i];
        if (typeof d !== 'object') {
            const container = stack.pop();
            if (
                subDoc
                === (container == null ? undefined : container.queryBlock?.([d as string | number]))
            ) {
                subDoc = container;
            }
            else {
                if (subDoc === undefined) {
                    // TODO: handler typeof d === 'string'
                    if (typeof d === 'number')
                        container?.find?.(d)?.remove?.('api');
                    subDoc = container;
                }
                else {
                    if (typeof d === 'number')
                        container?.find?.(d)?.replaceWith?.(subDoc, 'api');
                    subDoc = container;
                }
            }
        }
        else if (!Array.isArray(d) && hasPick(d)) {
            subDoc = undefined;
        }
    }

    return subDoc;
}

// Phase 1: Pick. Returns updated subDocument.
function pick(subDoc: BlockNode, descent: JSONOpList): BlockNode {
    const stack: BlockNode[] = [];

    const descended = descend(subDoc, descent, stack);
    subDoc = descended.subDoc;
    const i = descended.i;

    // Children. These need to be traversed in reverse order here.
    for (let j = descent.length - 1; j >= i; j--)
        subDoc = pick(subDoc, descent[j] as JSONOpList);

    return restore(subDoc, descent, stack, i);
}

function drop(root: BlockNode, descent: JSONOpList, muya: Muya): BlockNode {
    let subDoc = root;
    let i = 0; // For reading
    let m = 0;
    const rootContainer: { root: BlockNode } = { root }; // This is an avoidable allocation.
    let container: BlockNode | { root: BlockNode } = rootContainer;
    let key: string | number = 'root'; // For writing

    function mut() {
        for (; m < i; m++) {
            const d = descent[m];
            if (typeof d === 'object')
                continue;
            if (key === 'root') {
                const wrap = container as { root: BlockNode };
                container = wrap.root;
            }
            else {
                container = (container as BlockNode)?.queryBlock?.([key]);
            }
            key = d as string | number;
        }
    }

    function applyInsert(comp: JSONOpComponent) {
        // Insert
        mut();
        const cur = container as BlockNode;
        const ref = cur?.find?.(key);
        if (typeof key === 'number') {
            const insertedState = comp.i as { name: string };
            const newBlock = ScrollPage.loadBlock(insertedState.name).create(muya, insertedState) as BlockNode;
            if (cur && newBlock) {
                if (ref)
                    cur.insertBefore?.(newBlock, ref, 'api');
                else
                    cur.append?.(newBlock, 'api');
            }

            subDoc = newBlock;
        }
        else {
            switch (key) {
                case 'checked': {
                    ref?.update?.(comp.i, 'api');
                    break;
                }

                case 'meta':
                    // Do nothing.
                    break;

                default:
                    debug.warn(`Unknown operation path ${key}`);
                    break;
            }
        }
    }

    function applyTextEdit(es: NonNullable<JSONOpComponent['es']>) {
        // Edit. Ok because its illegal to drop inside mixed region
        mut();
        const sd = subDoc!;
        if (sd.blockName === 'table.cell') {
            sd.align = otText.type.apply(sd.align ?? '', es) as string;
        }
        else if (sd.blockName === 'language-input') {
            sd._text = otText.type.apply(sd.text ?? '', es) as string;
            if (sd.parent?.meta)
                sd.parent.meta.lang = sd.text;
            sd.update?.();
        }
        else if (sd.blockName === 'code-block') {
            // Handle modify code block type.
            if (sd.meta)
                sd.meta.type = otText.type.apply(sd.meta.type ?? '', es) as string;
        }
        else {
            sd._text = otText.type.apply(sd.text ?? '', es) as string;
            sd.update?.();
        }
    }

    for (; i < descent.length; i++) {
        const d = descent[i];

        if (Array.isArray(d)) {
            const child = drop(subDoc, d, muya);
            if (child !== subDoc && child !== undefined) {
                mut();
                // It maybe never go into this if statement.
                if (key === 'root')
                    (container as { root: BlockNode }).root = child;
                else
                    (container as Record<string, BlockNode>)[key] = child;
                subDoc = child;
            }
        }
        else if (typeof d === 'object') {
            const comp = d as JSONOpComponent;
            if (comp.i !== undefined)
                applyInsert(comp);

            if (comp.es)
                applyTextEdit(comp.es);
        }
        else {
            subDoc = subDoc != null ? subDoc.queryBlock?.([d]) : undefined;
        }
    }

    return rootContainer.root;
}

export class Editor {
    jsonState: JSONState;
    inlineRenderer: InlineRenderer;
    selection: Selection;
    searchModule: Search;
    clipboard: Clipboard;
    history: History;
    textDrag?: TextDrag;
    scrollPage: Nullable<ScrollPage> = null;

    private _activeContentBlock: Nullable<Content> = null;
    private _pendingInput: { event: Event; selection: Nullable<IHistorySelection> } | null = null;
    private _inputSelection: Nullable<IHistorySelection> = null;
    private _lastInputEnd: Nullable<IHistorySelection> = null;

    get isComposing() {
        return this._pendingInput?.event.type === 'compositionstart';
    }

    get selectionBeforeEdit() {
        return this._inputSelection ?? this.selection.getSelection();
    }

    constructor(private _muya: Muya) {
        const state = _muya.options.json || _muya.options.markdown || '';

        this.jsonState = new JSONState(_muya, state);
        this.inlineRenderer = new InlineRenderer(_muya);
        this.selection = new Selection(_muya);
        this.searchModule = new Search(_muya);
        this.clipboard = Clipboard.create(_muya);
        this.history = new History(_muya);
    }

    get activeContentBlock() {
        return this._activeContentBlock;
    }

    set activeContentBlock(block) {
        const { activeContentBlock: oldActiveContentBlock } = this;
        if (block !== oldActiveContentBlock) {
            this._activeContentBlock = block;
            if (oldActiveContentBlock)
                oldActiveContentBlock.blurHandler();

            if (block)
                block.focusHandler();
        }
    }

    init(options: { focus?: boolean } = {}) {
        registerBlocks();

        const muya = this._muya;
        const state = this.jsonState.getState();

        this.scrollPage = ScrollPage.create(muya, state);

        muya.eventCenter.on('json-change', () => this.inlineRenderer.refreshReferenceTargets());
        this._dispatchEvents();
        // Hovering a rendered link wrapper dispatches `muya-link-tools` so the
        // staged popover lights up. Cleanup is handled by `muya.destroy()` →
        // `detachAllDomEvents`.
        attachLinkMouseHandlers(muya);
        // Dropping an image file or web-link image into the editor inserts it
        // as a new `![](src)` block. Cleanup is likewise handled by
        // `detachAllDomEvents`.
        attachDragDropImageHandlers(muya);
        this.textDrag = new TextDrag(muya);
        if (options.focus !== false)
            this.focus();
    }

    private _dispatchEvents() {
        const { domNode } = this._muya;

        // Native edits move the DOM caret before input. A composition has one
        // starting selection even if the IME sends several beforeinput events.
        const rememberInput = (event: Event) => {
            if (this._muya.isReadOnly)
                return;
            if (event instanceof InputEvent && event.inputType?.startsWith('format')) {
                // Native rich text changes bypass Markdown, history and autosave.
                if (event.defaultPrevented || !event.cancelable || isHTMLInputElement(event.target)
                    || event.target instanceof HTMLTextAreaElement)
                    return;
                event.preventDefault();
                const command = NATIVE_FORMATS[event.inputType];
                if (!command || event.isComposing || this.isComposing || this.selection.type !== SelectionType.TEXT)
                    return;
                const range = this.selection.getSelection();
                const anchor = range?.anchor.block.domNode;
                const focus = range?.focus.block.domNode;
                if (!range || range.isCollapsed || !anchor || !focus || !domNode.contains(anchor) || !domNode.contains(focus))
                    return;
                this.jsonState.flush();
                this.history.cutoff();
                this.selection.adoptSelection(range.anchor, range.focus);
                this._muya.format(command);
                this.jsonState.flush();
                this.history.cutoff();
                return;
            }
            if (event.type === 'beforeinput' && this._pendingInput?.event.type === 'compositionstart')
                return;
            this._pendingInput = { event, selection: this.selection.getSelection() };
        };
        this._muya.eventCenter.attachDOMEvent(domNode, 'beforeinput', rememberInput, true);
        this._muya.eventCenter.attachDOMEvent(domNode, 'compositionstart', rememberInput, true);

        const eventHandler = (event: Event) => {
            const selectionResult = this.selection.getSelection();
            const anchorBlock = selectionResult?.anchor.block;
            const isSelectionInSameBlock = selectionResult?.isSelectionInSameBlock;
            // The Android menu can clear or move the DOM selection before
            // compositionend. Commit the original block without moving the
            // new caret or sending the commit to the newly selected block.
            if (event.type === 'compositionend') {
                const owner = this._inputSelection?.anchor.block;
                if (owner && (!isSelectionInSameBlock || anchorBlock !== owner)) {
                    if (this._muya.isBlockInDocument(owner)) {
                        owner.finishComposition();
                        // The next input already belongs to another caret,
                        // even if it arrives in this same animation frame.
                        this.jsonState.flush();
                        this.history.cutoff();
                    }
                    return;
                }
            }
            // Fix issue that language input can not get focus when it's empty(Firefox only)
            if (
                event.type === 'click'
                && isFirefox
                && isHTMLElement(event.target)
                && event.target.textContent === ''
                && event.target.classList.contains(CLASS_NAMES.MU_LANGUAGE_INPUT)
            ) {
                (getBlock(event.target) as Content | undefined)?.setCursor(0, 0, true);
                return;
            }

            if (!isSelectionInSameBlock || !anchorBlock) {
                this.activeContentBlock = null;
                return;
            }

            this.activeContentBlock = anchorBlock;

            switch (event.type) {
                case 'click': {
                    anchorBlock.clickHandler(event);
                    break;
                }
                case 'input': {
                    anchorBlock.inputHandler(event);
                    break;
                }
                case 'keydown': {
                    anchorBlock.keydownHandler(event);
                    break;
                }
                case 'keyup': {
                    anchorBlock.keyupHandler(event);
                    break;
                }
                case 'compositionend':
                case 'compositionstart': {
                    anchorBlock.composeHandler(event);
                    break;
                }
            }
        };

        merge(
            fromEvent(domNode, 'click'),
            fromEvent(domNode, 'input'),
            fromEvent(domNode, 'keydown'),
            fromEvent(domNode, 'keyup'),
            fromEvent(domNode, 'compositionend'),
            fromEvent(domNode, 'compositionstart'),
        ).subscribe((event) => {
            if (this._muya.isReadOnly)
                return;
            // A checkbox emits input after its click. Forwarding it to the
            // last text selection refocuses that paragraph and scrolls to it.
            if (isHTMLInputElement(event.target) && event.target.type === 'checkbox')
                return;

            if (event instanceof KeyboardEvent && event.type === 'keydown'
                && (event.key === 'Tab' || isIndentShortcut(event))) {
                const indentShortcut = event.key !== 'Tab';
                if (event.defaultPrevented || event.isComposing || this._pendingInput?.event.type === 'compositionstart'
                    || (!indentShortcut && (event.ctrlKey || event.altKey || event.metaKey))
                    || this.selection.type !== SelectionType.TEXT)
                    return;

                const selection = this.selection.getSelection();
                if (!selection)
                    return;
                this.jsonState.flush();
                this.history.cutoff();
                this._inputSelection = selection;
                try {
                    if (indentShortcut)
                        handleIndentShortcut(this._muya, event, selection);
                    else if (shouldHandleTabSelection(selection))
                        handleTabSelection(this._muya, event, selection);
                    else
                        eventHandler(event);
                    this.jsonState.flush();
                }
                finally {
                    this._inputSelection = null;
                    this.history.cutoff();
                }
                return;
            }

            const pending = this._pendingInput;
            // finishEditing or a document replacement already consumed it.
            if (event.type === 'compositionend' && !this.isComposing)
                return;
            if (!pending || (event.type !== 'input' && event.type !== 'compositionend'))
                return eventHandler(event);

            if (event.type === 'input' && pending.event.type === 'compositionstart')
                return eventHandler(event);

            this._pendingInput = null;
            if (pending.event.defaultPrevented || (event.type === 'input' && pending.event.target !== event.target))
                return eventHandler(event);

            const { selection } = pending;
            const last = this._lastInputEnd;
            // A second input can arrive before the previous frame was
            // committed. Split it only if the user moved the caret.
            if (selection && last && (
                !selection.isCollapsed || !last.isCollapsed
                || selection.anchor.block !== last.anchor.block
                || selection.anchor.offset !== last.anchor.offset
            )) {
                this.jsonState.flush();
                this.history.cutoff();
            }
            this._inputSelection = selection;
            try {
                eventHandler(event);
                this._lastInputEnd = this.selection.getSelection();
            }
            finally {
                this._inputSelection = null;
            }
        });
    }

    focus() {
        const { selection, scrollPage } = this;
        const { anchorBlock, anchorPath, anchor, focus } = selection;

        // Restore the user's last caret when it is still in the tree, so a
        // focus() triggered after a blur (e.g. the command palette) keeps
        // block-level commands operating on the block the user was editing
        // rather than the first block of the document.
        if (
            anchorBlock
            && anchor
            && focus
            && scrollPage?.queryBlock(anchorPath) === anchorBlock
        ) {
            anchorBlock.setCursor(anchor.offset, focus.offset, true);
            return;
        }

        // TODO: the cursor maybe passed by muya options.cursor, and no need to find the first leaf block.
        const firstLeafBlock = scrollPage?.firstContentInDescendant();

        if (firstLeafBlock == null)
            return;

        const cursor = {
            path: firstLeafBlock.path,
            block: firstLeafBlock,
            anchor: {
                offset: 0,
            },
            focus: {
                offset: 0,
            },
        };

        const needUpdated
            = firstLeafBlock.blockName === 'paragraph.content'
                && (firstLeafBlock as Format).checkNeedRender(cursor);

        firstLeafBlock.setCursor(0, 0, needUpdated);
    }

    updateContents(operations: JSONOp, selection: Nullable<IHistorySelection>, source: string) {
        const muya = this._muya;
        if (!muya.canMutate)
            return;
        // Mount every top-level block the operation touches BEFORE it reaches
        // the state: the DOM pick/drop below resolves blocks via queryBlock,
        // which would otherwise materialize an unmounted target from the
        // ALREADY-updated state and then drop the same operation onto it a
        // second time — a permanent state/DOM fork (#4887 review).
        if (operations !== null)
            this.scrollPage?.ensureMountedForOperation(operations);
        // ot-json1 no-op (`null`) is forwarded to dispatch — JSONState
        // short-circuits internally so listeners still see a json-change
        // event for the no-op.
        this.jsonState.dispatch(operations, source);

        // Codes bellow are copy from `ot-json1.apply` and modified.
        if (operations === null)
            return;

        try {
            // On-demand mounting must not run inside the walk: the state is
            // post-dispatch here, so a mount would materialize nodes the
            // walker itself is about to drop (duplicates). Targets were
            // pre-mounted above; a miss below fails into the rebuild path.
            this.scrollPage?.suspendOnDemandMount();
            const snapshot = pick(this.scrollPage as BlockNode, operations);

            drop(snapshot, operations, muya);

            this.scrollPage?.resumeOnDemandMount();
            this._restoreSelection(selection);
        }
        catch (error) {
            this.scrollPage?.resumeOnDemandMount();
            // The incremental walk left the live tree half-applied (pick removed
            // blocks drop never re-inserted). The json state is authoritative and
            // already up to date — rebuild from it instead of leaving an empty doc.
            debug.error(`updateContents incremental apply failed; rebuilding from state: ${String(error)}`);
            this.scrollPage!.updateState(this.jsonState.getState());
            this._restoreSelection(selection, true);
        }
    }

    private _restoreSelection(selection: Nullable<IHistorySelection>, treeRebuilt = false) {
        if (!selection) {
            // Nothing to restore — but the op that just applied may have
            // removed the subtree the active content block lives in (e.g.
            // undoing an op whose recorded selection predates the history's
            // selection bookkeeping). Never leave consumers a reference
            // into detached DOM: a detached block keeps its internal parent
            // links, so climb until the scroll page (attached) or a dead
            // end (detached). The climb must STOP at the scroll page — it
            // has a non-block parent of its own.
            let node = this.activeContentBlock?.parent ?? null;
            while (node && node !== (this.scrollPage as unknown) && node.parent)
                node = node.parent;
            if (this.activeContentBlock != null && node !== (this.scrollPage as unknown))
                this.activeContentBlock = null;
            return;
        }

        const { anchor, focus, isSelectionInSameBlock } = selection;
        // `ScrollPage.queryBlock` consumes the path array in place (`path.shift`),
        // so query against a copy and leave the caller's selection untouched.
        const cursorBlock = this.scrollPage?.queryBlock([...anchor.path]);

        // A recorded path can stop resolving after an op shifted the
        // top-level indices — undoing a whole-table delete re-inserts the
        // table exactly where the recorded paragraph path points, and the
        // paragraph-shaped remainder misses inside it. Fall back to the
        // LONGEST RESOLVABLE PREFIX of the path and land on its nearest
        // content with a collapsed caret: local to the edit, instead of the
        // old `focus()` fallback teleporting the caret to the document head.
        const toContent = (block: typeof cursorBlock) =>
            block == null ? null : block.isContent() ? block : block.firstContentInDescendant();

        let cursorContent = toContent(cursorBlock);
        for (let length = anchor.path.length - 1; length > 0 && cursorContent == null; length--)
            cursorContent = toContent(this.scrollPage?.queryBlock(anchor.path.slice(0, length)));

        const begin = Math.min(anchor.offset, focus.offset);
        const end = Math.max(anchor.offset, focus.offset);

        if (isSelectionInSameBlock && cursorContent) {
            if (cursorContent === cursorBlock)
                cursorContent.setCursor(anchor.offset, focus.offset, true);
            else
                cursorContent.setCursor(0, 0, true);

            return;
        }

        // When the tree was rebuilt wholesale (rebuildContents), the saved
        // selection's cached `anchorBlock` / `focusBlock` reference DETACHED
        // nodes from the previous tree — resolving them would set the native DOM
        // range onto a detached node and crash the next `getSelection()` read.
        // Re-resolve the caret from the (cloned) path against the fresh tree;
        // fall back to the nearest content at that path, then to focusing the
        // first content block of the document.
        if (treeRebuilt) {
            if (cursorContent === cursorBlock && cursorContent)
                cursorContent.setCursor(begin, end, true);
            else if (cursorContent)
                cursorContent.setCursor(0, 0, true);
            else
                this.focus();

            return;
        }

        // Incremental (updateContents) path. Clone the paths so
        // `queryBlock(path)` can't drain the caller's arrays — notably the
        // selection object stored in the undo stack.
        const anchorBlock = this.scrollPage?.queryBlock([...anchor.path]);
        const focusBlock = this.scrollPage?.queryBlock([...focus.path]);
        if (!anchorBlock || !anchorBlock.isContent() || !focusBlock || !focusBlock.isContent()) {
            if (cursorContent)
                cursorContent.setCursor(0, 0, true);
            else
                this.focus();
            return;
        }

        this.selection.setSelection(
            { offset: anchor.offset, block: anchorBlock, path: [...anchor.path] },
            { offset: focus.offset, block: focusBlock, path: [...focus.path] },
        );
    }

    /**
     * Apply a history op by rebuilding the live block tree wholesale instead of
     * walking it incrementally (`updateContents`). The op is dispatched to the
     * authoritative json state, then `ScrollPage.updateState` re-creates the DOM
     * from that state — the same safe path `setContent` uses. Used for undo/redo
     * of whole-document boundaries (e.g. exiting source-code mode) whose op
     * shapes the incremental pick/drop walker cannot apply without desyncing the
     * DOM from the json state.
     */
    rebuildContents(operations: JSONOp, selection: Nullable<IHistorySelection>, source: string) {
        if (!this._muya.canMutate)
            return;
        this.jsonState.dispatch(operations, source);

        const state = this.jsonState.getState();
        this.scrollPage!.updateState(state);

        // The tree was rebuilt wholesale, so the selection's cached block
        // references are stale — resolve the caret from paths instead.
        this._restoreSelection(selection, true);
    }

    applyTextDrop(selection: IHistorySelection, edit: () => void) {
        const { jsonState, history } = this;
        jsonState.flush();
        history.cutoff();
        this._inputSelection = selection;
        try {
            edit();
        }
        catch (error) {
            // The operations have not been flushed. Discard them and rebuild
            // both leaves from the committed tree without clearing history.
            const state = jsonState.getState();
            jsonState.setContent(state);
            this.scrollPage!.updateState(state);
            this._restoreSelection(selection, true);
            this.searchModule.refresh();
            throw error;
        }
        finally {
            this._inputSelection = null;
        }
        jsonState.flush();
        history.cutoff();
    }

    finishEditing() {
        this.textDrag?.cancel(false);
        // Disabling contenteditable can discard the final IME event on Android.
        const block = this._pendingInput?.selection?.anchor.block;
        if (this.isComposing && block && this._muya.isBlockInDocument(block))
            block.finishComposition();
        this._pendingInput = null;
        this._lastInputEnd = null;
    }

    setContent(content: TState[] | string, autoFocus = false) {
        this.textDrag?.cancel(false);
        this._pendingInput = null;
        this._lastInputEnd = null;
        this.jsonState.setContent(content);
        const state = this.jsonState.getState();

        this.scrollPage!.updateState(state);
        // The old document's selection must not leak into the new one:
        // focus() re-resolves the stale anchorPath against the fresh tree,
        // and during a progressive mount that path query would force-mount
        // up to (or past) the old caret (#4887 review). Callers restore
        // carets through their own flows afterwards.
        this.selection.clear();
        this.activeContentBlock = null;
        this.history.clear();
        this.searchModule.reset();

        if (autoFocus)
            this.focus();
    }
}
