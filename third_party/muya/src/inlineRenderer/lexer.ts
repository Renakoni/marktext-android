import type { ICodeSpanReader } from './codeSpan';
import type { BeginRules, InlineRules } from './rules';
import type {
    HTMLTagToken,
    ImageToken,
    ITokenizerFacOptions,
    ITokenizerOptions,
    LinkToken,
    ReferenceImageToken,
    ReferenceLinkToken,
    Token,
} from './types';
import { isLengthEven } from '../utils';
import { validEmoji } from '../utils/emoji';
import { decodeCharacterReference } from '../utils/markdownEscape';
import { BracketScanner } from './brackets';
import { codeSpanContent, CodeSpanScanner } from './codeSpan';
import { applyDelimiters } from './delimiters';
import { HtmlTagScanner } from './rawHtml';
import { beginRules, inlineRules, isDisplayMarker, matchInlineDiff, matchInlineMath, validateRules } from './rules';
import { applySearchHighlights } from './searchHighlights';
import { tokenEvents } from './tokenTraversal';
import { getAttributes, lowerPriority } from './utils';

interface IInlineContent {
    token: LinkToken | ReferenceLinkToken | ImageToken | ReferenceImageToken | HTMLTagToken;
    source: string;
    position: number;
    tokens: Token[];
}

interface ILexContext {
    source: string;
    codeSpans?: CodeSpanScanner;
    brackets?: BracketScanner;
    htmlTags?: HtmlTagScanner;
    contents: IInlineContent[];
}

// Mutable cursor + accumulator threaded through every inline-rule handler.
// `src`/`pos` advance as input is consumed; `pending`/`pendingStartPos`
// accumulate plain text between matched tokens; `tokens` collects the output.
interface ILexState {
    context: ILexContext;
    codeSpans?: ICodeSpanReader;
    start: number;
    src: string;
    pos: number;
    pending: string;
    pendingStartPos: number;
    tokens: Token[];
    inlineRules: InlineRules;
    top: boolean;
    options: ITokenizerFacOptions;
}

function pushPending(state: ILexState) {
    if (state.pending) {
        state.tokens.push({
            type: 'text',
            parent: state.tokens,
            raw: state.pending,
            content: state.pending,
            range: {
                start: state.pendingStartPos,
                end: state.pos,
            },
        });
    }

    state.pendingStartPos = state.pos;
    state.pending = '';
}

function consumeBeginRules(state: ILexState, beginRules: BeginRules) {
    const beginRuleKeys = [
        'header',
        'hr',
        'code_fence',
        'multiple_math',
    ] as const;

    for (const ruleName of beginRuleKeys) {
        if (ruleName === 'multiple_math' && state.options.texMathDollars === false)
            continue;

        const to = beginRules[ruleName].exec(state.src);

        if (to) {
            const token = {
                type: ruleName,
                raw: to[0],
                parent: state.tokens,
                marker: to[1],
                content: to[2] || '',
                backlash: to[3] || '',
                range: {
                    start: state.pos,
                    end: state.pos + to[0].length,
                },
            };
            state.tokens.push(token);
            state.src = state.src.substring(to[0].length);
            state.pos = state.pos + to[0].length;
            return;
        }
    }
    const def = beginRules.reference_definition.exec(state.src);
    if (def && isLengthEven(def[3])) {
        const token = {
            type: 'reference_definition' as const,
            parent: state.tokens,
            leftBracket: def[1],
            label: def[2],
            backlash: def[3] || '',
            rightBracket: def[4],
            leftHrefMarker: def[5] || '',
            href: def[6],
            rightHrefMarker: def[7] || '',
            leftTitleSpace: def[8] || '',
            titleMarker: def[9] || '',
            title: def[10] || '',
            rightTitleSpace: def[11] || '',
            raw: def[0],
            range: {
                start: state.pos,
                end: state.pos + def[0].length,
            },
        };
        state.tokens.push(token);
        state.src = state.src.substring(def[0].length);
        state.pos = state.pos + def[0].length;
    }
}

