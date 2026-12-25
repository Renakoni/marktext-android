import type { Token } from 'marked';
import type { ILexOption } from '../types';
import katex from 'katex';
import { isDisplayMarker, matchInlineMath } from '../../../inlineRenderer/rules';
import { escapeHTML } from '../../index';
import 'katex/dist/contrib/mhchem.mjs';

export interface IMathToken {
    type: 'inlineMath' | 'multiplemath';
    raw: string;
    text: string;
    displayMode: boolean;
    marker?: string;
    mathStyle?: '' | 'gfm';
}

const blockRule = /^(\${1,2})\n((?:\\[\s\S]|[^\\])+?)\n\1[ \t]*(?:\n|$)/;

export default function mathExtension(options: ILexOption, useKatexRender = false) {
    const extensions = [];
    if (options.texMathDollars || options.texMathGfm || options.texMathSingleBackslash || options.texMathDoubleBackslash)
        extensions.push(inlineKatex(createRenderer(useKatexRender, false), options));
    if (options.texMathDollars || options.texMathGfm) {
        // walkTokens also emits multiplemath for GFM fences. Keep the renderer
        // even when only fenced math is enabled.
        const renderer = createRenderer(useKatexRender, true);
        extensions.push(blockKatex(renderer, !!options.texMathDollars));
    }
    return { extensions, walkTokens: markDisplayMath };
}

function isDisplayMathSpan(token: Token): token is Token & IMathToken {
    return token.type === 'inlineMath' && isDisplayMarker(token.marker);
}

// Tight list items hold a block-level text token instead of a paragraph.
function markDisplayMath(token: Token) {
    const children = token.type === 'paragraph' || token.type === 'text' ? token.tokens : undefined;
    if (!children?.every(child =>
        isDisplayMathSpan(child)
        || child.type === 'br'
        || (child.type === 'text' && child.raw.trim() === ''),
    ))
        return;

    for (const child of children) {
        if (isDisplayMathSpan(child))
            child.displayMode = true;
    }
}

function createRenderer(useKatexRender: boolean, newlineAfter: boolean) {
    return (token: IMathToken) => {
        const { type, text, displayMode, mathStyle } = token;
        if (useKatexRender) {
            return (
                katex.renderToString(text, {
                    throwOnError: false,
                    displayMode,
                }) + (newlineAfter ? '\n' : '')
            );
        }
        else {
            return type === 'inlineMath'
                ? escapeHTML(token.raw)
                : `<pre class="multiple-math" data-math-style="${mathStyle}">${escapeHTML(text)}</pre>\n`;
        }
    };
}

function inlineKatex(renderer: (token: IMathToken) => string, options: ILexOption) {
    return {
        name: 'inlineMath',
        level: 'inline' as const,
        start(src: string) {
            // Backslashes already stop Marked's text rule for CommonMark escapes.
            // Dollar signs need their own boundary, including after a price.
            if (options.texMathDollars || options.texMathGfm) {
                for (let i = src.indexOf('$'); i !== -1; i = src.indexOf('$', i + 1)) {
                    if (matchInlineMath(src.slice(i), options))
                        return i;
                }
            }
        },
        tokenizer(src: string) {
            const match = matchInlineMath(src, options);
            if (match) {
                return {
                    type: 'inlineMath',
                    raw: match[0],
                    text: match[2].trim(),
                    marker: match[1],
                    displayMode: false,
                };
            }
        },
        renderer,
    };
}

function blockKatex(renderer: (token: IMathToken) => string, dollars: boolean) {
    return {
        name: 'multiplemath',
        level: 'block' as const,
        start(src: string) {
            return dollars ? src.indexOf('\n$') : undefined;
        },
        tokenizer(src: string) {
            const match = dollars && src.match(blockRule);
            if (match) {
                return {
                    type: 'multiplemath',
                    raw: match[0],
                    text: match[2].trim(),
                    displayMode: match[1] === '$$',
                    mathStyle: '',
                };
            }
        },
        renderer,
    };
}
