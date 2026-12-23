// @vitest-environment happy-dom

import type Format from '../../block/base/format';
import { describe, expect, it, vi } from 'vitest';
import { Muya } from '../../muya';
import { MarkdownToState } from '../markdownToState';
import ExportMarkdown from '../stateToMarkdown';

const parser = new MarkdownToState();
const printer = new ExportMarkdown();

describe('Setext heading source (#5878)', () => {
    it.each([
        '  Title  \n  ========  \n',
        'first  \nsecond\n---  \n',
        '  first\n second\n  =====\n',
        'Title\n===\n\nNext paragraph\n',
        '-\n    title\n    ===\n\n  tail\n',
        '1.\n     title\n     ===\n\n   tail\n',
    ])('keeps body whitespace, underline and container indentation for %j', (source) => {
        const state = parser.generate(source);
        const saved = printer.generate(state);
        expect(saved).toBe(source);
        expect(parser.generate(saved)).toEqual(state);
    });

    it('preserves a typed underline through later body edits', async () => {
        vi.stubGlobal('MUYA_VERSION', 'test');
        const host = document.createElement('div');
        document.body.appendChild(host);
        const muya = new Muya(host, { markdown: 'seed\n' });
        try {
            muya.init();
            const first = () => muya.editor.scrollPage!.firstContentInDescendant()! as Format;
            const content = first();
            content.text = '  title\n  =====  ';
            content.setCursor(content.text.length, content.text.length, true);
            content.checkInlineUpdate();
            await vi.waitFor(() => expect(muya.getState()[0].name).toBe('setext-heading'));
            expect(first().text).toBe('  title');
            first().text += ' changed';
            await vi.waitFor(() => expect(muya.getMarkdown()).toBe('  title changed\n  =====  \n'));
        }
        finally {
            muya.destroy();
            document.getSelection()?.removeAllRanges();
            vi.unstubAllGlobals();
        }
    });
});
