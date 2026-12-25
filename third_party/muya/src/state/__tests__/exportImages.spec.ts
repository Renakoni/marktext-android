// @vitest-environment jsdom

import { expect, it } from 'vitest';
import { MarkdownToHtml } from '../markdownToHtml';

it('resolves only actual images, including reference images, for one export', async () => {
    const uri = "content://media/image/John's(1)?a=1&b=2";
    const source = 'marktext-image://android/' + encodeURIComponent(uri);
    const example = '![photo](' + source + ')';
    const markdown = [
        example,
        '![ref][picture]',
        '[picture]: ' + source,
        '`' + example + '`',
        '```\n' + example + '\n```',
        '![web](https://example.com/image.png) ![rel](./pic.png)',
        '![bad](marktext-image://android/%ZZ)',
        '![missing](marktext-image://local/not-found)',
        '<img alt="raw" src="content://media/other">',
    ].join('\n\n');

    const html = await new MarkdownToHtml(markdown).renderHtml((value) => {
        if (value.endsWith('%ZZ'))
            throw new URIError();
        return value === source ? uri : null;
    });

    const doc = new DOMParser().parseFromString(html, 'text/html');
    expect(doc.querySelector('img[alt="photo"]')?.getAttribute('src')).toBe(uri);
    expect(doc.querySelector('img[alt="ref"]')?.getAttribute('src')).toBe(uri);
    expect(doc.querySelector('img[alt="web"]')?.getAttribute('src')).toBe('https://example.com/image.png');
    expect(doc.querySelector('img[alt="rel"]')?.getAttribute('src')).toBe('./pic.png');
    for (const alt of ['bad', 'missing', 'raw'])
        expect(doc.querySelector(`img[alt="${alt}"]`)?.hasAttribute('src')).toBe(false);
    const examples = Array.from(doc.querySelectorAll('code'), node => node.textContent?.trim());
    expect(examples).toEqual([example, example]);

    const ordinary = await new MarkdownToHtml(example).renderHtml();
    expect(ordinary).not.toContain('src=');
});

it('retains Windows image drives while keeping URI checks on every other target', async () => {
    const markdown = [
        '![file](C:\\docs\\file.png)',
        '<img alt="raw" src="D:/assets/image.svg#icon">',
        '[link](C:/docs/file.png)',
        '<img alt="other" src="example:picture.png">',
    ].join('\n\n');
    const html = await new MarkdownToHtml(markdown).renderHtml();
    const doc = new DOMParser().parseFromString(html, 'text/html');
    expect(doc.querySelector('img[alt="file"]')?.getAttribute('src')).toBe('file:///C:/docs/file.png');
    expect(doc.querySelector('img[alt="raw"]')?.getAttribute('src')).toBe('file:///D:/assets/image.svg#icon');
    expect(doc.querySelector('a')?.hasAttribute('href')).toBe(false);
    expect(doc.querySelector('img[alt="other"]')?.hasAttribute('src')).toBe(false);
});
