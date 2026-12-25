import type { MarkedExtension } from 'marked';
import { matchInlineDiff } from '../../../inlineRenderer/rules';
import { escapeHTML } from '../../index';

const START = /\{[+-]|\[[+-]/;

interface IInlineDiffToken {
    type: 'inlineDiff';
    raw: string;
    marker: string;
    text: string;
}

export default function inlineDiffExtension(): MarkedExtension {
    return {
        extensions: [
            {
                name: 'inlineDiff',
                level: 'inline',
                start(src: string) {
                    const i = src.search(START);
                    return i === -1 ? undefined : i;
                },
                tokenizer(src: string): IInlineDiffToken | undefined {
                    const match = matchInlineDiff(src);
                    if (!match)
                        return;

                    return {
                        type: 'inlineDiff',
                        raw: match[0],
                        marker: match[1],
                        text: match[2],
                    };
                },
                renderer(token) {
                    const { marker, text } = token as IInlineDiffToken;
                    const addition = marker[1] === '+';
                    const tag = addition ? 'ins' : 'del';
                    const variant = addition ? 'addition' : 'deletion';

                    return `<${tag} class="idiff ${variant}">${escapeHTML(text)}</${tag}>`;
                },
            },
        ],
    };
}
