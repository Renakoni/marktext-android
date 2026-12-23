// Post-process the marked footnote extension's raw output into the standard
// GFM / pandoc shape: inline numbered `<sup class="footnote-ref">` markers plus
// a bottom `<section class="footnotes">` list with backrefs.
//
// Shared by both export paths — the async `MarkdownToHtml` (styled HTML / PDF /
// print) and the synchronous `renderToStaticHTML` (spec conformance). Must run
// on the raw marked output BEFORE DOMPurify, because the `data-identifier`
// marker the footnote extension emits is stripped by the default export config.

// Inline reference markers, emitted by the same extension's inline rule. The
// extension resolves what is and isn't a reference while the source is still
// tokenisable — escapes, code spans and fenced code are all settled there —
// so this pass only has to number what survived.
const FOOTNOTE_REF_RE = /<span class="footnote-ref" data-identifier="([^"]*)"><\/span>/g;

export function transformFootnotes(html: string, definitions: ReadonlyMap<string, string>): string {
    if (definitions.size === 0)
        return unmarkReferences(html);

    // Number references in reading order. Repeats share one definition.
    const references = new Map<string, { number: number; count: number }>();
    const body = html.replace(FOOTNOTE_REF_RE, (_, id: string) => {
        if (!definitions.has(id))
            return literalReference(id);
        let ref = references.get(id);
        if (!ref) {
            ref = { number: references.size + 1, count: 0 };
            references.set(id, ref);
        }
        const n = ref.number;
        const occurrence = ++ref.count;

        return `<sup class="footnote-ref"><a href="#fn-${n}" id="${refAnchor(n, occurrence)}">${n}</a></sup>`;
    });

    if (references.size === 0)
        return body;

    // The map is already in first-reference order. Omit orphan definitions.
    const items: string[] = [];
    for (const [id, { number, count }] of references) {
        // A note body is not a place references resolve — pandoc has no
        // nested notes — so any marker in there reverts to literal text.
        const inner = unmarkReferences(definitions.get(id)!);
        items.push(`<li id="fn-${number}">${appendBackrefs(inner, number, count)}</li>`);
    }

    const section = `\n<section class="footnotes">\n<ol>\n${items.join('\n')}\n</ol>\n</section>\n`;
    return `${body.trimEnd()}\n${section}`;
}

// Undo the extension's marker, restoring the `[^id]` the author typed. An
// identifier may hold `&`, `<` or `>` (the rule only bars `^`, `[`, `]` and
// whitespace), and it arrives already entity-escaped from the marker's
// attribute. Entities read the same as text, so it is re-emitted untouched
// rather than unescaped into markup.
function literalReference(escapedIdentifier: string): string {
    return `[^${escapedIdentifier}]`;
}

export function unmarkReferences(html: string): string {
    return html.replace(FOOTNOTE_REF_RE, (_, id: string) => literalReference(id));
}

// `id` has to be unique in a document, so only the first reference to a note
// can own the plain `fnref-N`; later ones take a suffix. GFM numbers them the
// same way.
function refAnchor(n: number, occurrence: number): string {
    return occurrence === 1 ? `fnref-${n}` : `fnref-${n}-${occurrence}`;
}

function appendBackrefs(definitionHtml: string, n: number, occurrences: number): string {
    // One arrow per reference, so every occurrence is reachable and not just
    // the first. The first arrow stays bare — the common single-reference case
    // then reads as it always has — and the rest are numbered, otherwise they
    // would be indistinguishable.
    let backrefs = '';
    for (let k = 1; k <= occurrences; k++) {
        const label = k === 1 ? '↩' : `↩${k}`;
        backrefs += ` <a href="#${refAnchor(n, k)}" class="footnote-backref">${label}</a>`;
    }

    // Inject the backrefs inside the trailing `</p>` so the arrows sit next to
    // the last word of the last paragraph (pandoc style). If the definition
    // doesn't end with a paragraph (rare — e.g. ends in a list), tack them
    // on after the block.
    if (definitionHtml.trimEnd().endsWith('</p>'))
        return definitionHtml.replace(/<\/p>\s*$/, `${backrefs}$&`);
    return `${definitionHtml}${backrefs}`;
}
