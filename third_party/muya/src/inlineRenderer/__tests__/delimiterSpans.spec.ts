// @vitest-environment happy-dom
/* eslint-disable test/prefer-lowercase-title */

import type { Labels, StrongEmToken, Token } from '../types';
// @ts-expect-error commonmark-spec is plain CommonJS w/o types
import cms from 'commonmark-spec';

import { describe, expect, it } from 'vitest';
import { MarkdownToState } from '../../state/markdownToState';
import { escapeHTML } from '../../utils';
import emphasisFixtures from '../../utils/marked/__tests__/fixtures/emphasis-context-regressions.json';
import gfmFixtures from '../../utils/marked/__tests__/fixtures/gfm-delimiter-regressions.json';
import InlineRenderer from '../index';
import { generator, tokenizer, tokensToPlainText } from '../lexer';
import { referenceLabelKey } from '../linkDestination';

const OPTIONS = {
    superSubScript: false,
    footnote: false,
};

function renderTokens(tokens: Token[], labels: Labels): string {
    let html = '';

    for (const token of tokens) {
        switch (token.type) {
            case 'text':
                html += escapeHTML(token.content);
                break;

            case 'em':
            case 'strong':
            case 'del':
                html += `<${token.type}>${renderTokens(token.children, labels)}</${token.type}>`;
                break;

            case 'inline_code':
                html += `<code>${escapeHTML(token.content)}</code>`;
                break;

            case 'link':
            case 'reference_link': {
                const link = token.type === 'link' ? token : labels.get(referenceLabelKey(token.label))!;
                const title = link.title ? ` title="${escapeHTML(link.title)}"` : '';
                html += `<a href="${escapeHTML(link.href)}"${title}>${renderTokens(token.children, labels)}</a>`;
                break;
            }

            case 'html_tag':
                html += token.children && token.closeTag
                    ? token.openTag + renderTokens(token.children, labels) + token.closeTag
                    : token.raw;
                break;

            case 'image':
                html += `<img src="${escapeHTML(token.src)}" alt="${escapeHTML(token.attrs.alt)}" />`;
                break;

            case 'html_escape':
                html += escapeHTML(tokensToPlainText([token]));
                break;

            case 'auto_link':
                html += `<a href="${escapeHTML(token.href)}">${escapeHTML(token.raw.replace(/^<|>$/g, ''))}</a>`;
                break;

            case 'auto_link_extension': {
                const href = token.www ? `http://${token.www}` : token.url || `mailto:${token.email}`;
                html += `<a href="${escapeHTML(encodeURI(href))}">${escapeHTML(token.raw)}</a>`;
                break;
            }

            case 'backlash':
                html += escapeHTML(token.raw.replace(/^\\/, ''));
                break;

            case 'soft_line_break':
                html += '\n';
                break;

            default:
                html += token.raw;
                break;
        }
    }

    return html;
}

function renderInline(markdown: string, labels: Labels = new Map()) {
    return renderTokens(
        tokenizer(markdown.replace(/\n$/, ''), {
            hasBeginRules: false,
            labels,
            options: OPTIONS,
        }),
        labels,
    );
}

// The shared export fixtures include a list item and reference definitions.
// Feed the actual paragraph scope and labels into the inline lexer.
function renderFixture(markdown: string) {
    const [first, ...definitions] = new MarkdownToState().generate(markdown);
    const labels: Labels = new Map();
    for (const state of definitions) {
        if (state.name !== 'paragraph')
            throw new Error('Expected a reference definition');
        const { label, info } = InlineRenderer.prototype.getLabelInfo(state);
        if (label && info)
            labels.set(label, info);
    }
    if (first.name === 'paragraph')
        return `<p>${renderInline(first.text, labels)}</p>\n`;
    if (first.name === 'bullet-list') {
        const [item] = first.children[0].children;
        if (item.name === 'paragraph')
            return `<ul>\n<li>${renderInline(item.text, labels)}</li>\n</ul>\n`;
    }
    throw new Error('Expected a paragraph or list item');
}

interface ISpecExample {
    markdown: string;
    html: string;
    section: string;
    number: number;
}

const examples: ISpecExample[] = (cms.tests as ISpecExample[]).filter(
    example => example.section === 'Emphasis and strong emphasis',
);

describe('inline lexer — CommonMark 0.31 emphasis and strong emphasis', () => {
    it('the spec section is actually loaded', () => {
        expect(examples.length).toBe(132);
    });

    it.each(examples)('CM 0.31 §$section #$number', (example) => {
        const expected = example.html.replace(/^<p>/, '').replace(/<\/p>\n$/, '');
        const actual = example.markdown.replace(/\n$/, '').split('\n\n').map(paragraph => renderInline(paragraph)).join('</p>\n<p>');
        expect(actual, JSON.stringify(example.markdown)).toBe(expected);
    });
});

