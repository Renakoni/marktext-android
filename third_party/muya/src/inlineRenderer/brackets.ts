import type { CodeSpanScanner } from './codeSpan';
import type { ILinkTail } from './linkDestination';
import type { ITokenizerFacOptions, Labels } from './types';
import { isPunctuationEscape } from '../utils/markdownEscape';
import { parseSrcAndTitle, referenceLabelKey } from './linkDestination';
import { inlineRules, linkValidateRules, matchInlineDiff, matchInlineMath } from './rules';

type BracketMatch = { raw: string; description: string } & (
    | ({ type: 'image' } | { type: 'link' }) & { srcAndTitle: string; tail: ILinkTail }
    | ({ type: 'reference_image' } | { type: 'reference_link' }) & { label: string; isFullLink: boolean }
);

interface IOpener {
    index: number;
    start: number;
    image: boolean;
    active: boolean;
}

function readTail(source: string, opener: IOpener, end: number, labels: Labels): BracketMatch | null {
    if (source[end + 1] === '(') {
        const rest = source.slice(end + 2);
        const tail = parseSrcAndTitle(rest);
        if (tail) {
            return {
                type: opener.image ? 'image' : 'link',
                raw: source.slice(opener.index, end + 3 + tail.length),
                description: source.slice(opener.start, end),
                srcAndTitle: rest.slice(0, tail.length),
                tail,
            };
        }
    }

    if (!labels.size)
        return null;
    const reference = /^\[((?:\\.|[^\[\]\\])*)\]/.exec(source.slice(end + 1));
    const description = source.slice(opener.start, end);
    const label = reference?.[1] || description;
    if (!labels.has(referenceLabelKey(label)))
        return null;

    return {
        type: opener.image ? 'reference_image' : 'reference_link',
        raw: source.slice(opener.index, end + 1 + (reference?.[0].length ?? 0)),
        description,
        label,
        isFullLink: !!reference?.[1],
    };
}

// Ignore brackets in literal spans and in the extensions enabled in this editor.
function protectedLength(source: string, index: number, codeSpans: CodeSpanScanner | undefined, options: ITokenizerFacOptions) {
    if (options.inlineDiff && (source[index] === '{' || source[index] === '[')) {
        const diff = matchInlineDiff(source.slice(index));
        if (diff)
            return diff[0].length;
    }
    if (source[index] === '\\') {
        const math = matchInlineMath(source.slice(index), options);
        return math?.[0].length ?? (isPunctuationEscape(source, index) ? 2 : 0);
    }
    switch (source[index]) {
        case '`':
            return codeSpans!.read(index)!.end - index;
        case '<': {
            const suffix = source.slice(index);
            const token = linkValidateRules.auto_link.exec(suffix) ?? linkValidateRules.html_tag.exec(suffix);
            return token?.[0].length ?? 0;
        }
        case '$':
            return matchInlineMath(source.slice(index), options)?.[0].length ?? 0;
        case '[':
            if (options.footnote && index > 0)
                return inlineRules.footnote_identifier.exec(source.slice(index))?.[0].length ?? 0;
            break;
        case '^':
        case '~':
            if (options.superSubScript) {
                const rule = source[index] === '^' ? inlineRules.superscript : inlineRules.subscript;
                return rule.exec(source.slice(index))?.[0].length ?? 0;
            }
    }
    return 0;
}

// Resolve closers in source order: a successful link deactivates earlier link openers,
// while image openers remain eligible (CommonMark §6.3 and §6.4).
export class BracketScanner {
    private _matches = new Map<number, BracketMatch>();

    constructor(private _source: string, labels: Labels, private _codeSpans: CodeSpanScanner | undefined, private _options: ITokenizerFacOptions) {
        const source = this._source;
        if (!source.includes('['))
            return;

        const openers: IOpener[] = [];
        for (let i = 0; i < source.length; i++) {
            const length = protectedLength(source, i, this._codeSpans, this._options);
            if (length) {
                i += length - 1;
                continue;
            }
            const char = source[i];
            if (char === '[' || (char === '!' && source[i + 1] === '[')) {
                const image = char === '!';
                openers.push({ index: i, start: i + (image ? 2 : 1), image, active: true });
                if (image)
                    i++;
            }
            else if (char === ']') {
                const opener = openers.pop();
                if (!opener?.active)
                    continue;
                const match = readTail(source, opener, i, labels);
                if (match) {
                    this._matches.set(opener.index, match);
                    i = opener.index + match.raw.length - 1;
                    if (!opener.image)
                        this._deactivateLinks(openers);
                }
            }
        }
    }

    read(index: number, end: number) {
        const match = this._matches.get(index);
        return match && index + match.raw.length <= end ? match : undefined;
    }

    // HTML pairing must skip an entire link (including its title), a code
    // span or an escaped punctuation mark, but scan HTML tokens themselves.
    protectedEnd(index: number) {
        const bracket = this._matches.get(index);
        if (bracket)
            return index + bracket.raw.length;
        if (this._source[index] === '<')
            return index + (linkValidateRules.auto_link.exec(this._source.slice(index))?.[0].length ?? 0);
        return index + protectedLength(this._source, index, this._codeSpans, this._options);
    }

    private _deactivateLinks(openers: IOpener[]): void {
        for (let i = openers.length - 1; i >= 0; i--) {
            const opener = openers[i];
            if (!opener.active)
                break;
            if (!opener.image)
                opener.active = false;
        }
    }
}
