// @vitest-environment happy-dom

import type Content from '../../block/base/content';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Muya } from '../../muya';

let muya: Muya;

beforeEach(() => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    muya = new Muya(host, { markdown: 'apple apricot apple\n\nbanana apple\n\nlast apple\n' });
    muya.init();
});

afterEach(() => {
    muya.destroy();
    muya.domNode.remove();
    document.getSelection()?.removeAllRanges();
});

function blocks(): Content[] {
    const result: Content[] = [];
    muya.editor.scrollPage!.depthFirstTraverse((node) => {
        if (node.isContent())
            result.push(node);
    });
    return result;
}

describe('reading text and source ranges', () => {
    it('preserves the find field and its input selection during reading navigation', () => {
        muya.setReadOnly(true);
        const input = document.createElement('input');
        document.body.appendChild(input);
        try {
            input.value = 'apple';
            input.focus();
            input.setSelectionRange(2, 3);
            muya.search('apple', { selectHighlight: true });
            muya.find('next');
            expect(document.activeElement).toBe(input);
            expect([input.selectionStart, input.selectionEnd]).toEqual([2, 3]);
        }
        finally {
            input.remove();
        }
    });

    it('tracks rendered soft breaks when the display preference changes', () => {
        muya.setContent('before\nafter');
        muya.setReadOnly(true);
        muya.setOptions({ renderSoftBreakAsSpace: false });
        const state = muya.search('before after');
        expect(state.matches).toHaveLength(0);
        muya.setOptions({ renderSoftBreakAsSpace: true });
        expect(state.matches).toHaveLength(1);
        expect(muya.getMarkdown().trim()).toBe('before\nafter');
    });

    it('refreshes matches when toggling views and never replaces rendered text', () => {
        muya.setContent('hello **world**');
        const state = muya.search('hello world');
        expect(state.matches).toHaveLength(0);
        muya.setReadOnly(true);
        expect(state.matches).toHaveLength(1);
        state.replace('different');
        expect(muya.getMarkdown().trim()).toBe('hello **world**');
        muya.setReadOnly(false);
        expect(state.matches).toHaveLength(0);
    });

    it.each([
        ['hello **world**', 'hello world', 'hello **world'],
        ['[example](https://needle.test)', 'needle', null],
        ['a$x$b', 'ab', null],
        ['a![alt](diagram.png)b', 'ab', null],
        ['A :missing: B', ':missing:', ':missing:'],
        ['a<br>b', 'ab', null],
        ['a<br>b', 'a\nb', 'a<br>b'],
        ['R&amp;D', 'RD', null],
        ['R&#38;D', 'R&D', 'R&#38;D'],
        ['A&#x1F600;B', '😀', '&#x1F600;'],
        ['A :smile: B', '😄', ':smile:'],
        ['a<ruby>字<rt>zi</rt></ruby>b', 'ab', null],
        ['a<span>preview</span>b', 'ab', null],
        ['a<span>preview</span>b', 'preview', null],
        ['<div>preview</div>', 'preview', null],
        ['Above\n\n---\n\nBelow', '---', null],
        ['```js title=needle\nneedle\n```', 'needle', 'needle'],
    ])('maps %j looking for %j to %j', (source, query, expected) => {
        muya.setContent(source!);
        muya.setReadOnly(true);
        const { matches } = muya.search(query!, { selectHighlight: false });
        expect(matches.map(({ block, start, end }) => block.text.slice(start, end))).toEqual(expected === null ? [] : [expected]);
        if (expected !== null) {
            const [{ block, start, end }] = matches;
            block.setCursor(start, end);
            expect(muya.getSearchSelection()).toBe(query);
        }
    });

    it('does not prefill Find with text joined across a ruby preview', () => {
        const source = 'left<ruby>字<rt>zi</rt></ruby>right';
        muya.setContent(source);
        muya.setReadOnly(true);
        blocks()[0].setCursor(0, source.length);
        expect(muya.getSearchSelection()).toBe('');
    });

    it('counts multiple regex hits within one decoded entity as a single range', () => {
        muya.setContent('&fjlig; and &fjlig;');
        muya.setReadOnly(true);
        const { matches } = muya.search('[fj]', { isRegexp: true });
        expect(matches.map(({ start, end }) => [start, end])).toEqual([[0, 7], [12, 19]]);
    });

    it('matches a heading from its first authored character', () => {
        muya.setContent('# Needle');
        muya.setReadOnly(true);
        expect(muya.search('^Needle', { isRegexp: true }).matches).toHaveLength(1);
    });

    it.each(['$x$', '![alt](diagram.png)'])('keeps %s from creating regex anchors within a paragraph', (object) => {
        muya.setContent(`A${object}beta\n\nbeta control\n\ncontrol A\n\n${object}beta${object}`);
        muya.setReadOnly(true);
        const matches = (query: string) => {
            const result = muya.search(query, { isRegexp: true, isCaseSensitive: true });
            return result.matches.map(hit => hit.block.text.slice(hit.start, hit.end));
        };
        expect.soft(matches('^beta')).toEqual(['beta']);
        expect.soft(matches('A$')).toEqual(['A']);
        expect.soft(matches('^beta$')).toEqual([]);
        expect.soft(matches('^A|beta$')).toEqual(['A', 'beta']);
        expect.soft(matches('^beta|ta')).toEqual(['ta', 'beta', 'ta']);
        expect.soft(matches('A.*beta')).toEqual([]);
    });

    it('preserves escaped anchors and character classes next to a formula', () => {
        muya.setContent('A$x$`^$z`$y$B');
        muya.setReadOnly(true);
        for (const pattern of [String.raw`\^\$`, '[$^]{2}', '[^z]{2}'])
            expect(muya.search(pattern, { isRegexp: true }).matches.map(hit => hit.match)).toEqual(['^$']);
    });

    it('evaluates regular expressions on the same text that is highlighted', () => {
        muya.setContent('Hello **world**.\n\nHello world!');
        muya.setReadOnly(true);
        const { matches } = muya.search('^Hello .*world\\.$', { isRegexp: true });
        expect(matches.map(hit => hit.match)).toEqual(['Hello world.']);
        expect(muya.domNode.querySelector('strong .mu-highlight')?.textContent).toBe('world');
    });
});
