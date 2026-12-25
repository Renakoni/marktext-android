import type { Token } from 'marked';
import type { IFrontmatterToken, ILexOption, TLexedToken } from './types';
import { Marked } from 'marked';
import compatibleTaskList from './compatibleTaskList';
import fancyListsExtension, { endListItemsAtFancyMarkers } from './extensions/fancyLists';
import footnoteExtension from './extensions/footnote';
import { normalizeGithubAlertTokens } from './extensions/githubAlerts';
import { createLexer } from './extensions/longLines';
import mathExtension from './extensions/math';
import multilineBlockquoteExtension from './extensions/multilineBlockquote';
import fm from './frontMatter';
import { DEFAULT_OPTIONS } from './options';
import { restoreCodeTabs } from './restoreCodeTabs';
import walkTokens from './walkTokens';

/**
 * Depth-first token walk with the same visit order as `Marked.walkTokens`,
 * minus its return-value accumulation: marked's driver `concat`s every
 * callback result into one array, which clones that array once per token —
 * O(tokens²) on large documents (the dominant parse cost in marktext#4887;
 * our callbacks return nothing, so the accumulation is pure waste).
 */
export function walkTokensLinear(
    tokens: Token[],
    callback: (token: Token) => void,
): void {
    for (const token of tokens) {
        callback(token);

        switch (token.type) {
            case 'table': {
                for (const cell of token.header)
                    walkTokensLinear(cell.tokens, callback);
                for (const row of token.rows) {
                    for (const cell of row)
                        walkTokensLinear(cell.tokens, callback);
                }
                break;
            }
            case 'list': {
                walkTokensLinear(token.items, callback);
                break;
            }
            default: {
                if ('tokens' in token && token.tokens)
                    walkTokensLinear(token.tokens, callback);
            }
        }
    }
}

export function lexBlock(
    src: string,
    options: ILexOption = DEFAULT_OPTIONS,
): TLexedToken[] {
    options = Object.assign({}, DEFAULT_OPTIONS, options);
    const { frontMatter, footnote } = options;
    let tokens: (Token | IFrontmatterToken)[] = [];

    // Use a per-call Marked instance so extensions don't bleed across calls.
    // marked.use() on the global singleton would make math / footnote sticky:
    // any consumer that once passed `texMathDollars: true` would get math parsing forever.
    const m = new Marked();

    m.use(mathExtension(options));
    m.use(multilineBlockquoteExtension(options.multilineBlockquote === true));

    if (footnote) {
        m.use(footnoteExtension());
    }

    if (options.fancyLists)
        m.use(fancyListsExtension());

    if (frontMatter) {
        const { token, src: newSrc } = fm(src);
        if (token) {
            tokens.push(token);
            src = newSrc;
        }
    }

    // Pass `m.defaults` to the Lexer so the extensions registered via m.use()
    // are picked up; the no-arg constructor would fall back to global defaults.
    const lexer = createLexer(m.defaults);
    if (options.fancyLists)
        endListItemsAtFancyMarkers(lexer);
    const parsed = lexer.blockTokens(src);
    if (src.includes('\t'))
        restoreCodeTabs(parsed, src);
    tokens = tokens.concat(parsed);
    tokens = compatibleTaskList(tokens as Token[]);
    if (options.githubAlerts)
        normalizeGithubAlertTokens(tokens as Token[], lexer);
    walkTokensLinear(tokens as Token[], walkTokens(options));

    // After walkTokens / compatibleTaskList run, marked's Heading/List/ListItem
    // tokens have been augmented with muya-specific fields (headingStyle,
    // marker, listType, listItemType, bulletMarkerOrDelimiter). The wider
    // TLexedToken union captures that runtime shape.
    return tokens as TLexedToken[];
}