function tryBacklash(state: ILexState): boolean {
    const backTo = state.inlineRules.backlash.exec(state.src);
    if (!backTo)
        return false;

    pushPending(state);
    state.tokens.push({
        type: 'backlash',
        raw: backTo[1],
        marker: backTo[1],
        parent: state.tokens,
        content: '',
        range: {
            start: state.pos,
            end: state.pos + backTo[1].length,
        },
    });
    state.pending = backTo[2];
    state.pendingStartPos = state.pos + backTo[1].length;
    state.src = state.src.substring(backTo[0].length);
    state.pos = state.pos + backTo[0].length;

    return true;
}

function tryCodeSpan(state: ILexState): boolean {
    if (state.src[0] !== '`')
        return false;
    const index = state.pos - state.start;
    const { end, markerLength, closed } = state.codeSpans!.read(index)!;
    const length = end - index;
    const raw = state.src.slice(0, length);
    if (!closed) {
        // An unmatched run is literal. Never retry with a shorter opener.
        if (!state.pending)
            state.pendingStartPos = state.pos;
        state.pending += raw;
    }
    else {
        pushPending(state);
        const { content, leading, trailing } = codeSpanContent(raw.slice(markerLength, -markerLength));
        state.tokens.push({
            type: 'inline_code',
            raw,
            marker: raw.slice(0, markerLength),
            content,
            contentRange: { start: state.pos + markerLength + leading, end: state.pos + length - markerLength - trailing },
            backlash: '',
            parent: state.tokens,
            range: { start: state.pos, end: state.pos + length },
        });
    }
    state.pos += length;
    state.src = state.src.substring(length);
    return true;
}

// emoji | inline math | GitLab inline diff
function tryChunks(state: ILexState): boolean {
    const chunks = ['emoji', 'inline_math', 'inline_diff'] as const;

    for (const rule of chunks) {
        const to = rule === 'inline_math'
            ? matchInlineMath(state.src, state.options)
            : rule === 'inline_diff'
                ? state.options.inlineDiff && matchInlineDiff(state.src)
                : state.inlineRules[rule].exec(state.src);
        if (to && isLengthEven(to[3])) {
            if (rule === 'emoji') {
                // An emoji opener must sit at a word boundary: a ":" glued to a
                // preceding letter/digit (e.g. the colons in "12:00-14:00") is
                // not the start of a shortcode (#1677).
                const prevChar = state.context.source[state.pos - 1];
                if (
                    (prevChar && /\w/.test(prevChar))
                    || !lowerPriority(state.src, to[0].length, validateRules, state.context.codeSpans?.view(state.pos, state.pos + state.src.length), state.context.brackets, state.pos)
                ) {
                    return false;
                }
            }
            pushPending(state);
            const range = {
                start: state.pos,
                end: state.pos + to[0].length,
            };
            const marker = to[1];
            state.tokens.push({
                type: rule,
                raw: to[0],
                range,
                marker,
                parent: state.tokens,
                content: to[2],
                backlash: to[3] ?? '',
            });
            state.src = state.src.substring(to[0].length);
            state.pos = state.pos + to[0].length;

            return true;
        }
    }

    return false;
}

function trySuperSubScript(state: ILexState): boolean {
    if (!state.options.superSubScript || (state.src[0] === '~' && state.pending.endsWith('~')))
        return false;

    const superSubTo
        = state.inlineRules.superscript.exec(state.src) || state.inlineRules.subscript.exec(state.src);
    if (!superSubTo)
        return false;

    pushPending(state);
    state.tokens.push({
        type: 'super_sub_script',
        raw: superSubTo[0],
        marker: superSubTo[1],
        range: {
            start: state.pos,
            end: state.pos + superSubTo[0].length,
        },
        parent: state.tokens,
        content: superSubTo[2],
    });
    state.src = state.src.substring(superSubTo[0].length);
    state.pos = state.pos + superSubTo[0].length;

    return true;
}

function tryFootnote(state: ILexState): boolean {
    if (!state.options.footnote)
        return false;

    const footnoteTo = state.inlineRules.footnote_identifier.exec(state.src);
    if (!footnoteTo || (state.pos === 0 && state.src[footnoteTo[0].length] === ':'))
        return false;

    pushPending(state);
    state.tokens.push({
        type: 'footnote_identifier',
        raw: footnoteTo[0],
        marker: footnoteTo[1],
        range: {
            start: state.pos,
            end: state.pos + footnoteTo[0].length,
        },
        parent: state.tokens,
        content: footnoteTo[2],
    });
    state.src = state.src.substring(footnoteTo[0].length);
    state.pos = state.pos + footnoteTo[0].length;

    return true;
}

