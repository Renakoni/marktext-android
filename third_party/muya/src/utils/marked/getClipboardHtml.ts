import type { ILexOption } from './types';
import { Marked } from 'marked';
import { EXPORT_DOMPURIFY_CONFIG } from '../../config';
import { unmarkReferences } from '../../state/transformFootnotes';
import { sanitize } from '../index';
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

export function getClipBoardHtml(src: string, options: ILexOption = {}) {
    options = Object.assign({}, DEFAULT_OPTIONS, options);
    const { footnote, frontMatter, superSubScript }
        = options;
    let html = '';

    // Use a fresh Marked instance per call to avoid polluting the global
    // `marked` singleton — `.use({ walkTokens })` chains rather than replaces,
    // and the global is shared with anything else in the bundle that imports
    // `marked`.
    const marked = new Marked(inlineDelimitersExtension(options.cjkEmphasis, options.highlightSyntax, options.fancyLists));

    marked.use({
        walkTokens: walkTokens(options),
    });

    marked.use(mathExtension(options));
    marked.use(multilineBlockquoteExtension(options.multilineBlockquote === true));
    if (options.githubAlerts)
        marked.use(githubAlertsExtension());

    if (options.inlineDiff)
        marked.use(inlineDiffExtension());

    if (superSubScript)
        marked.use(superSubScriptExtension());

    if (footnote)
        marked.use(footnoteExtension());

    if (options.fancyLists)
        marked.use(fancyListsHtmlExtension());

    if (frontMatter) {
        const { token, src: newSrc } = fm(src);
        if (token) {
            html = frontMatterRender(token);
            src = newSrc;
        }
    }

    html += marked.parse(src);

    // A selection may omit the definition or the reference. Preserve both
    // independently instead of numbering notes across a partial document.
    return footnote ? unmarkReferences(html) : html;
}

export function getSanitizeClipboardHtml(src: string, options: ILexOption = {}) {
    const html = getClipBoardHtml(src, options);

    return sanitize(html, EXPORT_DOMPURIFY_CONFIG, false) as string;
}
