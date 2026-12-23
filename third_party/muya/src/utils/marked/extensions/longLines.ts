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

// Unescaped destinations can be consumed in a single run. Leave escapes
// and balanced parentheses to the original alternatives.
const link = new RegExp(inline.gfm.link.source.replace(
    '(<(?:',
    '(<[^\\n<>\\\\]+>|(?!<)[^\\x00-\\x20\\\\()]+|<(?:',
), inline.gfm.link.flags);

// The emphasis pass masks link destinations before tokenizing them.
const simpleLink = /\[[^[\]`]*\]\([^\\()]*\)/;

export function createLexer(options: MarkedOptions = {}) {
    const lexer = new Lexer(options);
    const { rules } = lexer.options.tokenizer!;
    // Marked shares the grammar between lexers. Only change our local copy.
    rules.block = { ...rules.block, lheading, lheadingAfterDef };
    const mask = rules.inline.blockSkip;
    const blockSkip = new RegExp(simpleLink.source + '|' + mask.source, mask.flags);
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
