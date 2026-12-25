import type { ICodeSpanReader } from './codeSpan';
import type { BracketScanner } from './brackets';
import type { Rules } from './types';
import { decodeHTMLAttribute } from 'entities';
import { isPunctuationEscape } from '../utils/markdownEscape';
import { CodeSpanScanner } from './codeSpan';

// selected from https://developer.mozilla.org/en-US/docs/Web/HTML/Attributes
export const WHITELIST_ATTRIBUTES = [
    'align',
    'alt',
    'checked',
    'class',
    'color',
    'dir',
    'disabled',
    'for',
    'height',
    'hidden',
    'href',
    'id',
    'lang',
    'lazyload',
    'rel',
    'spellcheck',
    'src',
    'srcset',
    'start',
    'style',
    'target',
    'title',
    'type',
    'value',
    'width',
    // Used in img
    'data-align',
];

function validWidthAndHeight(value: string) {
    if (!/^\d+$/.test(value))
        return '';
    const num = Number.parseInt(value);

    return num >= 0 ? num.toString() : '';
}

export function lowerPriority(src: string, offset: number, rules: Rules, codeSpans?: ICodeSpanReader, brackets?: BracketScanner, start = 0) {
    const patterns = Object.values(rules);
    for (let i = 0; i < offset; i++) {
        // Skip escaped openers in pairs, keeping a backslash hard break
        // available to the newline rule.
        if (isPunctuationEscape(src, i)) {
            i++;
            continue;
        }

        if (src[i] === '`') {
            codeSpans ??= new CodeSpanScanner(src);
            const code = codeSpans.read(i)!;
            if (code.closed && code.end > offset)
                return false;
            i = code.end - 1;
            continue;
        }

        const bracket = brackets?.read(start + i, start + src.length);
        if (bracket) {
            if (bracket.raw.length > offset - i)
                return false;
            i += bracket.raw.length - 1;
            continue;
        }

        const text = src.substring(i);
        for (const regexp of patterns) {
            const to = regexp.exec(text);
            if (to && to[0].length > offset - i)
                return false;
            if (to) {
                i += to[0].length - 1;
                break;
            }
        }
    }

    return true;
}

export function getAttributes(html: string): Record<string, string> {
    const name = /^<([A-Z][A-Z\d-]*)/i.exec(html)!;
    const attrs: Record<string, string> = name[1].toLowerCase() === 'img' ? { title: '', src: '', alt: '' } : {};
    // Parse the already validated opener without a DOM tree builder dropping table/head tags.
    const attributes = /[ \t\r\n]+([A-Z_:][\w.:-]*)(?:[ \t\r\n]*=[ \t\r\n]*(?:"([^"]*)"|'([^']*)'|([^ \t\r\n"'=<>`]+)))?/gi;
    const seen = new Set<string>();
    attributes.lastIndex = name[0].length;
    for (const match of html.matchAll(attributes)) {
        const attribute = match[1].toLowerCase();
        if (!WHITELIST_ATTRIBUTES.includes(attribute) || seen.has(attribute))
            continue;
        seen.add(attribute);
        const value = decodeHTMLAttribute(match[2] ?? match[3] ?? match[4] ?? '');
        attrs[attribute] = attribute === 'width' || attribute === 'height' ? validWidthAndHeight(value) : value;
    }
    return attrs;
}