function tryBracket(state: ILexState): boolean {
    if (state.src[0] !== '[' && state.src[0] !== '!')
        return false;
    const match = state.context.brackets?.read(state.pos, state.pos + state.src.length);
    if (!match)
        return false;

    pushPending(state);
    const { raw, description } = match;
    const common = {
        raw,
        parent: state.tokens,
        range: { start: state.pos, end: state.pos + raw.length },
        // Raw label and tail retain their own backslashes.
        backlash: { first: '', second: '' },
    };
    let token: LinkToken | ReferenceLinkToken | ImageToken | ReferenceImageToken;
    if (match.type === 'image') {
        const { src, title } = match.tail;
        token = {
            ...common,
            type: 'image',
            marker: '![',
            srcAndTitle: match.srcAndTitle,
            src,
            title,
            alt: description,
            attrs: { src, title, alt: '' },
        };
    }
    else if (match.type === 'reference_image') {
        token = {
            ...common,
            type: 'reference_image',
            alt: description,
            attrs: { alt: '' },
            isFullLink: match.isFullLink,
            label: match.label,
        };
    }
    else if (match.type === 'link') {
        token = {
            ...common,
            type: 'link',
            marker: '[',
            anchor: description,
            hrefAndTitle: match.srcAndTitle,
            href: match.tail.src,
            title: match.tail.title,
            children: [],
        };
    }
    else {
        token = {
            ...common,
            type: 'reference_link',
            anchor: description,
            isFullLink: match.isFullLink,
            label: match.label,
            children: [],
        };
    }
    state.tokens.push(token);
    const position = state.pos + (raw.startsWith('!') ? 2 : 1);
    state.context.contents.push({ token, source: description, position, tokens: [] });
    state.src = state.src.substring(raw.length);
    state.pos += raw.length;
    return true;
}

function tryHtmlEscape(state: ILexState): boolean {
    const htmlEscapeTo = state.inlineRules.html_escape.exec(state.src);
    if (!htmlEscapeTo)
        return false;

    const escapeCharacter = decodeCharacterReference(htmlEscapeTo[0]);
    if (escapeCharacter === htmlEscapeTo[0])
        return false;
    const len = htmlEscapeTo[0].length;
    pushPending(state);
    state.tokens.push({
        type: 'html_escape',
        raw: htmlEscapeTo[0],
        escapeCharacter,
        parent: state.tokens,
        range: {
            start: state.pos,
            end: state.pos + len,
        },
    });
    state.src = state.src.substring(len);
    state.pos = state.pos + len;

    return true;
}

// GFM §6.9 (https://github.github.com/gfm/#autolinks-extension-): trim a
// www/url autolink's extent to drop characters that are not part of the link.
// The match is greedy (`\S+`), so these are applied after the regex, mirroring
// cmark-gfm's `autolink_delim`:
//   - a `<` ends the autolink;
//   - trailing punctuation `?!.,:*_~` is excluded (interior is kept);
//   - a trailing `)` is excluded when the link has more `)` than `(`, so an
//     autolink can sit inside parentheses;
//   - a trailing `;` closing an `&entity;`-looking reference is excluded.
// The last three rules interleave and are applied repeatedly (e.g. `).`).
function trimAutoLinkExtent(raw: string): string {
    let end = raw.length;

    const lt = raw.indexOf('<');
    if (lt !== -1)
        end = lt;

    let changed = true;
    while (changed && end > 0) {
        changed = false;
        const c = raw[end - 1];

        if ('?!.,:*_~'.includes(c)) {
            end -= 1;
            changed = true;
        }
        else if (c === ')') {
            let opening = 0;
            let closing = 0;
            for (let i = 0; i < end; i++) {
                if (raw[i] === '(')
                    opening += 1;
                else if (raw[i] === ')')
                    closing += 1;
            }
            if (closing > opening) {
                end -= 1;
                changed = true;
            }
        }
        else if (c === ';') {
            let entityStart = end - 2;
            while (entityStart >= 0 && /[a-z0-9]/i.test(raw[entityStart]))
                entityStart -= 1;
            if (entityStart >= 0 && entityStart < end - 2 && raw[entityStart] === '&') {
                end = entityStart;
                changed = true;
            }
        }
    }

    return raw.slice(0, end);
}

