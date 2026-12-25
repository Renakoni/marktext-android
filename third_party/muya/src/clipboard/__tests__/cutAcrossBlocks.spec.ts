// @vitest-environment happy-dom

import type Content from '../../block/base/content';
import type Parent from '../../block/base/parent';
import type { Muya } from '../../muya';
import type { TState } from '../../state/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Muya as MuyaClass } from '../../muya';
import { SelectionCaretType, SelectionDirection } from '../../selection/types';

vi.mock('../../utils/prism/index', () => ({
    default: {},
    walkTokens: () => null,
    loadedLanguages: new Set(),
    transformAliasToOrigin: (s: string) => s,
    loadLanguage: () => Promise.resolve([]),
    search: () => [],
}));

const bootedHosts: HTMLElement[] = [];
let hadVersion = false;
let originalVersion: string | undefined;

beforeEach(() => {
    hadVersion = 'MUYA_VERSION' in window;
    originalVersion = window.MUYA_VERSION;
    window.MUYA_VERSION = 'test';
});

afterEach(() => {
    while (bootedHosts.length)
        bootedHosts.pop()!.remove();
    if (hadVersion)
        window.MUYA_VERSION = originalVersion as string;
    else
        delete (window as Partial<Window>).MUYA_VERSION;
});

function bootMuya(markdown: string): Muya {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const muya = new MuyaClass(host, { markdown, texMathDollars: true } as ConstructorParameters<typeof MuyaClass>[1]);
    muya.init();
    bootedHosts.push(muya.domNode);
    return muya;
}

function contentBlocks(muya: Muya): Content[] {
    const blocks: Content[] = [];
    let block: Content | null = muya.editor.scrollPage!.firstContentInDescendant();
    while (block) {
        blocks.push(block);
        block = block.nextContentInContext() ?? null;
    }
    return blocks;
}

function findContent(muya: Muya, blockName: string, text = ''): Content {
    const block = contentBlocks(muya).find(b => b.blockName === blockName && b.text.includes(text));
    if (!block)
        throw new Error(`no ${blockName} containing ${JSON.stringify(text)}`);
    return block;
}

function findText(muya: Muya, text: string): Content {
    const block = contentBlocks(muya).find(b => b.text === text);
    if (!block)
        throw new Error(`no content leaf with text ${JSON.stringify(text)}`);
    return block;
}

function outline(muya: Muya): string[] {
    return contentBlocks(muya).map(block => `${block.blockName}:${block.text}`);
}

function topLevelNames(muya: Muya): string[] {
    const names: string[] = [];
    muya.editor.scrollPage!.forEach(block => names.push(block.blockName));
    return names;
}

function stubSelection(muya: Muya, anchor: Content, anchorOffset: number, focus: Content, focusOffset: number) {
    const anchorPath = anchor.path;
    const focusPath = focus.path;
    muya.editor.selection.getSelection = () => ({
        anchor: { offset: anchorOffset, block: anchor, path: anchorPath },
        focus: { offset: focusOffset, block: focus, path: focusPath },
        isCollapsed: false,
        isSelectionInSameBlock: false,
        direction: SelectionDirection.FORWARD,
        type: SelectionCaretType.RANGE,
    });
}

function cut(muya: Muya, anchor: Content, anchorOffset: number, focus: Content, focusOffset: number) {
    stubSelection(muya, anchor, anchorOffset, focus, focusOffset);
    muya.editor.clipboard.cutHandler();
}

function settledState(muya: Muya): TState[] {
    muya.editor.jsonState.flush();
    const state = muya.editor.jsonState.getState();
    const tree: TState[] = [];
    muya.editor.scrollPage!.forEach(block => tree.push((block as Parent).getState()));
    expect(state).toEqual(tree);
    return state;
}

