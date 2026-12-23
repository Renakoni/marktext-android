// @vitest-environment happy-dom

import { Lexer } from 'marked';
import { describe, expect, it, vi } from 'vitest';
import { getClipBoardHtml } from '../getClipboardHtml';
import { getHighlightHtml } from '../getHighlightHtml';
import { lexBlock } from '../lexBlock';

describe('long lines in the editor, clipboard and HTML export', () => {
    const payload = 'ICAg'.repeat(5_333_334);
    const url = 'data:image/svg+xml;base64,' + payload;
    const image = '![photo](' + url + ' "title")';

    it('can receive more blocks than fit in a single function call', () => {
        const blocks = Lexer.lex('');
        blocks.length = 150_000;
        blocks.fill({ type: 'space', raw: '\n\n' });
        const parse = vi.spyOn(Lexer.prototype, 'blockTokens').mockReturnValueOnce(blocks);
        try {
            expect(lexBlock('')).toHaveLength(blocks.length);
        }
        finally {
            parse.mockRestore();
        }
    });

    it('opens the entire inline image and the following paragraph', () => {
        const tokens = lexBlock(image + '\n\nLast paragraph\n');
        expect(tokens.map(t => t.type)).toEqual(['paragraph', 'space', 'paragraph']);
        expect(tokens[0].raw === image).toBe(true);
        expect(tokens[2].raw.trim()).toBe('Last paragraph');
    });

    it('retains a long multiline Setext heading, including after a definition', () => {
        const tokens = lexBlock('[ref]: /url\n' + payload + '\nTitle\n===\n');
        const heading = tokens.find(t => t.type === 'heading');
        expect(heading?.type === 'heading' && heading.depth).toBe(1);
        expect(heading?.raw.includes(payload)).toBe(true);
    });

    it('renders the full link destination on copy', () => {
        const html = getClipBoardHtml(image);
        expect(html.includes('src="' + url + '"')).toBe(true);
        expect(html.includes('title="title"')).toBe(true);
    });

    it('renders angle-bracket destinations on export', () => {
        const html = getHighlightHtml('![photo](<' + url + '>)');
        expect(html.includes('src="' + url + '"')).toBe(true);
    });

    it('handles parentheses and escapes following a long data URI', () => {
        const html = getHighlightHtml('![photo](' + url + ' "title (1) \\"demo\\"")');
        expect(html.includes('src="' + url + '"')).toBe(true);
        expect(html.includes('title (1)')).toBe(true);
    });

    it('keeps an unfinished image editable after deleting the closing parenthesis', () => {
        const source = '![photo](' + url;
        expect(lexBlock(source)[0]?.raw === source).toBe(true);
        expect(getHighlightHtml(source).includes(payload)).toBe(true);
    });

    it('preserves escaped and nested parentheses in long destinations', () => {
        const html = getClipBoardHtml('![photo](' + url + '(a\\(b\\)))');
        expect(html.includes('src="' + url + '(a(b))"')).toBe(true);
    });
});
