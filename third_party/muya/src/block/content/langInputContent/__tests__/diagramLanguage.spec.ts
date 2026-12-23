// @vitest-environment happy-dom

import type Content from '../../../base/content';
import type Parent from '../../../base/parent';
import type LangInputContent from '../index';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Muya } from '../../../../muya';

// #5060: leaving a code block's language input commits the language. A diagram
// language turns the block into a diagram block — what loading its ```lang
// fence produces — instead of leaving a code block with no preview.

let editor: Muya;

beforeEach(() => {
    vi.stubGlobal('MUYA_VERSION', 'test');
});

afterEach(() => {
    editor.destroy();
    document.getSelection()?.removeAllRanges();
    vi.unstubAllGlobals();
});

function bootMuya(markdown: string): Muya {
    const host = document.createElement('div');
    document.body.appendChild(host);
    editor = new Muya(host, { markdown });
    editor.init();
    return editor;
}

function block(muya: Muya, index: number): Parent {
    return muya.editor.scrollPage!.find(index) as Parent;
}

function typeLanguage(muya: Muya, lang: string): LangInputContent {
    const langInput = block(muya, 0).firstContentInDescendant() as LangInputContent;
    langInput.setCursor(0, 0, true);
    langInput.updateLanguage(lang);
    return langInput;
}

async function settle(): Promise<void> {
    await Promise.resolve();
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
}

describe('leaving the language input with a diagram language', () => {
    it('turns the code block into a mermaid diagram that keeps the code', async () => {
        const muya = bootMuya('```\ngraph TD\n```\n');
        typeLanguage(muya, 'mermaid');

        block(muya, 0).lastContentInDescendant()!.setCursor(0, 0, true);
        await settle();

        expect(muya.getState()).toEqual([
            { name: 'diagram', text: 'graph TD', meta: { type: 'mermaid', lang: 'yaml' } },
        ]);
    });

    it('gives a vega-lite diagram json as its code language', async () => {
        const muya = bootMuya('```\n{}\n```\n');
        typeLanguage(muya, 'vega-lite');

        block(muya, 0).lastContentInDescendant()!.setCursor(0, 0, true);
        await settle();

        expect(muya.getState()[0]).toMatchObject({ name: 'diagram', meta: { type: 'vega-lite', lang: 'json' } });
    });

    it('retains tilde fences when an existing block becomes a diagram', async () => {
        const muya = bootMuya('~~~~js\ngraph TD\n~~~~\n');
        expect(muya.domNode.querySelector('pre.mu-tilde-fence')).not.toBeNull();
        typeLanguage(muya, 'mermaid title=x');
        block(muya, 0).lastContentInDescendant()!.setCursor(0, 0, true);
        await settle();
        expect(muya.getMarkdown()).toBe('~~~~mermaid title=x\ngraph TD\n~~~~\n');
    });

    it('keys off the first word of the info string, like loading the fence', async () => {
        const muya = bootMuya('```\ngraph TD\n```\n');
        typeLanguage(muya, 'mermaid title=x');

        block(muya, 0).lastContentInDescendant()!.setCursor(0, 0, true);
        await settle();

        expect(muya.getState()[0]).toMatchObject({ name: 'diagram', meta: { type: 'mermaid' } });
        expect(muya.getMarkdown()).toContain('```mermaid title=x\ngraph TD\n```');
    });

    it('moves the caret into the diagram code when it went into the code block', async () => {
        const muya = bootMuya('```\ngraph TD\n```\n');
        typeLanguage(muya, 'mermaid');

        block(muya, 0).lastContentInDescendant()!.setCursor(5, 5, true);
        await settle();

        expect(muya.editor.activeContentBlock?.outMostBlock?.blockName).toBe('diagram');
        expect(muya.editor.activeContentBlock?.getCursor()?.start.offset).toBe(5);
    });

    it('undoes the change back to the original fence without dropping the body', async () => {
        const muya = bootMuya('```js\ngraph TD\n```\n');
        typeLanguage(muya, 'mermaid');
        block(muya, 0).lastContentInDescendant()!.setCursor(0, 0);
        await settle();
        expect(muya.getState()[0].name).toBe('diagram');
        muya.undo();
        await vi.waitFor(() => expect(muya.getMarkdown()).toContain('```js\ngraph TD\n```'));
    });

    it('leaves the caret in another block the user moved to', async () => {
        const muya = bootMuya('```\ngraph TD\n```\n\nafter\n');
        typeLanguage(muya, 'mermaid');
        const after = block(muya, 1).firstContentInDescendant() as Content;

        after.setCursor(0, 0, true);
        await settle();

        expect(muya.getState()[0].name).toBe('diagram');
        expect(muya.editor.activeContentBlock).toBe(after);
    });
});

describe('the language input does not convert', () => {
    it('for a non-diagram language', async () => {
        const muya = bootMuya('```\ncode\n```\n');
        typeLanguage(muya, 'python');

        block(muya, 0).lastContentInDescendant()!.setCursor(0, 0, true);
        await settle();

        expect(muya.getState()).toEqual([
            { name: 'code-block', text: 'code', meta: { type: 'fenced', lang: 'python' } },
        ]);
    });

    it('when the user immediately returns to the language input', async () => {
        const muya = bootMuya('```\ngraph TD\n```\n');
        const input = typeLanguage(muya, 'mermaid');
        block(muya, 0).lastContentInDescendant()!.setCursor(0, 0);
        input.setCursor(2, 2);
        await settle();
        expect(muya.getState()[0].name).toBe('code-block');
        expect(muya.editor.activeContentBlock).toBe(input);
    });

    it('while the caret is still in the language input', async () => {
        const muya = bootMuya('```\ngraph TD\n```\n');
        typeLanguage(muya, 'mermaid');

        await settle();

        expect(muya.getState()[0].name).toBe('code-block');
    });

    it('when the document was replaced before the conversion ran', async () => {
        const muya = bootMuya('```\ngraph TD\n```\n');
        typeLanguage(muya, 'mermaid');

        block(muya, 0).lastContentInDescendant()!.setCursor(0, 0, true);
        muya.setContent('replaced\n');
        await settle();

        expect(muya.getState()).toEqual([{ name: 'paragraph', text: 'replaced' }]);
    });
});
