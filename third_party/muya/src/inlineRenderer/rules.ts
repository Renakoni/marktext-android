import type { IMathOptions } from './types';
import { ATX_HEADING_PREFIX } from '../state/headings';
import { ASCII_PUNCTUATION, CHARACTER_REFERENCE } from '../utils/markdownEscape';
import { rawHtmlToken } from './rawHtml';

// The whole paragraph must be one opening line. Backticks in the info
// string are allowed only with a tilde fence (CommonMark §4.5).
export function matchOpeningFence(line: string) {
    const match = /^( {0,3}(?:`{3,}|~{3,}))(.*)/.exec(line);
    if (!match || match[0].length !== line.length)
        return null;
    return match[1].endsWith('`') && match[2].includes('`') ? null : match;
}

export const beginRules = {
    hr: /^(\*{3,}|-{3,}|_{3,})$/,
    code_fence: { exec: matchOpeningFence },
    header: ATX_HEADING_PREFIX,
    reference_definition:
    // eslint-disable-next-line regexp/no-super-linear-backtracking, regexp/no-misleading-capturing-group
    /^( {0,3}\[)([^\]]+?)(\\*)(\]:[ \t]*)(<?)([^\s>]+)(>?)(?:([ \t]+)(["'])((?:\\.|(?!\9)[^\n\\])*)\9)?([ \t]*)$/,

    // extra syntax (not belongs to GFM)
    multiple_math: /^(\$\$)$/,
};

export const endRules = {
    tail_header: /^([ \t]+#+)([ \t]*)$/,
};

export type BeginRules = typeof beginRules;

export const commonMarkRules = {
    html_tag: rawHtmlToken,
    html_escape: new RegExp(`^${CHARACTER_REFERENCE.source}`, 'i'),
    soft_line_break: /^(\n)(?!\n)/,
    hard_line_break: /^( {2,}|\\)(\n)(?!\n)( *)/,

    backlash: new RegExp(`^(\\\\)(${ASCII_PUNCTUATION.source})`),
};

export type CommonMarkRules = typeof commonMarkRules;

export const gfmRules = {
    emoji: /^(:)([a-z_\d+-]+)\1/,
    auto_link:
    /^<(?:([a-z][a-z\d+.\-]{1,31}:[^ <>]*)|([\w.!#$%&'*+/=?^`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*))>/i,
    // (extended www autolink|extended url autolink|extended email autolink) the email regexp is the same as auto_link.
    auto_link_extension:
    /^(?:(www\.[a-z_-]+\.[a-z]{2,}(?::\d{1,5})?(?:\/\S+)?)|(https?:\/\/(?:[a-z0-9\-._~]+\.[a-z]{2,}|[0-9.]+|localhost|\[[a-f0-9.:]+\])(?::\d{1,5})?(?:\/\S+)?)|([\w.!#$%&'*+/=?^`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*))(?=\s|$)/,
};

export type GfmRules = typeof gfmRules;

/**
 * Scan to the first unescaped `$$`, including across soft breaks. Consume
 * backslashes in pairs to avoid backtracking on long runs of escapes.
 */
export function execInlineDisplayMath(src: string): RegExpExecArray | null {
    if (!src.startsWith('$$') || src[2] === '$')
        return null;

    const { length } = src;
    let i = 2;
    while (i < length) {
        const char = src[i];
        if (char === '\n') {
            let next = i + 1;
            while (src[next] === ' ' || src[next] === '\t')
                next++;
            if (src[next] === '\n')
                return null;
        }

        if (char === '$' && src[i + 1] === '$') {
            const content = src.slice(2, i);
            const match = [
                `$$${content}$$`,
                '$$',
                content,
                '',
            ] as string[] as RegExpExecArray;
            match.index = 0;
            match.input = src;
            return match;
        }

        if (char === '\\') {
            if (i + 1 >= length || src[i + 1] === '\n')
                return null;
            i += 2;
        }
        else {
            i += 1;
        }
    }

    return null;
}

export function isDisplayMarker(marker: string) {
    return marker === '$$' || marker === '\\[' || marker === '\\\\[';
}

const INLINE_DIFF_RULES = [
    /^(\{\+)(?!\s*\+\})([^\n]+?)\+\}/,
    /^(\[\+)(?!\s*\+\])([^\n]+?)\+\]/,
    /^(\{-)(?!\s*-\})([^\n]+?)-\}/,
    /^(\[-)(?!\s*-\])([^\n]+?)-\]/,
];

