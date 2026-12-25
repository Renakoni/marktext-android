// @vitest-environment happy-dom

import type { Token } from '../../inlineRenderer/types';
import { describe, expect, it } from 'vitest';
import { generator, tokenizer } from '../../inlineRenderer/lexer';
import { getClipBoardHtml } from '../../utils/marked/getClipboardHtml';
import { renderToStaticHTML } from '../renderToStaticHTML';

// CJK punctuation can sit against the delimiter in prose without spaces (#4307).

const STATIC_OPTIONS = {
    footnote: false,
    texMathDollars: false,
    superSubScript: false,
    isGitlabCompatibilityEnabled: false,
    frontMatter: false,
    sanitize: false,
} as const;

// The four #4307 examples — CJK ideographs, Kana, Hangul, and a non-BMP CJK
// Ext-B example — that legacy bolded and muya now bolds too.
const CJK_CASES = [
    '例子例子**"加粗"**例子例子', // CJK ideographs, fullwidth quotes
    '日本語**(強調)**日本語', //     Kana/ideographs, fullwidth parens
    '한국어**[강조]**한국어', //      Hangul syllables, brackets
    // Non-BMP CJK (CJK Ext-B): 𠀀 is U+20000, stored as a surrogate pair. The
    // flanking boundary check must read the full code point.
    '𠀀𠀁**"加粗"**𠀀𠀁',
];

// Cases that already work — they lock in the pre-existing behavior so the fix
// can't regress them. Each emphasised run is bounded by a CJK ideograph or
// whitespace on the inner side, satisfying flanking without the CJK widening.
const SANITY_CASES = [
    'before **"normal"** after',
    'before**normal**after',
    '中文**加粗**中文',
];

// Cases that MUST NOT bold — the additive CJK widening must leave these as
// CommonMark rejects them.
const NEGATIVE_CASES = [
    'a * foo bar*', //   space after opening `*` — not left-flanking
    'a_foo bar_', //     intraword `_` emphasis is disallowed
    '*(*foo)', //        inner `(` makes the run both-flanking, can't open
];

function rendersStrong(src: string): boolean {
    return /<strong>/.test(renderToStaticHTML(src, STATIC_OPTIONS));
}

function rendersEm(src: string): boolean {
    return /<em>/.test(renderToStaticHTML(src, STATIC_OPTIONS));
}

function collectTypes(tokens: Token[], out: string[] = []): string[] {
    for (const token of tokens) {
        out.push(token.type);
        if ('children' in token && Array.isArray(token.children))
            collectTypes(token.children, out);
    }
    return out;
}

function tokenizesEmphasis(src: string): boolean {
    const types = collectTypes(tokenizer(src, { hasBeginRules: false }) as Token[]);
    return types.includes('strong') || types.includes('em');
}

describe('strong emphasis with CJK boundaries (#4307)', () => {
    it.each([
        ['a**中文**b', 'strong', 'a<strong>中文</strong>b'],
        ['a**中文**', 'strong', 'a<strong>中文</strong>'],
        ['**中文**b', 'strong', '<strong>中文</strong>b'],
        ['a*日本語*b', 'em', 'a<em>日本語</em>b'],
        ['a**한국어**b', 'strong', 'a<strong>한국어</strong>b'],
        ['a**𠀀**b', 'strong', 'a<strong>𠀀</strong>b'],
        ['a~~中文~~b', 'del', 'a<del>中文</del>b'],
        ['中**"加粗**b', 'strong', '中<strong>&quot;加粗</strong>b'],
        ['a**加粗"**文', 'strong', 'a<strong>加粗&quot;</strong>文'],
        ['**来源：**2013年', 'strong', '<strong>来源：</strong>2013年'],
        ['**核查／边界：**HTML 内容', 'strong', '<strong>核查／边界：</strong>HTML 内容'],
        ['**𠀀：**123', 'strong', '<strong>𠀀：</strong>123'],
    ])('keeps live, export and clipboard formatting aligned for %s', (source, type, html) => {
        const tokens = tokenizer(source, { hasBeginRules: false, options: STATIC_OPTIONS });
        expect(collectTypes(tokens)).toContain(type);
        expect(generator(tokens)).toBe(source);
        expect(renderToStaticHTML(source, STATIC_OPTIONS)).toBe(`<p>${html}</p>\n`);
        expect(getClipBoardHtml(source, STATIC_OPTIONS)).toBe(`<p>${html}</p>\n`);
    });

    it.each(['**Label：**HTML', '**来源:**2013', '*来源：*2013', '__来源：__2013', '**来源，**2013'])('keeps %s literal', (source) => {
        expect(tokenizesEmphasis(source)).toBe(false);
        expect(renderToStaticHTML(source, STATIC_OPTIONS)).toBe(`<p>${source}</p>\n`);
    });

    describe('static / export path — renderToStaticHTML', () => {
        for (const src of SANITY_CASES) {
            it(`recognises strong in: ${src}`, () => {
                expect(rendersStrong(src)).toBe(true);
            });
        }

        for (const src of CJK_CASES) {
            it(`recognises strong in CJK context: ${src}`, () => {
                expect(rendersStrong(src)).toBe(true);
            });
        }

        for (const src of NEGATIVE_CASES) {
            it(`does not bold or italicise: ${src}`, () => {
                // Assert NEITHER <strong> NOR <em>: because this PR widens the
                // emphasis/strong flanking logic, a regression could surface as
                // unexpected <em> output while still passing a <strong>-only
                // check. Guard both tags so the negative cases stay meaningful.
                expect(rendersStrong(src), src).toBe(false);
                expect(rendersEm(src), src).toBe(false);
            });
        }
    });

    describe('live editor path — inlineRenderer tokenizer', () => {
        for (const src of SANITY_CASES) {
            it(`tokenizes strong/em in: ${src}`, () => {
                expect(tokenizesEmphasis(src), src).toBe(true);
            });
        }

        for (const src of CJK_CASES) {
            it(`tokenizes strong/em in CJK context: ${src}`, () => {
                expect(tokenizesEmphasis(src), src).toBe(true);
            });
        }

        for (const src of NEGATIVE_CASES) {
            it(`does not tokenize strong/em in: ${src}`, () => {
                expect(tokenizesEmphasis(src), src).toBe(false);
            });
        }
    });
});
