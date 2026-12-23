// @vitest-environment jsdom

import { describe, expect, it } from 'vitest';
import { MarkdownToHtml } from '../markdownToHtml';

// PARITY SCOREBOARD — gaps PG7 (file PG07) + PG8 (file PG08).
//
// PG7: legacy `packages/muyajs` `ExportHtml.generate` inlined
// github-markdown-css, the prism theme, and katex CSS as `<style>…</style>`
// blocks (via `?inline` imports), so exported HTML/PDF/print was fully
// self-contained and rendered offline. `@muyajs/core`'s
// `MarkdownToHtml.generate` instead links those three core stylesheets from
// external CDNs (`<link rel="stylesheet" href="https://…">`). Offline / behind
// CSP / air-gapped, the standalone HTML export is unstyled.
//
// PG8: legacy export rendered each heading as `<hN id="{slug}">` (matching the
// `getHtmlToc` `<a href="#{slug}">` anchors), so in-document [TOC] / TOC links
// worked. `@muyajs/core` renders via stock `marked` with no heading-id
// renderer, so exported `<h1>..<h6>` carry NO id and every TOC anchor is dead.
//
// These assert the export output: the engine now inlines base CSS (PG7) and
// injects github-compatible heading ids (PG8), so they pass.

const SAMPLE = '# Getting Started\n\n## Installation\n\nSome **body** text.\n';

async function generateExport(markdown: string): Promise<string> {
    // `MarkdownToHtml` works without a Muya instance (muya is optional); the
    // export path the desktop wrapper uses calls `.generate({ title, extraCSS })`.
    return new MarkdownToHtml(markdown).generate({ title: 'Doc' });
}

describe('parity PG7: export inlines base stylesheets (offline-safe)', () => {
    it(
        'PG7: generated HTML inlines github-markdown-css as a <style> block, not a CDN <link>',
        async () => {
            const out = await generateExport(SAMPLE);

            // The markdown-body CSS is inlined so the file renders offline.
            expect(out).toContain('.markdown-body');
            expect(out).not.toMatch(
                /<link[^>]+href="https:\/\/cdnjs\.cloudflare\.com[^>]+github-markdown-css/,
            );
        },
    );

    it(
        'PG7: generated HTML does not depend on any external CDN stylesheet',
        async () => {
            const out = await generateExport(SAMPLE);

            // Zero external stylesheet links — fully self-contained.
            expect(out).not.toMatch(/<link[^>]+rel="stylesheet"[^>]+href="https:\/\//);
        },
    );
});

it('sanitizes images inside assembled footnotes and keeps the back link', async () => {
    const markdown = 'Body[^image]\n\n[^image]: <img src="https://example.org/photo.png" onload="void 0">';
    const editor = { options: { footnote: true } } as ConstructorParameters<typeof MarkdownToHtml>[1];
    const html = await new MarkdownToHtml(markdown, editor).renderHtml();
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const image = doc.querySelector('.footnotes #fn-1 img');
    expect(image?.getAttribute('src')).toBe('https://example.org/photo.png');
    expect(image?.hasAttribute('onload')).toBe(false);
    expect(doc.querySelector('.footnotes a.footnote-backref')?.getAttribute('href')).toBe('#fnref-1');
});

describe('export ships the table-of-contents stylesheet', () => {
    // The desktop wrapper injects the `[TOC]` list with `toc-container` /
    // `toc-hN` / `dots` markup but no styles of its own — the styling rides
    // along in the engine's inlined export stylesheet. Without it the exported
    // TOC renders as plain link-blue bullets with no dotted leader (issue 229).
    it('inlines the .toc-container rules (body-colour links + dotted leader)', async () => {
        const out = await generateExport(SAMPLE);

        expect(out).toContain('.toc-container');
        // Links inherit the body colour rather than the default link blue.
        expect(out).toMatch(/\.toc-container ul li span a\s*\{[^}]*color:\s*inherit/);
        // The `.dots` leader line after each entry.
        expect(out).toMatch(/span\.dots\s*\{[^}]*border-bottom:\s*2px dotted/);
    });
});

describe('parity PG8: exported headings carry slug ids (live TOC anchors)', () => {
    it('maps Markdown headings in document order to the IDs actually used in the export', async () => {
        const renderer = new MarkdownToHtml([
            '<a id="repeat">taken</a>',
            '<h3>Repeat</h3>',
            '> ## Repeat',
            '## **Repeat**',
            'Repeat\n---',
        ].join('\n\n'));
        const root = document.createElement('div');
        root.innerHTML = await renderer.renderHtml();
        const ids = Array.from(root.querySelectorAll('h2'), heading => heading.id);
        expect(ids).toEqual(['repeat-2', 'repeat-3', 'repeat-4']);
        expect(renderer.getHeadingId(0)).toBe(ids[0]);
        expect(renderer.getHeadingId(1)).toBe(ids[1]);
        expect(renderer.getHeadingId(2)).toBe(ids[2]);
        expect(renderer.getHeadingId(3)).toBeNull();
    });

    it('keeps Unicode links and repeated headings aligned in the exported document', async () => {
        const out = await generateExport(
            '[目录](#中文标题) [再读](#中文标题-1) [Café](#café)\n\n# 中文标题\n\n## 中文标题\n\n## Café\n',
        );
        const doc = new DOMParser().parseFromString(out, 'text/html');
        const links = Array.from(doc.querySelectorAll('a'), a => decodeURIComponent(a.hash.slice(1)));
        expect(links).toEqual(['中文标题', '中文标题-1', 'café']);
        expect(Array.from(doc.querySelectorAll('h1, h2'), h => h.id)).toEqual(links);
    });

    it('reserves inline HTML anchors before assigning heading ids', async () => {
        const out = await generateExport('# 表格\n\n正文 <a id="表格">明细</a>\n');
        const doc = new DOMParser().parseFromString(out, 'text/html');
        expect(doc.querySelector('a')?.id).toBe('表格');
        expect(doc.querySelector('h1')?.id).toBe('表格-1');
    });

    it(
        'PG8: exported <h1>..<hN> carry an id attribute',
        async () => {
            const out = await generateExport(SAMPLE);

            // Headings are emitted with ids so TOC `href="#slug"` anchors
            // resolve.
            expect(out).toMatch(/<h1[^>]*\sid="[^"]+"/);
            expect(out).toMatch(/<h2[^>]*\sid="[^"]+"/);
        },
    );

    it(
        'PG8: the heading id matches the marktext slug of the heading text',
        async () => {
            const out = await generateExport(SAMPLE);

            // The legacy export + getHtmlToc both slugged "Getting Started" to
            // "getting-started"; the export must emit the same id so anchors
            // line up.
            expect(out).toMatch(/<h1[^>]*\sid="getting-started"/);
            expect(out).toMatch(/<h2[^>]*\sid="installation"/);
        },
    );

    it(
        'PG8: duplicate / chained-collision headings get unique ids',
        async () => {
            // `heading`, `heading`, then a heading literally titled `heading-1`
            // exercises the chained-collision case: naive per-base dedup would
            // emit `heading-1` twice. Every id must be unique so anchors point
            // at exactly one target (matching the legacy Slugger).
            const out = await generateExport(
                '# heading\n\n## heading\n\n## heading-1\n',
            );
            const ids = [...out.matchAll(/<h[1-6][^>]*\sid="([^"]+)"/g)].map(
                m => m[1],
            );

            expect(ids).toEqual(['heading', 'heading-1', 'heading-1-1']);
            expect(new Set(ids).size).toBe(ids.length);
        },
    );
});
