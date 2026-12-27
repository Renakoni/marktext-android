import { Marked } from 'marked';
import { createLexer } from './extensions/longLines';
import mathExtension from './extensions/math';
import getFrontMatterInfo from './frontMatter';
import { walkTokensLinear } from './lexBlock';
import { DEFAULT_OPTIONS } from './options';

/** UTF-16 offsets into the original document, including CRLFs and list prefixes. */
export function managedImageRanges(markdown: string, onExternalImage?: () => void) {
    // Marked strips block prefixes and resolves reference definitions. Tag
    // candidate destinations in a temporary copy so identical URLs in examples,
    // plain links or code can never be substituted for the actual image.
    const tagged = markdown.replace(/marktext-image:\/\/(?:local|android)\//gi,
        (prefix, start: number) => `${prefix}${start}-`);
    const ranges = new Map<number, number>();
    function add(src: string) {
        const match = /^(marktext-image:\/\/(?:local|android)\/)(\d+)-(.+)$/i.exec(src);
        if (!match) {
            if (!/^data:image\//i.test(src))
                onExternalImage?.();
            return;
        }
        const start = Number(match[2]);
        const original = match[1] + match[3];
        if (markdown.startsWith(original, start))
            ranges.set(start, start + original.length);
        else
            onExternalImage?.();
    }

    const marked = new Marked(mathExtension(DEFAULT_OPTIONS));
    const { src } = getFrontMatterInfo(tagged.replace(/\r\n?/g, '\n'));
    const tokens = createLexer(marked.defaults).lex(src);
    walkTokensLinear(tokens, (token) => {
        if (token.type === 'image') {
            add(token.href);
            // Children describe alt text, including any literal image syntax in it.
            token.tokens = [];
        }
        else if (token.type === 'html' && !('inRawBlock' in token && token.inRawBlock) && /<img\b/i.test(token.raw)) {
            // An inert template reads attributes without loading any images.
            const template = document.createElement('template');
            template.innerHTML = token.raw;
            for (const image of template.content.querySelectorAll('img[src]')) {
                if (!image.closest('pre, code, kbd'))
                    add(image.getAttribute('src')!);
            }
        }
    });
    return Array.from(ranges, ([start, end]) => ({ start, end })).sort((a, b) => a.start - b.start);
}
