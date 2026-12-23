import type Content from '../block/base/content';
import type { Token } from '../inlineRenderer/types';
import type Clipboard from './index';
import { tokenizer } from '../inlineRenderer/lexer';
import { PasteType } from './types';

function singleHttpUrl(text: string): string | null {
    const candidate = text.trim();
    if (!/^https?:\/\//i.test(candidate) || /\s/.test(candidate))
        return null;
    try {
        const url = new URL(candidate);
        return url.hostname ? candidate : null;
    }
    catch {
        return null;
    }
}

// Escape literal text without quoting complete formatting or existing escapes.
function linkLabel(tokens: Token[], text: string, start: number, end: number): string | null {
    let label = '';
    let offset = start;
    const visit = (items: Token[]): boolean => items.every((token) => {
        const { range } = token;
        if (range.end <= start || range.start >= end)
            return true;
        if (token.type === 'text') {
            const left = Math.max(start, range.start);
            const right = Math.min(end, range.end);
            label += text.slice(offset, left) + text.slice(left, right).replace(/[[\]\\]/g, '\\$&');
            offset = right;
            return true;
        }
        const coversToken = start <= range.start && end >= range.end;
        if (token.type === 'backlash' || token.type === 'html_escape')
            return coversToken;
        if (token.type === 'strong' || token.type === 'em' || token.type === 'del') {
            const insideContent = start >= range.start + token.marker.length
                && end <= range.end - token.marker.length;
            return (coversToken || insideContent) && visit(token.children);
        }
        return false;
    });
    return visit(tokens) ? label + text.slice(offset, end) : null;
}

export function tryPasteUrl(clipboard: Clipboard, block: Content, text: string, pasteType: PasteType): boolean {
    if (pasteType !== PasteType.NORMAL)
        return false;
    const url = singleHttpUrl(text);
    if (!url)
        return false;
    const allowedBlocks = ['paragraph.content', 'atxheading.content', 'setextheading.content', 'table.cell.content'];
    if (!allowedBlocks.includes(block.blockName))
        return false;
    if (clipboard.selection.table.hasSelection)
        return false;
    const cursor = block.getCursor();
    if (!cursor || !cursor.isSelectionInSameBlock || cursor.isCollapsed)
        return false;
    const start = cursor.start.offset;
    const end = cursor.end.offset;
    const selected = block.text.slice(start, end);
    if (!selected.trim() || /[\r\n]/.test(selected))
        return false;
    const tokens = tokenizer(block.text, {
        hasBeginRules: /^(?:paragraph|atxheading)\.content$/.test(block.blockName),
        labels: clipboard.muya.editor.inlineRenderer.labels,
        options: clipboard.muya.options,
    });
    const label = linkLabel(tokens, block.text, start, end);
    if (label == null)
        return false;
    // Escaping delimiters keeps URL parentheses and backslashes out of Markdown syntax.
    const destination = url.replace(/[\\()<>]/g, '\\$&').replace(/\|/g, '%7C');
    const link = `[${label}](${destination})`;
    const { history } = clipboard.muya.editor;
    history.cutoff();
    history.primeRecordSelection();
    block.text = block.text.slice(0, start) + link + block.text.slice(end);
    block.setCursor(start + link.length, start + link.length, true);
    return true;
}