function expectLanguageInputs(muya: Muya, languages: string[]): void {
    const inputs = contentBlocks(muya).filter(b => b.blockName === 'language-input');
    expect(inputs.map(input => input.text)).toEqual(languages);
    const codeBlocks = contentBlocks(muya).filter(b => b.blockName === 'codeblock.content').map(code => code.parent!.parent!);
    expect(codeBlocks.map(codeBlock => (codeBlock as Parent).firstContentInDescendant()?.blockName)).toEqual(languages.map(() => 'language-input'));
}

const paragraph = (text: string) => ({ name: 'paragraph', text });
const codeBlock = (lang: string, text: string) => ({ name: 'code-block', meta: { type: 'fenced', lang }, text });

function expectDocument(muya: Muya, markdown: string): void {
    settledState(muya);
    expect(muya.getMarkdown()).toBe(markdown);
}

function pasteEvent(text: string) {
    return {
        preventDefault() {},
        stopPropagation() {},
        clipboardData: { getData: (t: string) => (t === 'text/plain' ? text : ''), files: [], items: [] },
    } as unknown as ClipboardEvent;
}

describe('cross-block cut ending in a code block\'s language line (#5371)', () => {
    it('trims the selected start of the language and keeps the code block', () => {
        const muya = bootMuya('Intro paragraph\n\n```js\ncode\n```\n\nOutro\n');

        cut(muya, findContent(muya, 'paragraph.content', 'Intro'), 3, findContent(muya, 'language-input', 'js'), 1);

        expect(settledState(muya)).toEqual([paragraph('Int'), codeBlock('s', 'code'), paragraph('Outro')]);
        expectLanguageInputs(muya, ['s']);
    });

    it('removes the blocks before a nested code block and keeps its language', () => {
        const muya = bootMuya('intro\n\n- item\n\n  ```js\n  code\n  ```\n\n  tail\n');

        cut(muya, findContent(muya, 'paragraph.content', 'intro'), 2, findContent(muya, 'language-input', 'js'), 0);

        const [first, list] = settledState(muya) as [unknown, { name: string; children: Array<{ children: unknown[] }> }];
        expect(first).toEqual(paragraph('in'));
        expect(list.name).toBe('bullet-list');
        expect(list.children.map(item => item.children)).toEqual([[codeBlock('js', 'code'), paragraph('tail')]]);
        expectLanguageInputs(muya, ['js']);
    });

    it('clears the language when the whole language line is selected', () => {
        const muya = bootMuya('Intro\n\n```js\ncode\n```\n');

        cut(muya, findContent(muya, 'paragraph.content', 'Intro'), 5, findContent(muya, 'language-input', 'js'), 2);

        expect(settledState(muya)).toEqual([paragraph('Intro'), codeBlock('', 'code')]);
        expectLanguageInputs(muya, ['']);
    });

    it('from one language line into another: collapses the first code block and keeps the second', () => {
        const muya = bootMuya('```js\na\n```\n\nmid\n\n```py\nb\n```\n');

        cut(muya, findContent(muya, 'language-input', 'js'), 1, findContent(muya, 'language-input', 'py'), 1);

        expect(settledState(muya)).toEqual([paragraph('j'), codeBlock('y', 'b')]);
        expectLanguageInputs(muya, ['y']);
    });
});

describe('cross-block cut into a nested code, math or html block (#4903, #5148)', () => {
    it.each([
        {
            kind: 'code block in a list item',
            markdown: 'intro\n\n- item\n\n  ```js\n  code\n  ```\n\n  tail\n',
            codeOffset: 2,
            expected: 'inde\n\n- tail\n',
        },
        {
            kind: 'math block in a quote',
            markdown: 'intro\n\n> quote\n>\n> $$\n> a+b\n> $$\n>\n> tail\n',
            codeOffset: 1,
            expected: 'in+b\n\n> tail\n',
        },
        {
            kind: 'html block in a list item',
            markdown: 'intro\n\n- item\n\n  <div>\n  hi\n  </div>\n\n  tail\n',
            codeOffset: 5,
            expected: 'in\nhi\n</div>\n\n- tail\n',
        },
    ])('removes the $kind once and keeps what follows it', ({ markdown, codeOffset, expected }) => {
        const muya = bootMuya(markdown);
        cut(muya, findContent(muya, 'paragraph.content'), 2, findContent(muya, 'codeblock.content'), codeOffset);
        expectDocument(muya, expected);
    });
});