function tryAutoLinkExtension(state: ILexState): boolean {
    // Trying the email pattern at every character would rescan the rest of
    // a long word each time, even though only its start can form a link.
    const prev = state.context.source[state.pos - 1];
    if (!state.top || (state.pos !== 0 && !/[* _~(]/.test(prev)))
        return false;
    // Avoid rescanning every suffix of a delimiter run as an email address.
    if (/[*_~]/.test(prev) && /[*_~]/.test(state.src[0]))
        return false;

    const autoLinkExtTo = state.inlineRules.auto_link_extension.exec(state.src);
    if (!autoLinkExtTo)
        return false;

    let raw = autoLinkExtTo[0];
    let www = autoLinkExtTo[1];
    let url = autoLinkExtTo[2];
    const email = autoLinkExtTo[3];

    // GFM §6.9: trim characters that are not part of a www/url autolink so the
    // leftover renders as plain text instead (#2096). Email autolinks are
    // unaffected (their extent is fixed by the domain regex).
    if (!email) {
        const trimmed = trimAutoLinkExtent(raw);
        if (trimmed.length !== raw.length) {
            raw = trimmed;
            if (www)
                www = trimmed;
            if (url)
                url = trimmed;
        }
    }

    pushPending(state);
    state.tokens.push({
        type: 'auto_link_extension',
        raw,
        www,
        url,
        email,
        linkType: www ? 'www' : url ? 'url' : 'email',
        parent: state.tokens,
        range: {
            start: state.pos,
            end: state.pos + raw.length,
        },
    });
    state.src = state.src.substring(raw.length);
    state.pos = state.pos + raw.length;

    return true;
}

function tryAutoLink(state: ILexState): boolean {
    const autoLTo = state.inlineRules.auto_link.exec(state.src);
    if (!autoLTo)
        return false;

    pushPending(state);
    state.tokens.push({
        type: 'auto_link',
        raw: autoLTo[0],
        href: autoLTo[1],
        email: autoLTo[2],
        isLink: !!autoLTo[1], // It is a link or email.
        marker: '<',
        parent: state.tokens,
        range: {
            start: state.pos,
            end: state.pos + autoLTo[0].length,
        },
    });
    state.src = state.src.substring(autoLTo[0].length);
    state.pos = state.pos + autoLTo[0].length;

    return true;
}

function tryHtmlTag(state: ILexState): boolean {
    if (state.src[0] !== '<')
        return false;
    const html = state.context.htmlTags!.read(state.pos, state.pos + state.src.length);
    if (!html)
        return false;

    pushPending(state);
    const token: HTMLTagToken = {
        type: 'html_tag',
        ...html,
        parent: state.tokens,
        attrs: html.kind === 'tag' ? getAttributes(html.openTag) : {},
        children: [],
        range: { start: state.pos, end: state.pos + html.raw.length },
    };
    state.tokens.push(token);
    if (html.content)
        state.context.contents.push({ token, source: html.content, position: state.pos + html.openTag.length, tokens: [] });
    state.src = state.src.substring(html.raw.length);
    state.pos += html.raw.length;
    return true;
}

function trySoftLineBreak(state: ILexState): boolean {
    const softTo = state.inlineRules.soft_line_break.exec(state.src);
    if (!softTo)
        return false;

    const len = softTo[0].length;
    pushPending(state);
    state.tokens.push({
        type: 'soft_line_break',
        raw: softTo[0],
        lineBreak: softTo[1],
        isAtEnd: softTo.input.length === softTo[0].length,
        parent: state.tokens,
        range: {
            start: state.pos,
            end: state.pos + len,
        },
    });
    state.src = state.src.substring(len);
    state.pos += len;

    return true;
}

function tryHardLineBreak(state: ILexState): boolean {
    const hardTo = state.inlineRules.hard_line_break.exec(state.src);
    if (!hardTo)
        return false;

    const len = hardTo[0].length;
    pushPending(state);
    state.tokens.push({
        type: 'hard_line_break',
        raw: hardTo[0],
        marker: hardTo[1],
        lineBreak: hardTo[2],
        leadingSpaces: hardTo[3],
        isAtEnd: hardTo.input.length === hardTo[0].length,
        parent: state.tokens,
        range: {
            start: state.pos,
            end: state.pos + len,
        },
    });
    state.src = state.src.substring(len);
    state.pos += len;

    return true;
}

function tryTailHeader(state: ILexState): boolean {
    if (!state.top || state.tokens[0]?.type !== 'header')
        return false;

    // For an empty ATX body, the opening token already consumed the separator.
    const afterOpening = state.tokens.length === 1 && !state.pending;
    const tailTo = state.inlineRules.tail_header.exec(state.src)
        ?? (afterOpening ? /^(#+)(\s*)$/.exec(state.src) : null);
    if (!tailTo)
        return false;

    pushPending(state);
    state.tokens.push({
        type: 'tail_header',
        raw: tailTo[1],
        marker: tailTo[1],
        parent: state.tokens,
        range: {
            start: state.pos,
            end: state.pos + tailTo[1].length,
        },
    });
    state.src = state.src.substring(tailTo[1].length);
    state.pos += tailTo[1].length;

    return true;
}

// The fixed, priority-ordered inline-rule handler list the tokenizer loop
// iterates. This array order IS the rule-precedence contract.
const INLINE_HANDLERS: ReadonlyArray<(state: ILexState) => boolean> = [
    tryCodeSpan,
    tryChunks,
    tryBacklash,
    trySuperSubScript,
    tryFootnote,
    tryBracket,
    tryHtmlEscape,
    tryAutoLinkExtension,
    tryAutoLink,
    tryHtmlTag,
    trySoftLineBreak,
    tryHardLineBreak,
    tryTailHeader,
];

function tokenizerFac(context: ILexContext, src: string, beginRules: BeginRules | null, inlineRules: InlineRules, pos: number, edges: [string, string] | null, options: ITokenizerFacOptions) {
    const state: ILexState = {
        context,
        start: pos,
        codeSpans: context.codeSpans?.view(pos, pos + src.length),
        src,
        pos,
        pending: '',
        pendingStartPos: pos,
        tokens: [],
        inlineRules,
        top: !edges,
        options,
    };

    if (beginRules && state.pos === 0)
        consumeBeginRules(state, beginRules);

    while (state.src.length) {
        let consumed = false;
        for (const handler of INLINE_HANDLERS) {
            if (handler(state)) {
                consumed = true;
                break;
            }
        }
        if (consumed)
            continue;

        if (!state.pending)
            state.pendingStartPos = state.pos;
        state.pending += state.src[0];
        state.src = state.src.substring(1);
        state.pos++;
    }

    pushPending(state);

    return applyDelimiters(src, pos, state.tokens, options, edges);
}

// Only standalone formulas get a centered preview. Decide once for the
// entire paragraph, even when it contains many separate formulas.
function isBlankOrDisplayMath(token: Token) {
    switch (token.type) {
        case 'inline_math':
            return isDisplayMarker(token.marker);
        case 'text':
            return token.content.trim() === '';
        case 'soft_line_break':
        case 'hard_line_break':
            return true;
        default:
            return false;
    }
}

export function tokenizer(src: string, {
    highlights = [],
    hasBeginRules = true,
    labels = new Map(),
    options = {
        superSubScript: true,
        footnote: false,
        texMathDollars: true,
    },
}: ITokenizerOptions = {} as ITokenizerOptions) {
    const codeSpans = src.includes('`') ? new CodeSpanScanner(src) : undefined;
    const brackets = src.includes('[') || src.includes('<') ? new BracketScanner(src, labels, codeSpans, options) : undefined;
    const context: ILexContext = {
        source: src,
        codeSpans,
        brackets,
        htmlTags: src.includes('<') ? new HtmlTagScanner(src, index => brackets!.protectedEnd(index)) : undefined,
        contents: [],
    };
    const tokens = tokenizerFac(context, src, hasBeginRules ? beginRules : null, inlineRules, 0, null, options);
    // Descendants append to this queue. Resolve nested alt text from the inside out.
    for (const item of context.contents) {
        const { token, source, position } = item;
        const edges: [string, string] = token.type === 'html_tag' ? ['>', '<'] : ['[', ']'];
        item.tokens = tokenizerFac(context, source, null, inlineRules, position, edges, options);
        if (token.type !== 'image' && token.type !== 'reference_image')
            token.children = item.tokens;
    }
    for (let i = context.contents.length - 1; i >= 0; i--) {
        const { token, tokens } = context.contents[i];
        if (token.type === 'image' || token.type === 'reference_image')
            token.attrs.alt = tokensToPlainText(tokens, '\n');
    }

    if (tokens.every(isBlankOrDisplayMath)) {
        for (const token of tokens) {
            if (token.type === 'inline_math')
                token.displayMode = true;
        }
    }

    applySearchHighlights(tokens, highlights);

    return tokens;
}

function wrapperParts(token: Token): [string, string] | null {
    switch (token.type) {
        case 'strong':
        case 'em':
        case 'del':
        case 'mark':
            return [token.marker, token.backlash + token.marker];
        case 'link':
            return ['[', token.raw.slice(token.anchor.length + 1)];
        case 'html_tag':
            return token.closeTag !== undefined && token.children !== undefined ? [token.openTag, token.closeTag] : null;
        default:
            return null;
    }
}

// Rebuild wrappers for child edits (#2063); raw preserves marker edits from Backspace.
export function generator(tokens: Token[], rebuildWrappers = false): string {
    if (!rebuildWrappers)
        return tokens.map(token => token.raw).join('');
    const parts: string[] = [];
    for (const { token, exiting } of tokenEvents(tokens, token => wrapperParts(token) !== null)) {
        const wrapper = wrapperParts(token);
        if (wrapper)
            parts.push(wrapper[exiting ? 1 : 0]);
        else if (!exiting)
            parts.push(token.raw);
    }
    return parts.join('');
}

function tokenText(token: Token, lineBreak: string): string {
    switch (token.type) {
        case 'text':
        case 'inline_code':
        case 'inline_math':
        case 'inline_diff':
        case 'super_sub_script':
        case 'footnote_identifier':
            return token.content;
        case 'emoji':
            return validEmoji(token.content)?.emoji ?? token.raw;
        case 'image':
        case 'reference_image':
            return token.attrs.alt;
        case 'html_tag':
            return !token.children && token.content ? token.content : '';
        case 'backlash':
            return token.raw.replace(/^\\/, '');
        case 'html_escape':
            return token.escapeCharacter;
        case 'auto_link':
            return token.raw.replace(/^<|>$/g, '');
        case 'auto_link_extension':
            return token.raw;
        case 'soft_line_break':
        case 'hard_line_break':
            return lineBreak;
        default:
            return '';
    }
}

export interface IInlineTextRun {
    text: string;
    styles: string[];
}

// Use the same plain text for slugs, accessible labels and styled heading
// runs. No HTML, link destinations or attributes are passed to the outline.
export function tokensToPlainText(tokens: Token[], lineBreak = ' ', runs?: IInlineTextRun[]): string {
    let result = '';
    const active = new Map<string, number>();

    for (const { token, exiting } of tokenEvents(tokens)) {
        if (runs && (token.type === 'strong' || token.type === 'em' || token.type === 'del' || token.type === 'mark')) {
            const depth = (active.get(token.type) ?? 0) + (exiting ? -1 : 1);
            if (depth)
                active.set(token.type, depth);
            else
                active.delete(token.type);
        }
        if (exiting)
            continue;
        const text = tokenText(token, lineBreak);
        if (!text)
            continue;

        result += text;
        if (runs) {
            const styles = [...active.keys()];
            if (token.type === 'inline_code')
                styles.push('code');
            if (token.type === 'inline_diff')
                styles.push(token.marker[1] === '+' ? 'addition' : 'deletion');
            if (token.type === 'super_sub_script')
                styles.push(token.marker === '^' ? 'sup' : 'sub');
            runs.push({ text, styles });
        }
    }

    return result;
}
