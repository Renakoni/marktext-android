// @vitest-environment happy-dom
import type { IReadingSpan } from '../readingText';
import { expect, it } from 'vitest';
import { h } from '../../utils/snabbdom';
import { vnodeToHTML } from '../../utils/vnodeToHTML';
import { collectReadingSpans, renderedText } from '../readingText';

it('keeps reading spans out of the original VNode and serialized HTML', () => {
    const node = h('span.mu-hide', { dataset: { character: '&' } }, '&amp;');
    const annotated = renderedText(true, '&', 1, 6, node);
    const spans: IReadingSpan[] = [];
    collectReadingSpans(annotated, spans);

    expect(renderedText(false, '&', 1, 6, node)).toBe(node);
    expect(annotated).not.toBe(node);
    expect(node.data).toEqual({ dataset: { character: '&' } });
    expect(vnodeToHTML(annotated)).toBe(vnodeToHTML(node));
    expect(spans).toEqual([{ text: '&', start: 1, end: 6 }]);
});