describe('cut from the language line of a nested code block (#5368)', () => {
    it('keeps the list when the cut ends in the same code block', () => {
        const muya = bootMuya('- item one\n\n  ```js\n  const a = 1\n  ```\n\n- item two\n');

        cut(muya, findContent(muya, 'language-input'), 1, findContent(muya, 'codeblock.content', 'const'), 3);

        const [list] = settledState(muya) as Array<{ name: string; children: Array<{ children: unknown[] }> }>;
        expect(list.name).toBe('bullet-list');
        expect(list.children.map(item => item.children)).toEqual([
            [paragraph('item one'), paragraph('jst a = 1')],
            [paragraph('item two')],
        ]);
    });

    it('keeps the quote when the cut ends in the same code block', () => {
        const muya = bootMuya('> quote\n>\n> ```js\n> code\n> ```\n>\n> tail\n');

        cut(muya, findContent(muya, 'language-input'), 0, findContent(muya, 'codeblock.content', 'code'), 2);

        expect(settledState(muya)).toEqual([
            { name: 'block-quote', children: [paragraph('quote'), paragraph('de'), paragraph('tail')] },
        ]);
    });

    it('keeps the content before the code block when the cut ends after the list', () => {
        const muya = bootMuya('- item one\n\n  ```js\n  const a = 1\n  ```\n\n- item two\n\nafter\n');

        cut(muya, findContent(muya, 'language-input'), 1, findContent(muya, 'paragraph.content', 'after'), 2);

        const [list] = settledState(muya) as Array<{ name: string; children: Array<{ children: unknown[] }> }>;
        expect(list.name).toBe('bullet-list');
        expect(list.children[0].children).toEqual([paragraph('item one'), paragraph('jter')]);
    });

    it('still collapses a top-level code block into a paragraph', () => {
        const muya = bootMuya('before\n\n```js\nconst a = 1\n```\n\nafter\n');

        cut(muya, findContent(muya, 'language-input'), 1, findContent(muya, 'codeblock.content', 'const'), 3);

        expect(settledState(muya)).toEqual([paragraph('before'), paragraph('jst a = 1'), paragraph('after')]);
    });
});

