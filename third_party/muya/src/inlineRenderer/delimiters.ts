import type { IDelimiterRun } from '../utils/delimiters';
import type { DelToken, ITokenizerFacOptions, MarkToken, StrongEmToken, Token } from './types';
import { codePointBefore, codePointCharAt, delimiterFlanking, delimiterType, isCjkLabelCloser, pairDelimiters } from '../utils/delimiters';

// Only plain text participates. Links and HTML already parsed their own
// children, and code, math, images and URLs are atomic in this scope.
function collectRuns(src: string, offset: number, tokens: Token[], options: ITokenizerFacOptions, edges: [string, string] | null) {
    const runs: IDelimiterRun[] = [];
    const { superSubScript, cjkEmphasis = true, highlightSyntax } = options;
    const markers = highlightSyntax ? /\*+|_+|~+|=+/g : /\*+|_+|~+/g;
    for (let i = 0; i < tokens.length; i++) {
        const token = tokens[i];
        if (token.type !== 'text')
            continue;

        // A backslash token leaves the escaped character at the start of the next text node.
        markers.lastIndex = tokens[i - 1]?.type === 'backlash' ? 1 : 0;
        for (let match = markers.exec(token.raw); match; match = markers.exec(token.raw)) {
            const char = match[0][0];
            const length = match[0].length;
            if (char === '=' && length !== 2)
                continue;
            if (char === '~' && (length > 2 || (length === 1 && superSubScript)))
                continue;

            const left = token.range.start - offset + match.index;
            const right = left + length;
            const before = codePointBefore(src, left) || edges?.[0] || '\n';
            const after = codePointCharAt(src, right) ?? edges?.[1] ?? '\n';
            const { canOpen, canClose } = delimiterFlanking(char, before, after, cjkEmphasis);
            runs.push({
                char,
                length,
                left,
                right,
                canOpen,
                canClose: canClose || (cjkEmphasis && isCjkLabelCloser(src, left, right)),
            });
        }
    }
    return runs;
}

function pushText(parent: Token[], src: string, offset: number, start: number, end: number) {
    if (end <= start)
        return;
    const raw = src.slice(start - offset, end - offset);
    parent.push({ type: 'text', parent, raw, content: raw, range: { start, end } });
}

export function applyDelimiters(src: string, offset: number, tokens: Token[], options: ITokenizerFacOptions, edges: [string, string] | null) {
    const spans = pairDelimiters(collectRuns(src, offset, tokens, options, edges), offset);
    if (!spans.size)
        return tokens;

    // Spend each run once, in its original context. Slicing and re-lexing
    // the inside of a pair would change flanking and the rule of three.
    const result: Token[] = [];
    const stack: (StrongEmToken | DelToken | MarkToken)[] = [];
    let parent = result;
    for (const token of tokens) {
        if (token.type !== 'text') {
            token.parent = parent;
            parent.push(token);
            continue;
        }

        let start = token.range.start;
        for (let at = start; at < token.range.end;) {
            const open = stack[stack.length - 1];
            if (open && at === open.range.end - open.marker.length) {
                pushText(parent, src, offset, start, at);
                stack.pop();
                parent = open.parent;
                at = open.range.end;
                start = at;
                continue;
            }

            const span = spans.get(at);
            if (!span) {
                at++;
                continue;
            }

            pushText(parent, src, offset, start, at);
            const { end, markerLength } = span;
            const marker = src.slice(at - offset, at - offset + markerLength);
            const wrapper: StrongEmToken | DelToken | MarkToken = {
                type: delimiterType(marker[0], markerLength),
                raw: src.slice(at - offset, end - offset),
                range: { start: at, end },
                marker,
                parent,
                children: [],
                backlash: '',
            };
            parent.push(wrapper);
            stack.push(wrapper);
            parent = wrapper.children;
            at += markerLength;
            start = at;
        }
        pushText(parent, src, offset, start, token.range.end);
    }
    return result;
}
