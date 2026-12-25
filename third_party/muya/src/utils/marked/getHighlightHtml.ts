import type { ILexOption } from './types';
import { transformFootnotes } from '../../state/transformFootnotes';
import { Marked } from 'marked';
import { markedHighlight } from 'marked-highlight';
import Prism from 'prismjs';
import { languageId } from '../prism/languageIds';
import emojiExtension from './extensions/emoji';
import fancyListsHtmlExtension from './extensions/fancyListsHtml';
import footnoteExtension from './extensions/footnote';
import githubAlertsExtension from './extensions/githubAlerts';
import inlineDelimitersExtension from './extensions/inlineDelimiters';
import inlineDiffExtension from './extensions/inlineDiff';
import mathExtension from './extensions/math';
import multilineBlockquoteExtension from './extensions/multilineBlockquote';
import superSubScriptExtension from './extensions/superSubscript';
import fm, { frontMatterRender } from './frontMatter';
import { DEFAULT_OPTIONS } from './options';
import walkTokens from './walkTokens';

const DIAGRAM_TYPE = [
    'mermaid',
    'plantuml',
    'vega-lite',
    'flowchart',
    'sequence',
];

function highlight(code: string, lang: string) {
    // Language may be undefined (GH#591)
    if (!lang)
        return code;

    if (DIAGRAM_TYPE.includes(lang))
        return code;

    const id = languageId(lang);
    if (!id || !Prism.languages[id])
        return code;
    return Prism.highlight(code, Prism.languages[id], id);
}

export interface IHighlightHtmlOptions {
    /**
     * Replace `\n` INSIDE markdown TEXT tokens with this sentinel string
     * (#3676, #4951). The DOM-stage export pass converts authored soft
     * breaks to `<br>` but must leave raw-HTML formatting whitespace
     * alone — and after parsing, the two are indistinguishable in the
     * DOM. The token layer contributes the one bit only it knows ("this
     * newline is markdown text, not raw HTML"), and it marks the SAFE
     * side of that line. The guarantee has two distinct legs:
     *
     * - BY CONSTRUCTION: text-token content is escaped text, so it can
     *   never originate tag syntax or comment data — raw HTML flows
     *   through marked, DOMPurify and the HTML parser byte-identical to
     *   a sentinel-free render.
     * - BY SINK INVENTORY: a text token's DESTINATION is not guaranteed
     *   to be a DOM Text node. Marked's image renderer writes label
     *   text tokens into the `alt` ATTRIBUTE — the one such sink in the
     *   core renderers — so the hook explicitly exempts image-label
     *   subtrees. Deleting that exemption re-leaks the sentinel into
     *   `alt`; the "escaped text" argument alone does NOT cover it.
     *
     * (The inverse marking — sentinels INSIDE raw HTML tokens — rewrote
     * markup text and died three ways at once: it corrupted multiline
     * tags, leaked into comment data, and let sanitized-inert URI values
     * re-materialize as dangerous ones after DOMPurify.) Export-only:
     * the editor and the conformance renderer never pass it, so their
     * output stays spec-canonical.
     */
    softBreakSentinel?: string;
    /** Identify one Markdown heading across sanitization, excluding raw HTML headings. */
    targetHeading?: { index: number; marker: string };
}

export function getHighlightHtml(
    src: string,
    options: ILexOption = {},
    { softBreakSentinel, targetHeading }: IHighlightHtmlOptions = {},
) {
    options = Object.assign({}, DEFAULT_OPTIONS, options);
    const { footnote, frontMatter, superSubScript }
        = options;

    // Build a fresh Marked instance per call. `Marked.use({ walkTokens })`
    // chains rather than replaces, so reusing a module-level singleton would
    // cause walkTokens to fire N times after N invocations and corrupt token
    // state (e.g. wiping `lang` on subsequent runs).
    const marked = new Marked(inlineDelimitersExtension(options.cjkEmphasis, options.highlightSyntax, options.fancyLists));
    if (targetHeading) {
        const { index, marker } = targetHeading;
        let current = 0;
        marked.use({
            walkTokens(token) {
                if (token.type === 'heading' && current++ === index)
                    token.tokens?.unshift({ type: 'text', raw: marker, text: marker });
            },
        });
    }
    else {
        marked.use(markedHighlight({ highlight }));
    }

    marked.use({
        walkTokens: walkTokens(options),
    });

    marked.use(emojiExtension({ isRenderEmoji: true }));

    marked.use(mathExtension(options, true));
    marked.use(multilineBlockquoteExtension(options.multilineBlockquote === true));
    if (options.githubAlerts)
        marked.use(githubAlertsExtension());

    if (softBreakSentinel) {
        // Text tokens inside an image LABEL are the one place a text
        // token does not become a DOM Text node: marked renders the
        // label into the `alt` attribute, which no text-node pass can
        // ever visit — a sentinel there would leak into the export
        // verbatim. Marked walks parents before children, so tagging the
        // image's subtree at the image token keeps its descendants
        // unmarked (and the alt newline keeps marked's own behavior).
        const imageLabelTokens = new WeakSet<object>();
        const tagImageLabel = (token: { tokens?: object[] }) => {
            for (const child of token.tokens ?? []) {
                imageLabelTokens.add(child);
                tagImageLabel(child);
            }
        };

        marked.use({
            // Mark soft breaks where they live: leaf `text` tokens. Raw
            // `html` tokens, code, codespans, and every extension token
            // keep their own types, so nothing but escaped markdown text
            // is ever touched. (The renderer escapes token.text — the
            // sentinel is alphanumeric-plus-hyphen, so escaping preserves
            // it.) This instance is per-call, so the closure over this
            // render's sentinel cannot chain into the next render.
            walkTokens(token) {
                if (token.type === 'image') {
                    tagImageLabel(token);
                    return;
                }
                if (
                    token.type === 'text'
                    && !imageLabelTokens.has(token)
                    && token.text.includes('\n')
                ) {
                    token.text = token.text.replace(/\n/g, softBreakSentinel);
                }
            },
        });
    }

    if (options.inlineDiff)
        marked.use(inlineDiffExtension());

    if (superSubScript)
        marked.use(superSubScriptExtension());

    const definitions = footnote ? new Map<string, string>() : undefined;
    if (definitions)
        marked.use(footnoteExtension(definitions));

    if (options.fancyLists)
        marked.use(fancyListsHtmlExtension());

    let html = '';

    if (frontMatter) {
        const { token, src: newSrc } = fm(src);
        if (token) {
            html = frontMatterRender(token);
            src = newSrc;
        }
    }

    html += marked.parse(src);

    return definitions ? transformFootnotes(html, definitions) : html;
}
