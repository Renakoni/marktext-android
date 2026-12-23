import type { MarkedOptions } from 'marked';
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
// Marked 18.4.1 only permits spaces at definition separators. Adjust
// its grammar once, leaving the original Markdown and title tabs intact.
const def = new RegExp(block.normal.def.source.replace(/ (?=[*+])/g, '[ \\t]'), block.normal.def.flags);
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
    if (lexer.options.pedantic)
        return lexer;
    const { rules } = lexer.options.tokenizer!;
    // Marked shares the grammar between lexers. Only change our local copy.
    if (lexer.options.gfm === false) {
        rules.block = { ...rules.block, def };
        return lexer;
    }
    rules.block = { ...rules.block, def, lheading, lheadingAfterDef };
    rules.inline = { ...rules.inline, link, blockSkip };
    return lexer;
}
