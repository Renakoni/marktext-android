import type { ICodeSpanReader } from './codeSpan';
import type { BracketScanner } from './brackets';
import type { Rules } from './types';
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

export function getAttributes(html: string) {
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, 'text/html');
    const target = doc.querySelector('body')?.firstElementChild;
    if (!target)
        return null;
    const attrs: Record<string, string | null> = {};
    if (target.tagName === 'IMG') {
        Object.assign(attrs, {
            title: '',
            src: '',
            alt: '',
        });
    }

    for (const attr of target.getAttributeNames()) {
        if (!WHITELIST_ATTRIBUTES.includes(attr))
            continue;
        const attribute = target.getAttribute(attr);
        if (/width|height/.test(attr) && attribute)
            attrs[attr] = validWidthAndHeight(attribute);
        else
            attrs[attr] = attribute;
    }

    return attrs;
}
