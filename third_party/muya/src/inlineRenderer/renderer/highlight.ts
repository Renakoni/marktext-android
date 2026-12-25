import type Format from '../../block/base/format';
import type { H, Token } from '../types';
import type Renderer from './index';
import { union } from '../../utils';
import { renderedText } from '../readingText';

// change text to highlight vnode
export default function highlight(
    this: Renderer,
    h: H,
    block: Format,
    rStart: number,
    rEnd: number,
    token: Token,
) {
    const { text } = block;
    const { highlights } = token;
    let result = [];
    const unions = [];
    let pos = rStart;

    if (highlights) {
        for (const light of highlights) {
            const un = union({ start: rStart, end: rEnd }, light);
            if (un)
                unions.push(un);
        }
    }

    if (unions.length) {
        for (const u of unions) {
            const { start, end, active } = u;
            const className = this.getHighlightClassName(!!active);

            if (pos < start)
                result.push(renderedText(this.reading, text.substring(pos, start), pos));

            const value = text.substring(start, end);
            result.push(renderedText(this.reading, value, start, end, h(`span.${className}`, value)));
            pos = end;
        }

        if (pos < rEnd)
            result.push(renderedText(this.reading, text.substring(pos, rEnd), pos));
    }
    else {
        result = [renderedText(this.reading, text.substring(rStart, rEnd), rStart)];
    }

    return result;
}
