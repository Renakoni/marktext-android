import type { MarkedExtension, MarkedOptions } from 'marked';
import { Lexer } from 'marked';

// Marked 18.4.1 repeats an alternation per character in Setext headings
// and link destinations. A single embedded image can exhaust V8's regexp
// stack. Keep its interruption rules, captures and token construction.
function byLine(rule: RegExp) {
    return new RegExp(rule.source
        .replace('((?:.|\\n(?!', '(.+(?:\\n(?!')
        .replace('))+?)\\n', ').+)*?)\\n'), rule.flags);
}

const { block, inline } = Lexer.rules;
const lheading = byLine(block.gfm.lheading);
const lheadingAfterDef = byLine(block.gfm.lheadingAfterDef);

// In both the emphasis mask and link tokenizer, consume each run of ordinary
// destination characters together. The lookahead prevents splitting the run
// during backtracking, including when a closing parenthesis is still missing.
function byRun(rule: RegExp, ...classes: RegExp[]) {
    let source = rule.source;
    for (const { source: chars } of classes)
        source = source.split(chars).join(`${chars}+(?!${chars})`);
    return new RegExp(source, rule.flags);
}

const link = byRun(inline.gfm.link, /[^ \t\n\x00-\x1f\\()]/, /[^\n<>\\]/);
const blockSkip = byRun(inline.gfm.blockSkip, /[^\\\(\)]/);

export function createLexer(options: MarkedOptions = {}) {
    const lexer = new Lexer(options);
    const { rules } = lexer.options.tokenizer!;
    // Marked shares the grammar between lexers. Only change our local copy.
    rules.block = { ...rules.block, lheading, lheadingAfterDef };
    rules.inline = { ...rules.inline, link, blockSkip };
    return lexer;
}

export const longLines: MarkedExtension = {
    hooks: {
        provideLexer() {
            return (src, options) => createLexer(options).lex(src);
        },
    },
};
