import { describe, expect, it } from 'vitest';
import { MarkdownToState } from '../markdownToState';
import ExportMarkdown from '../stateToMarkdown';

function roundTrip(markdown: string): string {
    const states = new MarkdownToState().generate(markdown);
    return new ExportMarkdown({ listIndentation: 1 }).generate(states);
}

describe('#4770: fenced code block info string round-trip', () => {
    it.each([
        '~~~js title="a`b"\nconst x = 1\n~~~\n',
        '~~~~~text\n~~~\n``````\n~~~~~\n',
        '~~~~mermaid title="a`b"\ngraph TD\n~~~~\n',
        '> ~~~js\n> x\n> ~~~\n',
    ])('round-trips a tilde fence and its info string: %j', (source) => {
        expect(roundTrip(source)).toBe(source);
    });

    it('uses a safe tilde fence when the new language contains backticks', () => {
        const [block] = new MarkdownToState().generate('```js\nx\n```\n');
        if (block.name !== 'code-block')
            throw new Error('Expected code block');
        block.meta.lang = 'js title="a`b"';
        block.text = 'x\n~~~~\ny';
        const source = new ExportMarkdown().generate([block]);
        expect(source).toBe('~~~~~js title="a`b"\nx\n~~~~\ny\n~~~~~\n');
        expect(roundTrip(source)).toBe(source);
    });

    it('preserves a Pandoc/RMarkdown-style attribute info string', () => {
        const markdown = '```{example, listing1-name}\nlabel for code listing 1\n```\n';

        expect(roundTrip(markdown)).toContain('```{example, listing1-name}');
    });

    it('preserves a language followed by attributes', () => {
        const markdown = '```js title="app.js"\nconst a = 1\n```\n';

        expect(roundTrip(markdown)).toContain('```js title="app.js"');
    });

    it('keeps the diagram info and a fence long enough to contain a backtick line', () => {
        const source = '`````mermaid title="a b"\ngraph TD\n```\nA-->B\n`````\n';
        expect(roundTrip(source)).toBe(source);
    });

    it('leaves a plain single-word language unchanged', () => {
        const output = roundTrip('```js\nconst a = 1\n```\n');

        expect(output).toContain('```js\n');
    });

    it('leaves a language-less fence unchanged', () => {
        const output = roundTrip('```\nplain\n```\n');

        expect(output).toContain('```\n');
        expect(output).not.toContain('```undefined');
    });

    // The stale-`meta.info` guard test from the interim #4770 port is gone on
    // purpose: since #4856 the model stores the whole info string on
    // `meta.lang` itself, so an edited language can no longer disagree with a
    // separately stored info string.
});
