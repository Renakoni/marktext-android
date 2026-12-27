// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { getClipBoardHtml } from '../../utils/marked/getClipboardHtml';
import { getHighlightHtml } from '../../utils/marked/getHighlightHtml';
import { tokenizer } from '../lexer';

const query = 'https://example.org?q=a%20b&next=%2Fnotes#day-1';
const cases: [string, string[]][] = [
    ['see\nhttps://a.test\twww.b.test/page', ['https://a.test', 'www.b.test/page']],
    ['(https://a.test) and https://b.test.', ['https://a.test', 'https://b.test']],
    ['(https://a.test/wiki/A_(B))', ['https://a.test/wiki/A_(B)']],
    ['(https://a.test/x)(https://b.test/y)', ['https://a.test/x', 'https://b.test/y']],
    ['资料：（https://a.test/指南），https://b.test。', ['https://a.test/指南', 'https://b.test']],
    ['资料：https://a.test/a，后文。', ['https://a.test/a']],
    ['资料：（www.a.test/指南），www.b.test。', ['www.a.test/指南', 'www.b.test']],
    [query, [query]],
    ['https://a.test/@reader?q=one', ['https://a.test/@reader?q=one']],
    ['https://a.test/wiki/A_(B))).', ['https://a.test/wiki/A_(B)']],
    ['https://a.test/ https://b.test#top', ['https://a.test/', 'https://b.test#top']],
    ['user@chat @editor prefixedhttps://a.test', []],
    ['x@y.test', ['x@y.test']],
    ['x@y.test, next', ['x@y.test']],
    ['user@chat。 账号：user@chat', []],
    ['https://a.test/foo?url=https%3A%2F%2Fb.test&key=v', ['https://a.test/foo?url=https%3A%2F%2Fb.test&key=v']],
    ['`https://a.test`', []],
];

function anchors(html: string) {
    const container = document.createElement('div');
    container.innerHTML = html;
    return [...container.querySelectorAll('a')].map(link => [link.textContent, link.href]);
}

describe('bare link boundaries in editing, clipboard and export', () => {
    it.each(cases)('%s', (markdown, expected) => {
        const tokens = tokenizer(markdown);
        expect(tokens.map(token => token.raw).join('')).toBe(markdown);
        const links = tokens.filter(token => token.type === 'auto_link_extension');
        expect.soft(links.map(token => token.raw)).toEqual(expected);
        expect.soft(links.map(({ range }) => markdown.slice(range.start, range.end))).toEqual(expected);

        const targets = expected.map((raw) => {
            const href = raw.startsWith('www.') ? `http://${raw}` : raw.includes('://') ? raw : `mailto:${raw}`;
            return [raw, new URL(href).href];
        });
        for (const render of [getHighlightHtml, getClipBoardHtml])
            expect.soft(anchors(render(markdown))).toEqual(targets);
    });
});
