// @vitest-environment happy-dom

import type Content from '../../../base/content';
import type CodeBlock from '../../../commonMark/codeBlock';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CLASS_NAMES } from '../../../../config';
import { Muya } from '../../../../muya';

let editor: Muya;

beforeEach(() => {
    vi.stubGlobal('MUYA_VERSION', 'test');
});

afterEach(() => {
    editor.destroy();
    document.getSelection()?.removeAllRanges();
    vi.unstubAllGlobals();
});

function bootMuya(markdown: string) {
    const host = document.createElement('div');
    document.body.appendChild(host);
    editor = new Muya(host, { markdown, trimUnnecessaryCodeBlockEmptyLines: false });
    editor.init();
    return editor;
}

function codeBlockOf(muya: Muya) {
    return muya.editor.scrollPage!.children.head as CodeBlock;
}

function codeContent(muya: Muya) {
    return codeBlockOf(muya).lastContentInDescendant()!;
}

function codeContentWithCaret(text: string, offset: number) {
    const muya = bootMuya('```\nhello\n```\n');
    const content = codeContent(muya);
    content.text = text;
    content.setCursor(offset, offset, true);
    return { muya, content };
}

function pressArrow(content: Content, key: 'ArrowUp' | 'ArrowDown'): KeyboardEvent {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    content.arrowHandler(event);
    return event;
}

describe('codeBlockContent.arrowHandler', () => {
    it('can leave the block upwards from its first blank row', () => {
        const { content } = codeContentWithCaret('\nworld', 0);
        expect(pressArrow(content, 'ArrowUp').defaultPrevented).toBe(true);
    });

    it('leaves ArrowUp on the empty last line to the browser', () => {
        const { muya, content } = codeContentWithCaret('hello\nworld\n', 12);

        expect(pressArrow(content, 'ArrowUp').defaultPrevented).toBe(false);
        expect(muya.editor.activeContentBlock).toBe(content);
    });

    it('leaves ArrowDown on an empty middle line to the browser', () => {
        const { muya, content } = codeContentWithCaret('hello\n\nworld', 6);

        expect(pressArrow(content, 'ArrowDown').defaultPrevented).toBe(false);
        expect(muya.editor.activeContentBlock).toBe(content);
    });

    it('still handles ArrowUp on the first line', () => {
        const { content } = codeContentWithCaret('hello\nworld', 3);

        expect(pressArrow(content, 'ArrowUp').defaultPrevented).toBe(true);
    });

    it('still handles ArrowDown on the last line', () => {
        const { content } = codeContentWithCaret('hello\nworld', 11);

        expect(pressArrow(content, 'ArrowDown').defaultPrevented).toBe(true);
    });
});

function trailingBreak(content: Content): Element | null {
    return content.domNode!.querySelector(`:scope > .${CLASS_NAMES.MU_TRAILING_BREAK}`);
}

describe('codeBlockContent trailing newline', () => {
    it('ends the rendered code with a line break when the text ends with a newline', () => {
        const content = codeContent(bootMuya('```\nhello\n```\n'));
        content.text = 'hello\n\n';
        content.update();

        const lineBreak = trailingBreak(content);
        expect(lineBreak).not.toBeNull();
        expect(content.domNode!.lastChild).toBe(lineBreak);
        expect(lineBreak!.innerHTML).toBe('<br>');
        expect(content.domNode!.textContent).toBe('hello\n\n');
    });

    it('renders no trailing line break when the text does not end with a newline', () => {
        const content = codeContent(bootMuya('```\nhello\n```\n'));
        content.text = 'hello\nworld';
        content.update();

        expect(trailingBreak(content)).toBeNull();
        expect(content.domNode!.innerHTML).toBe('hello\nworld');
    });

    it('keeps the trailing line break on a syntax-highlighted block', () => {
        const content = codeContent(bootMuya('```js\nconst a = 1\n```\n'));
        content.text = 'const a = 1\n';
        content.update();

        expect(content.domNode!.querySelector('.token')).not.toBeNull();
        expect(content.domNode!.lastChild).toBe(trailingBreak(content));
        expect(content.domNode!.textContent).toBe('const a = 1\n');
    });

    it('seeds the IME composition anchor in front of the trailing line break', () => {
        const content = codeContent(bootMuya('```\nhello\n```\n'));
        content.text = 'hello\n\n';
        content.setCursor(7, 7, true);

        content.composeHandler(new CompositionEvent('compositionstart', { data: '' }));

        const lineBreak = trailingBreak(content)!;
        expect(content.domNode!.lastChild).toBe(lineBreak);
        expect(lineBreak.previousSibling?.nodeType).toBe(Node.TEXT_NODE);
        expect(lineBreak.previousSibling?.textContent).toBe(String.fromCharCode(0x200B));
    });
});

