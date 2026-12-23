import type { BracketScanner } from './brackets';
import type { Rules } from './types';
import { codePointBefore, codePointCharAt, delimiterFlanking, isCjkLabelCloser } from '../utils/delimiters';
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

export function lowerPriority(src: string, offset: number, rules: Rules, codeSpans?: CodeSpanScanner, brackets?: BracketScanner) {
    const patterns = Object.values(rules);
    for (let i = 0; i < offset; i++) {
        // Skip escaped openers in pairs, keeping a backslash hard break
        // available to the newline rule.
        if (src[i] === '\\' && src[i + 1] !== '\n') {
            i++;
            continue;
        }

        if (src[i] === '`') {
            codeSpans ??= new CodeSpanScanner(src);
            const code = codeSpans.read(src, i)!;
            if (code.closed && code.length > offset - i)
                return false;
            i += code.length - 1;
            continue;
        }

        const bracket = brackets?.read(src, i);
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

export function validateEmphasize(src: string, offset: number, marker: string, pending: string, rules: Rules, codeSpans?: CodeSpanScanner, brackets?: BracketScanner) {
    const char = marker[0];
    // Never reopen in the middle of a rejected run (CommonMark example 387).
    if (pending.endsWith(char))
        return false;
    const before = codePointBefore(pending, pending.length) || '\n';
    const after = codePointCharAt(src, marker.length) ?? '\n';
    if (!delimiterFlanking(char, before, after).canOpen)
        return false;

    const closer = offset - marker.length;
    const left = codePointBefore(src, closer) || '\n';
    const right = codePointCharAt(src, offset) ?? '\n';
    if (!delimiterFlanking(char, left, right).canClose && !isCjkLabelCloser(src, closer, offset))
        return false;

    /**
     * 16.When there are two potential emphasis or strong emphasis spans with the same closing delimiter,
     * the shorter one (the one that opens later) takes precedence. Thus, for example, **foo **bar baz**
     * is parsed as **foo <strong>bar baz</strong> rather than <strong>foo **bar baz</strong>.
     */
    const mLen = marker.length;
    const emphasizeText = src.substring(mLen, offset - mLen);
    const SHORTER_REG = new RegExp(
        ` \\${marker.split('').join('\\')}[^\\${marker.charAt(0)}]`,
    );
    const CLOSE_REG = new RegExp(
        `[^\\${marker.charAt(0)}]\\${marker.split('').join('\\')}`,
    );
    if (SHORTER_REG.test(emphasizeText) && !CLOSE_REG.test(emphasizeText))
        return false;

    /**
     * 17.Inline code spans, links, images, and HTML tags group more tightly than emphasis.
     * So, when there is a choice between an interpretation that contains one of these elements
     * and one that does not, the former always wins. Thus, for example, *[foo*](bar) is parsed
     * as *<a href="bar">foo*</a> rather than as <em>[foo</em>](bar).
     */
    return lowerPriority(src, offset, rules, codeSpans, brackets);
}
