import type { ISyntaxRenderOptions, SoftLineBreakToken } from '../types';
import type Renderer from './index';
import { CLASS_NAMES } from '../../config';
import { renderedText } from '../readingText';

export default function softLineBreak(
    this: Renderer,
    { h, token }: ISyntaxRenderOptions & { token: SoftLineBreakToken },
) {
    const { lineBreak, isAtEnd } = token;
    let selector = `span.${CLASS_NAMES.MU_SOFT_LINE_BREAK}`;
    if (isAtEnd)
        selector += `.${CLASS_NAMES.MU_LINE_END}`;

    const bands = this.lineBreakHighlights(h, token, token.range.start, token.range.end);
    const node = h(selector, bands.length ? [...bands, lineBreak] : lineBreak);
    const text = this.reading && this.muya.options.renderSoftBreakAsSpace ? ' ' : lineBreak;
    return [renderedText(this.reading, text, token.range.start, token.range.end, node)];
}