describe('nested emphasis delimiters (#2086)', () => {
    it('`*a *b* c*` nests one em inside another', () => {
        expect(renderInline('*a *b* c*')).toBe('<em>a <em>b</em> c</em>');
    });

    it('`**a **b** c**` nests one strong inside another', () => {
        expect(renderInline('**a **b** c**')).toBe(
            '<strong>a <strong>b</strong> c</strong>',
        );
    });

    it('`_a _b_ c_` nests with underscores too', () => {
        expect(renderInline('_a _b_ c_')).toBe('<em>a <em>b</em> c</em>');
    });

    it('the outer token spans the whole run', () => {
        const [token] = tokenizer('*a *b* c*', { hasBeginRules: false });

        expect(token.type).toBe('em');
        expect(token.raw).toBe('*a *b* c*');
        expect(token.range).toEqual({ start: 0, end: 9 });
        expect((token as StrongEmToken).marker).toBe('*');
        expect((token as StrongEmToken).children.map(child => child.raw)).toEqual([
            'a ',
            '*b*',
            ' c',
        ]);
    });
});

describe('delimiter runs spent from both ends', () => {
    it('`*foo***bar*` keeps the leftover asterisk between the two pairs', () => {
        expect(renderInline('*foo***bar*')).toBe('<em>foo</em>*<em>bar</em>');
    });

    it('`**foo***bar**` closes the strong before opening the em', () => {
        expect(renderInline('**foo***bar**')).toBe('<strong>foo</strong><em>bar</em>*');
    });
});

describe('constructs that outrank emphasis', () => {
    it.each([
        ['*a `x*y` b*', '<em>a <code>x*y</code> b</em>'],
        ['*a <http://x.com/y*z> b*', '<em>a <a href="http://x.com/y*z">http://x.com/y*z</a> b</em>'],
        ['*a [t](/u*v) b*', '<em>a <a href="/u*v">t</a> b</em>'],
        ['*foo [bar* baz]', '<em>foo [bar</em> baz]'],
        ['*[foo*](/uri)', '*<a href="/uri">foo*</a>'],
    ])('%s', (markdown, expected) => {
        expect(renderInline(markdown)).toBe(expected);
    });

    it('keeps math delimiters out of emphasis', () => {
        expect(renderInline('*a $x*y$ b*')).toBe('<em>a $x*y$ b</em>');
    });

    it.each<[string, Labels, string[]]>([
        ['resolved', new Map([['ref', { href: '/uri', title: '' }]]), ['text', 'reference_link']],
        ['undefined', new Map(), ['em', 'text']],
    ])('reference link — %s', (_name, labels, expected) => {
        const tokens = tokenizer('*[foo*][ref]', {
            hasBeginRules: false,
            labels,
            options: OPTIONS,
        });

        expect(tokens.map(token => token.type)).toEqual(expected);
    });

    it('a code span overrunning a reference link keeps its delimiters visible', () => {
        expect(renderInline('*a [`x][ref]` b*', new Map([['ref', { href: '/uri', title: '' }]])))
            .toBe('<em>a [<code>x][ref]</code> b</em>');
    });

    it.each([
        ['*www.x.com/a*b*c*', '<em><a href="http://www.x.com/a*b*c">www.x.com/a*b*c</a></em>'],
        ['~~www.x.com/a*b*c~~', '<del><a href="http://www.x.com/a*b*c">www.x.com/a*b*c</a></del>'],
    ])('%s', (markdown, expected) => {
        expect(renderInline(markdown)).toBe(expected);
    });
});

describe('one scan for the whole tree', () => {
    it('does not re-decide a nested run out of context', () => {
        expect(renderInline('*_b.__*')).toBe('<em>_b.__</em>');
    });
});

describe('delimiter context shared with HTML export', () => {
    it('keeps a long unmatched run literal', () => {
        const source = 'x ' + '*'.repeat(20000) + ' y';
        expect(renderInline(source)).toBe(source);
    });

    it.each([...emphasisFixtures, ...gfmFixtures])('$markdown', ({ markdown, html }) => {
        expect(renderFixture(markdown)).toBe(html);
    });

    it('keeps escaped numeric references literal and decodes real references once', () => {
        const source = '\\&#42; &#x1F680; &amp;#42;';
        const tokens = tokenizer(source);
        expect(tokensToPlainText(tokens)).toBe('&#42; 🚀 &#42;');
        expect(generator(tokens, true)).toBe(source);
    });

    it.each([
        ['*说明 **来源：**2013年*', '<em>说明 <strong>来源：</strong>2013年</em>'],
        ['[**来源：**2013年](/source)', '<a href="/source"><strong>来源：</strong>2013年</a>'],
        ['**𠀀：**123', '<strong>𠀀：</strong>123'],
        ['**Label：**HTML', '**Label：**HTML'],
        ['**来源:**2013', '**来源:**2013'],
    ])('%s', (source, expected) => {
        expect(renderInline(source)).toBe(expected);
    });

    it('preserves parent references and absolute UTF-16 offsets across links and escaped markers', () => {
        const source = '𠀀 [**a *b* c**](/target) *d \\*e*';
        const tokens = tokenizer(source);
        const visit = (list: Token[]) => {
            for (const token of list) {
                expect(token.parent).toBe(list);
                expect(source.slice(token.range.start, token.range.end)).toBe(token.raw);
                if ('children' in token && token.children)
                    visit(token.children);
            }
        };
        visit(tokens);
        expect(generator(tokens, true)).toBe(source);
    });
});
