import type { Muya } from '../muya';
import type { Nullable } from '../types';
import type { IClipboardPayload } from './copyData';
import Format from '../block/base/format';
import { classifyInputKind } from '../history';
import { isClipboardEvent, isKeyboardEvent } from '../utils';
import { getClipboardData, writeClipboardData } from './copyData';
import { cutSelection, deleteTableSelection, insertTextAtCursor } from './cut';
import { capturePasteTarget, pasteRawText, pasteSelection } from './paste';
import { pasteImageSrc } from './pasteImage';
import { CopyType, PasteType } from './types';

// Only editing keys may replace a selection. Android can send Process or
// Unidentified before the actual edit arrives through beforeinput.
export function shouldCrossBlockCut(key: string, metaKey: boolean, ctrlKey: boolean): boolean {
    if (metaKey || ctrlKey)
        return false;

    return key === 'Backspace' || key === 'Delete' || key === 'Enter' || Array.from(key).length === 1;
}

const FOREIGN_INPUT_TYPES = new Set([
    'deleteByCut',
    'deleteByDrag',
    'deleteCompositionText',
    'insertCompositionText',
    'insertFromDrop',
    'insertFromPaste',
    'insertFromPasteAsQuotation',
    'insertLineBreak',
    'insertParagraph',
]);

export function crossBlockReplacement(inputType: string, data: Nullable<string>): string | null {
    if (FOREIGN_INPUT_TYPES.has(inputType))
        return null;

    switch (classifyInputKind(inputType)) {
        case 'delete':
            return '';
        case 'insert':
            return data ?? '';
        default:
            return null;
    }
}

class Clipboard {
    public copyType: CopyType = CopyType.NORMAL;
    public pasteType: PasteType = PasteType.NORMAL;
    public copyInfo: string = '';

    get selection() {
        return this.muya.editor.selection;
    }

    get scrollPage() {
        return this.muya.editor.scrollPage;
    }

    static create(muya: Muya) {
        const clipboard = new Clipboard(muya);
        clipboard._listen();

        return clipboard;
    }

    constructor(public muya: Muya) {}

    private _listen() {
        const ownsEvent = () => {
            if (this.muya.hasFocus())
                return true;
            return this.muya.isReadOnly
                && !document.activeElement?.matches('input, textarea, [contenteditable="true"]')
                && this.muya.domNode.contains(document.getSelection()?.anchorNode ?? null);
        };

        const copyCutHandler = (event: Event) => {
            if (!ownsEvent() || !isClipboardEvent(event))
                return;
            event.preventDefault();
            event.stopPropagation();

            const isCut = event.type === 'cut';
            if (isCut && this.muya.isReadOnly)
                return;

            const written = this.copyHandler(event);
            if (isCut && written)
                this.cutHandler();
        };

        const keydownHandler = (event: Event) => {
            if (this.muya.isReadOnly || !ownsEvent() || !isKeyboardEvent(event) || event.defaultPrevented || event.isComposing)
                return;
            const { key, metaKey } = event;

            if (this.selection.table.hasSelection) {
                if (!metaKey && (key === 'Backspace' || key === 'Delete')) {
                    event.preventDefault();
                    deleteTableSelection(this);
                }
                return;
            }

            const { isSelectionInSameBlock } = this.selection.getSelection() ?? {};
            if (isSelectionInSameBlock)
                return;

            if (!shouldCrossBlockCut(key, metaKey, event.ctrlKey))
                return;

            // Enter over a cross-block selection: suppress the corrupting native
            // Enter and mirror the same-block path — delete then split (#2443).
            if (key === 'Enter') {
                event.preventDefault();
                this.cutHandler();
                const block = this.muya.editor.activeContentBlock;
                if (!event.shiftKey && block instanceof Format)
                    block.enterHandler(event);
                return;
            }

            if (key === 'Backspace' || key === 'Delete')
                event.preventDefault();

            this.cutHandler();
        };

        const pasteHandler = (event: Event) => {
            if (ownsEvent() && isClipboardEvent(event))
                this.pasteHandler(event);
        };

        // Android IME clipboard chips insert text through InputConnection
        // commitText instead of a DOM paste event. For multi-line text the
        // browser's default insertion clones the content spans per line -
        // clones carry no block link, so the whole insertion bypasses the
        // block model (visible text that cut/delete/save cannot touch).
        // Intercept paste-like beforeinput and run it through Muya's own
        // paste pipeline instead.
        const beforeInputHandler = (event: Event) => {
            if (this.muya.isReadOnly || !ownsEvent() || !(event instanceof InputEvent) || !event.cancelable || event.defaultPrevented || event.isComposing)
                return;

            const { inputType } = event;
            const text = event.dataTransfer?.getData('text/plain') ?? event.data ?? '';
            const isPasteLike
                = inputType === 'insertFromPaste'
                    || inputType === 'insertReplacementText'
                    || (inputType === 'insertText' && /[\r\n]/.test(text));

            if (isPasteLike && text) {
                event.preventDefault();
                void pasteRawText(this, text);
                return;
            }

            if (document.getSelection()?.isCollapsed !== false)
                return;

            const replacement = crossBlockReplacement(inputType, text);
            if (replacement == null || this.selection.getSelection()?.isSelectionInSameBlock !== false)
                return;

            event.preventDefault();
            this.cutHandler();
            if (replacement)
                insertTextAtCursor(this, replacement);
        };

        const { eventCenter } = this.muya;

        eventCenter.attachDOMEvent(document, 'copy', copyCutHandler);
        eventCenter.attachDOMEvent(document, 'cut', copyCutHandler);
        eventCenter.attachDOMEvent(document, 'paste', pasteHandler);
        eventCenter.attachDOMEvent(document, 'beforeinput', beforeInputHandler);
        eventCenter.attachDOMEvent(document, 'keydown', keydownHandler);
    }

