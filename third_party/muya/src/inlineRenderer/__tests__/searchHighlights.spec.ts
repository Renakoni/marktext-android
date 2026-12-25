// @vitest-environment happy-dom

import type { TextToken, Token } from '../types';
import { expect, it } from 'vitest';
import { applySearchHighlights } from '../searchHighlights';

it('highlights nested markers and their leaf without recursive descent', () => {
    const leaf: TextToken = {
        type: 'text', content: 'x', raw: 'x', parent: [], range: { start: 5000, end: 5001 },
    };
    let tree: Token[] = [leaf];
    for (let i = 1; i <= 5000; i++) {
        const parent: Token[] = [];
        parent.push({
            type: 'em', marker: '*', backlash: '', raw: '', children: tree,
            parent, range: { start: 5000 - i, end: 5001 + i },
        });
        tree = parent;
    }
    const match = { start: 4999, end: 5001, active: true };
    applySearchHighlights(tree, [match]);
    expect(tree[0].highlights).toEqual([match]);
    expect(leaf.highlights).toEqual([{ ...match, start: 5000 }]);
});
