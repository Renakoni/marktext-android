// @vitest-environment jsdom

import { expect, it } from 'vitest';
import { MarkdownToHtml } from '../markdownToHtml';

it.each([
    ['ordinary paragraph', false, false],
    ['\u{1D11E}', true, false],
    ['\u23DF', false, true],
    ['&#x266F; and \u23B4', true, true],
] as const)('embeds only required offline notation fonts for %s', async (text, music, math) => {
    const html = await new MarkdownToHtml(text).generate({ title: 'Export', inlineStyles: false });
    expect(html.includes('font-family:\'Noto Music\';src:url("data:font/woff2;base64,')).toBe(music);
    expect(html.includes('font-family:\'Noto Sans Math\';src:url("data:font/woff2;base64,')).toBe(math);
    expect(html).not.toContain('Regular.woff2');
});