describe('codeBlockContent render idempotence', () => {
    it('preserves the same text node for quoted text with HTML characters', () => {
        const content = codeContent(bootMuya('```\n"<x>" & \'ok\'\n```\n'));
        const before = content.domNode!.firstChild;
        content.update();
        expect(content.domNode!.firstChild).toBe(before);
    });

    it('keeps the existing text node when the rendered output is unchanged', () => {
        const content = codeContent(bootMuya('```\nて\n```\n'));
        const before = content.domNode!.firstChild;
        expect(before!.nodeType).toBe(Node.TEXT_NODE);

        content.update();

        expect(content.domNode!.firstChild).toBe(before);
    });

    it('still replaces the DOM when the text changed', () => {
        const content = codeContent(bootMuya('```\nて\n```\n'));
        const before = content.domNode!.firstChild;

        content.text = 'てす';
        content.update();

        expect(content.domNode!.firstChild).not.toBe(before);
        expect(content.domNode!.textContent).toBe('てす');
    });

    it('is idempotent for a block whose text ends in a newline', () => {
        const content = codeContent(bootMuya('```\nて\n\n```\n'));
        expect(content.text.endsWith('\n')).toBe(true);
        const before = [...content.domNode!.childNodes];
        expect(before.length).toBeGreaterThan(1);

        content.update();

        const after = [...content.domNode!.childNodes];
        expect(after).toHaveLength(before.length);
        after.forEach((node, i) => expect(node).toBe(before[i]));
    });

    it('re-renders when highlights are added and when they are cleared', () => {
        const content = codeContent(bootMuya('```\nfoo\n```\n'));
        const highlight = [{ start: 0, end: 3, active: true }];

        content.update(undefined, highlight);
        expect(content.domNode!.querySelector('.mu-highlight')).not.toBeNull();

        content.update();
        expect(content.domNode!.querySelector('.mu-highlight')).toBeNull();
    });
});

function tokenCount(muya: Muya): number {
    return muya.domNode.querySelectorAll('.mu-codeblock-content span.token').length;
}

async function settle(): Promise<void> {
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
}

const JS_FENCE = '```js\nconst x = 1\n```\n';

describe('code block re-render on language change (#5515)', () => {
    it.each([[5, 5], [7, 2]])('preserves the live selection (%i, %i) when highlighting arrives', async (anchor, focus) => {
        const muya = bootMuya('```\nconst x = 1\n```\n');
        const content = codeContent(muya);
        content.domNode!.focus();
        content.setCursor(anchor, focus);
        codeBlockOf(muya).lang = 'js';
        await settle();

        expect(tokenCount(muya)).toBeGreaterThan(0);
        const selection = content.getCursor();
        expect(selection?.anchor.offset).toBe(anchor);
        expect(selection?.focus.offset).toBe(focus);
    });

    it('lets the IME commit its text before repainting the code', async () => {
        const muya = bootMuya('```\nconst x = 1\n```\n');
        const content = codeContent(muya);
        content.setCursor(6, 6);
        content.composeHandler(new CompositionEvent('compositionstart'));
        const pending = 'const 中文x = 1';
        content.domNode!.textContent = pending;
        document.getSelection()!.collapse(content.domNode!.firstChild, 8);
        codeBlockOf(muya).lang = 'js';
        await settle();

        expect(content.domNode!.textContent).toBe(pending);
        content.composeHandler(new CompositionEvent('compositionend'));
        expect(content.text).toBe(pending);
        expect(tokenCount(muya)).toBeGreaterThan(0);
        expect(content.getCursor()?.anchor.offset).toBe(8);
    });

    it('preserves a language cleared before the first frame', async () => {
        const muya = bootMuya(JS_FENCE);
        const block = codeBlockOf(muya);
        block.lang = '';
        await settle();
        expect(block.lang).toBe('');
        expect(tokenCount(muya)).toBe(0);
    });

    it('highlights to begin with', async () => {
        const muya = bootMuya(JS_FENCE);
        await settle();

        expect(tokenCount(muya)).toBeGreaterThan(0);
    });

    it('drops the highlighting when the language is cleared', async () => {
        const muya = bootMuya(JS_FENCE);
        await settle();
        expect(tokenCount(muya)).toBeGreaterThan(0);

        codeBlockOf(muya).lang = '';
        await settle();

        expect(tokenCount(muya)).toBe(0);
        expect(muya.domNode.querySelector('.mu-codeblock-content')!.textContent).toBe('const x = 1');
    });

    it('drops the highlighting when the language is unknown to Prism', async () => {
        const muya = bootMuya(JS_FENCE);
        await settle();
        expect(tokenCount(muya)).toBeGreaterThan(0);

        codeBlockOf(muya).lang = 'notalanguage';
        await settle();

        expect(tokenCount(muya)).toBe(0);
    });

    it('does not re-render again while an unknown language is being typed', async () => {
        const muya = bootMuya(JS_FENCE);
        await settle();
        const codeBlock = codeBlockOf(muya);
        const content = codeBlock.lastContentInDescendant()!;
        const update = vi.spyOn(content, 'update');

        for (const prefix of ['n', 'no', 'not', 'nota', 'notal', 'notala']) {
            codeBlock.lang = prefix;
            await settle();
        }

        expect(update).toHaveBeenCalledTimes(1);
        expect(tokenCount(muya)).toBe(0);
    });

    it('does not re-render when the same known language is set again', async () => {
        const muya = bootMuya(JS_FENCE);
        await settle();
        const codeBlock = codeBlockOf(muya);
        const update = vi.spyOn(codeBlock.lastContentInDescendant()!, 'update');

        codeBlock.lang = 'js';
        await settle();

        expect(update).not.toHaveBeenCalled();
        expect(tokenCount(muya)).toBeGreaterThan(0);
    });

    it('still re-highlights when the language changes to another known one', async () => {
        const muya = bootMuya(JS_FENCE);
        await settle();
        const asJs = tokenCount(muya);

        codeBlockOf(muya).lang = 'css';
        await settle();

        expect(tokenCount(muya)).not.toBe(asJs);
    });
});