describe('cross-block cut starting inside a list or quote (#5385)', () => {
    it('removes the rest of the list when the cut ends after it', () => {
        const muya = bootMuya('- a\n- b\n- c\n\ntail\n');

        cut(muya, findContent(muya, 'paragraph.content', 'a'), 1, findContent(muya, 'paragraph.content', 'tail'), 1);

        expectDocument(muya, '- aail\n');
    });

    it('removes the rest of a quote', () => {
        const muya = bootMuya('> a\n>\n> b\n\ntail\n');

        cut(muya, findContent(muya, 'paragraph.content', 'a'), 1, findContent(muya, 'paragraph.content', 'tail'), 1);

        expectDocument(muya, '> aail\n');
    });

    it('removes the rest of every list the start is nested in', () => {
        const muya = bootMuya('- a\n  - x\n  - y\n- b\n\ntail\n');

        cut(muya, findContent(muya, 'paragraph.content', 'x'), 1, findContent(muya, 'paragraph.content', 'tail'), 1);

        expectDocument(muya, '- a\n  - xail\n');
    });

    it('removes the blocks after the start inside its list item, code blocks included', () => {
        const muya = bootMuya('- a\n\n  more\n\n  ```js\n  code\n  ```\n\n- b\n\ntail\n');

        cut(muya, findContent(muya, 'paragraph.content', 'a'), 1, findContent(muya, 'paragraph.content', 'tail'), 1);

        expectDocument(muya, '- aail\n');
    });

    it('removes a sub-list the cut passes over inside one list', () => {
        const muya = bootMuya('- a\n  - nested\n- c\n');

        cut(muya, findContent(muya, 'paragraph.content', 'a'), 1, findContent(muya, 'paragraph.content', 'c'), 1);

        expectDocument(muya, '- a\n');
    });

    it.each(['\n', '\n\n'])('keeps the two surviving lists across a %j boundary', (separator) => {
        const muya = bootMuya('- a\n- b' + separator + '1. x\n2. y\n');

        cut(muya, findContent(muya, 'paragraph.content', 'a'), 1, findContent(muya, 'paragraph.content', 'x'), 1);

        expect(outline(muya)).toEqual(['paragraph.content:a', 'paragraph.content:y']);
        expectDocument(muya, bootMuya('- a' + separator + '1. y\n').getMarkdown());
    });

    it.each(['composing', 'prevented'])('leaves %s keydowns to the input owner', (kind) => {
        const muya = bootMuya('one\n\ntwo\n');
        const first = findText(muya, 'one');
        first.domNode!.focus();
        stubSelection(muya, first, 1, findText(muya, 'two'), 2);
        const event = new KeyboardEvent('keydown', {
            key: 'Backspace', bubbles: true, cancelable: true, isComposing: kind === 'composing',
        });
        if (kind === 'prevented')
            event.preventDefault();
        document.dispatchEvent(event);
        expectDocument(muya, 'one\n\ntwo\n');
    });

    it('removes the rest of the list after a cut from a nested language line (#918)', () => {
        const muya = bootMuya('- a\n\n  ```js\n  code\n  ```\n\n  more\n\n- b\n\ntail\n');

        cut(muya, findContent(muya, 'language-input', 'js'), 1, findContent(muya, 'paragraph.content', 'tail'), 1);

        expectDocument(muya, '- a\n\n  jail\n');
    });
});