    getClipboardData(): IClipboardPayload {
        return getClipboardData(this);
    }

    cutSelectionToClipboardData(payload = this.getClipboardData()): IClipboardPayload {
        if (this.muya.isReadOnly)
            return payload;
        const selectionBeforeCut = this.selection.getSelection();
        if (payload.text) {
            this.cutHandler();
            this.muya.editor.jsonState.flush();
            const changedBlock = this.selection.getSelection()?.focus.block
                ?? selectionBeforeCut?.focus.block
                ?? selectionBeforeCut?.anchor.block;
            if (changedBlock)
                this.muya.eventCenter.emit('content-change', { block: changedBlock });
        }

        return payload;
    }

    copyHandler(event: ClipboardEvent): boolean {
        return writeClipboardData(this, event);
    }

    cutHandler(): void {
        if (this.muya.isReadOnly)
            return;
        cutSelection(this);
    }

    pasteHandler(
        event: ClipboardEvent,
        rawText?: string,
        rawHtml?: string,
    ): Promise<void> {
        if (this.muya.isReadOnly)
            return Promise.resolve();
        return pasteSelection(this, event, rawText, rawHtml);
    }

    copyAsMarkdown() {
        this.copyType = CopyType.COPY_AS_MARKDOWN;
        document.execCommand('copy');
        this.copyType = CopyType.NORMAL;
    }

    copyAsHtml() {
        this.copyType = CopyType.COPY_AS_HTML;
        document.execCommand('copy');
        this.copyType = CopyType.NORMAL;
    }

    copyAsRich() {
        this.copyType = CopyType.COPY_AS_RICH;
        document.execCommand('copy');
        this.copyType = CopyType.NORMAL;
    }

    // Chromium removed programmatic clipboard reads via
    // `document.execCommand('paste')` — it returns false and fires no paste
    // event, so the old flag + execCommand approach pasted nothing. Read the
    // clipboard text ourselves and feed it through the paste pipeline.
    pasteAsPlainText(): Promise<void> {
        return this.pasteFromClipboard(PasteType.PASTE_AS_PLAIN_TEXT);
    }

    async pasteFromClipboard(pasteType = PasteType.NORMAL): Promise<void> {
        if (this.muya.isReadOnly)
            return;
        const image = this.selection.image;
        const target = image ? null : capturePasteTarget(this);
        if (!image && !target)
            return;
        const text = await this._readClipboardText();
        if (this.muya.isReadOnly || !text || this.selection.image !== image || (target && !target.isCurrent()))
            return;
        await pasteRawText(this, text, pasteType);
    }

    // Insert an image at the cursor from an explicit `src` (a saved file path or
    // `data:` URL), routing through `imageAction` like a clipboard image paste.
    // Drives the macOS screenshot flow, which can no longer use the removed
    // `document.execCommand('paste')`.
    pasteImage(src: string): Promise<void> {
        return pasteImageSrc(this, src);
    }

    private async _readClipboardText(): Promise<string> {
        // Sandboxed Electron renderers can't reach the system clipboard
        // directly, so the embedder supplies a reader (e.g. an IPC bridge to
        // Electron's native `clipboard`). Fall back to the async Clipboard API
        // for standalone (browser) use.
        const reader = this.muya.options.clipboardText;
        if (typeof reader === 'function') {
            try {
                return await reader();
            }
            catch {
                return '';
            }
        }

        if (typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
            try {
                return await navigator.clipboard.readText();
            }
            catch {
                return '';
            }
        }

        return '';
    }

    copy(type: CopyType, info: string) {
        this.copyType = type;
        this.copyInfo = info;
        document.execCommand('copy');
        this.copyType = CopyType.NORMAL;
    }
}

export default Clipboard;
