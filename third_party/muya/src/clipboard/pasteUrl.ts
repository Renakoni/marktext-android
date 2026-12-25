import type Content from '../block/base/content';
import type { Token } from '../inlineRenderer/types';
import type Clipboard from './index';
import { tokenizer } from '../inlineRenderer/lexer';
import { tokenEvents } from '../inlineRenderer/tokenTraversal';
import { escapeLinkAttribute } from '../utils/markdownEscape';
import { isHttpUrl } from '../utils/paste';
import { PasteType } from './types';

// Escape literal text without quoting complete formatting or existing escapes.
function linkLabel(tokens: Token[], text: string, start: number, end: number): string | null {
    let label = '';
    let offset = start;
    for (const { token, exiting } of tokenEvents(tokens)) {
        const { range } = token;
        if (exiting || range.end <= start || range.start >= end)
            continue;
        if (token.type === 'text') {
            const left = Math.max(start, range.start);
            const right = Math.min(end, range.end);
            label += text.slice(offset, left) + text.slice(left, right).replace(/[[\]\\]/g, '\\$&');
            offset = right;
            continue;
        }
        const coversToken = start <= range.start && end >= range.end;
        if (coversToken && (token.type === 'backlash' || token.type === 'html_escape'))
            continue;
        if (token.type === 'strong' || token.type === 'em' || token.type === 'del' || token.type === 'mark') {
            const insideContent = start >= range.start + token.marker.length
                && end <= range.end - token.marker.length;
            if (coversToken || insideContent)
                continue;
        }
        return null;
    }
    return label + text.slice(offset, end);
}

export function tryPasteUrl(clipboard: Clipboard, block: Content, text: string, pasteType: PasteType): boolean {
    if (pasteType !== PasteType.NORMAL)
        return false;
    const url = text.trim();
    if (!isHttpUrl(url))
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
    const destination = escapeLinkAttribute(url).replace(/[()]/g, '\\$&').replace(/\|/g, '%7C');
    const link = `[${label}](${destination})`;
    const { history } = clipboard.muya.editor;
    history.cutoff();
    history.primeRecordSelection();
    block.text = block.text.slice(0, start) + link + block.text.slice(end);
    block.setCursor(start + link.length, start + link.length, true);
    return true;
}