describe('cross-block cut ending in a table', () => {
    it('keeps the blocks after the list the table is nested in (#5400)', () => {
        const muya = bootMuya('- a\n\n  | h |\n  | --- |\n  | 1 |\n\nafter\n\nmore\n');

        cut(muya, findText(muya, 'a'), 1, findText(muya, '1'), 0);

        expect(outline(muya)).toEqual([
            'paragraph.content:a',
            'table.cell.content:',
            'table.cell.content:1',
            'paragraph.content:after',
            'paragraph.content:more',
        ]);
        settledState(muya);
    });

    it('keeps the quote holding the table and the blocks after it (#5400)', () => {
        const muya = bootMuya('- a\n\n> | h |\n> | --- |\n> | 1 |\n\nafter\n');

        cut(muya, findText(muya, 'a'), 1, findText(muya, '1'), 0);

        expect(topLevelNames(muya)).toEqual(['bullet-list', 'block-quote', 'paragraph']);
        expect(outline(muya)).toEqual([
            'paragraph.content:a',
            'table.cell.content:',
            'table.cell.content:1',
            'paragraph.content:after',
        ]);
        settledState(muya);
    });

    it('removes the rest of the list before the table and keeps the unselected cell text (#5399, #5405)', () => {
        const muya = bootMuya('- a\n- b\n\n| h |\n| --- |\n| 12 |\n| 34 |\n');

        cut(muya, findText(muya, 'a'), 1, findText(muya, '12'), 1);

        expect(outline(muya)).toEqual([
            'paragraph.content:a',
            'table.cell.content:',
            'table.cell.content:2',
            'table.cell.content:34',
        ]);
        settledState(muya);
    });

    it('removes a table that lies entirely inside the selection (#5405)', () => {
        const muya = bootMuya('- a\n\n| h |\n| --- |\n| 1 |\n\ntail\n');

        cut(muya, findText(muya, 'a'), 1, findText(muya, '1'), 1);

        expect(topLevelNames(muya)).toEqual(['bullet-list', 'paragraph']);
        expect(outline(muya)).toEqual(['paragraph.content:a', 'paragraph.content:tail']);
        settledState(muya);
    });

    it('removes the quote a fully selected table leaves empty (#5405)', () => {
        const muya = bootMuya('- a\n\n> | h |\n> | --- |\n> | 1 |\n\ntail\n');

        cut(muya, findText(muya, 'a'), 1, findText(muya, '1'), 1);

        expect(topLevelNames(muya)).toEqual(['bullet-list', 'paragraph']);
        settledState(muya);
    });

    it('shows the emptied cells as empty (#5398)', () => {
        const muya = bootMuya('- a\n\n| h |\n| --- |\n| 1 |\n\ntail\n');

        cut(muya, findText(muya, 'a'), 1, findText(muya, '1'), 0);

        const cells = contentBlocks(muya).filter(block => block.blockName === 'table.cell.content');
        expect(cells.map(cell => cell.text)).toEqual(['', '1']);
        expect(cells.map(cell => cell.domNode!.textContent)).toEqual(['', '1']);
        settledState(muya);
    });

    it('shows the cells a cut inside one table empties as empty (#5398)', () => {
        const muya = bootMuya('| a1 | b1 |\n| --- | --- |\n| c1 | d1 |\n');

        // Both ends in one table: the end cell's tail joins the start cell and
        // the spanned cells are emptied, as before.
        cut(muya, findText(muya, 'a1'), 1, findText(muya, 'd1'), 1);

        const cells = contentBlocks(muya).filter(block => block.blockName === 'table.cell.content');
        expect(cells.map(cell => cell.text)).toEqual(['a1', '', '', '']);
        expect(cells.map(cell => cell.domNode!.textContent)).toEqual(['a1', '', '', '']);
        settledState(muya);
    });

    it('removes a table the selection passes over', () => {
        const muya = bootMuya('- a\n\n| h |\n| --- |\n| 1 |\n\ntail\n');

        cut(muya, findText(muya, 'a'), 1, findText(muya, 'tail'), 1);

        expect(topLevelNames(muya)).toEqual(['bullet-list']);
        expect(outline(muya)).toEqual(['paragraph.content:aail']);
        settledState(muya);
    });
});

describe('selection from a language line into its own code (#4903, #5148)', () => {
    it('cutting it keeps the blocks after the code block in the json state', () => {
        const muya = bootMuya('```js\nconst x = 1\n```\n\nhello world\n');
        stubSelection(muya, findContent(muya, 'language-input'), 1, findContent(muya, 'codeblock.content'), 3);

        muya.editor.clipboard.cutHandler();
        expectDocument(muya, 'jst x = 1\n\nhello world\n');
    });

    it('cutting it when the code block is the last block does not break the json flush', () => {
        const muya = bootMuya('intro\n\n```js\nconst x = 1\n```\n');
        stubSelection(muya, findContent(muya, 'language-input'), 1, findContent(muya, 'codeblock.content'), 3);

        muya.editor.clipboard.cutHandler();

        expectDocument(muya, 'intro\n\njst x = 1\n');
    });

    it('pasting over it replaces the selection and keeps the json state in sync', async () => {
        const muya = bootMuya('```js\nconst x = 1\n```\n\nhello world\n');
        stubSelection(muya, findContent(muya, 'language-input'), 1, findContent(muya, 'codeblock.content'), 3);

        // Paste needs to see the collapsed caret that the cut put in place.
        const { clipboard, selection } = muya.editor;
        const original = clipboard.cutHandler.bind(clipboard);
        clipboard.cutHandler = () => {
            original();
            delete (selection as Partial<typeof selection>).getSelection;
        };
        await clipboard.pasteHandler(pasteEvent('python'), 'python', '');
        expectDocument(muya, 'jpythonst x = 1\n\nhello world\n');
    });
});
