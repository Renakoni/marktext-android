import type { IHighlight } from '../inlineRenderer/types';
import { CLASS_NAMES } from '../config';

// Match how innerHTML serializes text nodes. Quotes stay literal in text.
// Only the highlight wrappers below contribute markup.
function escapeText(text: string) {
    return text.replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/\u00A0/g, '&nbsp;');
}

export function getHighlightHtml(text: string, highlights: IHighlight[]) {
    let code = '';
    let pos = 0;
    for (const { start, end, active } of highlights) {
        code += escapeText(text.substring(pos, start));
        const className = active ? CLASS_NAMES.MU_HIGHLIGHT : CLASS_NAMES.MU_SELECTION;
        code += `<span class="${className}">${escapeText(text.substring(start, end))}</span>`;
        pos = end;
    }

    return code + escapeText(text.substring(pos));
}