export function matchInlineDiff(src: string) {
    if (src[0] !== '{' && src[0] !== '[')
        return null;
    const rule = (src[1] === '-' ? 2 : 0) + (src[0] === '[' ? 1 : 0);
    return INLINE_DIFF_RULES[rule].exec(src);
}

// The backticks are part of the GFM delimiters, not the formula.
const gfmMath = /^(\$`)((?:[^`\\\n]|\\.)+)`\$/;

const singleInline = /^(\\\()((?:[^\\]|\\[^)])+)\\\)/;
const singleDisplay = /^(\\\[)((?:[^\\]|\\[^\]])+)\\\]/;
const doubleInline = /^(\\\\\()((?:(?!\\\\\))[\s\S])+)\\\\\)/;
const doubleDisplay = /^(\\\\\[)((?:(?!\\\\\])[\s\S])+)\\\\\]/;

// Check backslash delimiters before CommonMark consumes their punctuation
// escapes. A disabled or unmatched opener keeps its ordinary meaning.
export function matchInlineMath(src: string, options: IMathOptions) {
    if (src[0] === '\\') {
        if (options.texMathDoubleBackslash && src[1] === '\\')
            return doubleInline.exec(src) ?? doubleDisplay.exec(src);
        if (options.texMathSingleBackslash)
            return singleInline.exec(src) ?? singleDisplay.exec(src);
        return null;
    }
    if (src[0] !== '$')
        return null;
    if (options.texMathGfm) {
        const gfm = gfmMath.exec(src);
        if (gfm)
            return gfm;
    }
    if (options.texMathDollars === false)
        return null;
    return execInlineDisplayMath(src) ?? inlineExtensionRules.inline_math.exec(src);
}

export const inlineExtensionRules = {
    // Pandoc tex_math_dollars: non-space inside both markers, no digit
    // after the closing dollar. Escaped dollars stay inside the formula.
    inline_math: /^(\$)(?=\S)((?:[^$\\]|\\.)+)(?<!\s)\1(?![$\d])/,
    // This is not the best regexp, because it not support `2^2\\^`.
    superscript: /^(\^)((?:[^^\s]|(?<=\\)\1|(?<=\\) )+?)(?<!\\)\1(?!\1)/,
    subscript: /^(~)((?:[^~\s]|(?<=\\)\1|(?<=\\) )+?)(?<!\\)\1(?!\1)/,
    footnote_identifier: /^(\[\^)([^^[\]\s]+)(?<!\\)\](?!\()/,
};

export type InlineExtensionRules = typeof inlineExtensionRules;

export const inlineRules = {
    ...endRules,
    ...commonMarkRules,
    ...gfmRules,
    ...inlineExtensionRules,
};

export type InlineRules = typeof inlineRules;

const EXCLUDE_KEYS = [
    'tail_header',
    'backlash',
    'superscript',
    'subscript',
    'footnote_identifier',
] as const;

type InlineRuleKeys = keyof InlineRules;

type ValidateRules = {
    [keys in Exclude<InlineRuleKeys, typeof EXCLUDE_KEYS[number]>]: RegExp
};

export const validateRules: ValidateRules = (Object.keys(inlineRules) as InlineRuleKeys[]).reduce((acc, key) => {
    // work around with TypeScript type: https://stackoverflow.com/questions/56565528/typescript-const-assertions-how-to-use-array-prototype-includes
    if ((EXCLUDE_KEYS as ReadonlyArray<string>).includes(key)) {
        return acc;
    }
    else {
        return {
            ...acc,
            [key]: inlineRules[key],
        };
    }
}, {} as ValidateRules);

export const linkValidateRules: Pick<InlineRules, 'html_tag' | 'auto_link'> = {
    html_tag: rawHtmlToken,
    auto_link: inlineRules.auto_link,
};
