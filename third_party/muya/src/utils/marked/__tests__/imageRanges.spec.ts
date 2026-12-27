// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { managedImageRanges } from '../imageRanges';

const src = 'marktext-image://local/space%20(1)%23.png';
const linked = 'marktext-image://android/content%3A%2F%2Ftest%2F1';

describe('managed attachment locations', () => {
    it('returns only actual destinations with original UTF-16 offsets', () => {
        const example = `![x](${src})`;
        const prefix = [
            '---', `title: ${example}`, '---', '',
            `😀 ${src} [a](${src})`, '', '    ' + example, '',
            '```markdown', example, '```', '', '`' + example + '`', '', '\\' + example,
        ].join('\r\n') + '\r\n\r\n> - ![real](';
        const markdown = prefix + src + ' "a title")\r\n';
        expect(managedImageRanges(markdown)).toEqual([{ start: prefix.length, end: prefix.length + src.length }]);
    });

    it('resolves a shared definition once, along with inline HTML, in source order', () => {
        const markdown = `[pic]: <${linked}>\n\n<img src="${src}">\n\n![A][pic] ![B][pic]\n`;
        expect(managedImageRanges(markdown).map(({ start, end }) => markdown.slice(start, end))).toEqual([linked, src]);
    });

    it('never shares images nested in alt text or inline code examples', () => {
        const markdown = `![![example](${linked})](https://example.org/example.png)\n\nExample <code><img src="${src}"></code>`;
        expect(managedImageRanges(markdown)).toEqual([]);
    });

    it('skips unreferenced definitions, comments and unrelated links', () => {
        const markdown = `[unused]: ${linked}\n\n<!-- <img src="${src}"> -->\n\n![web](https://example.org)`;
        expect(managedImageRanges(markdown)).toEqual([]);
    });

    it('identifies images left as links without flagging examples or embedded bytes', () => {
        const markdown = [
            '![a](yyy.png)', '![b][remote]', '[remote]: https://example.org/photo.png',
            '<img src="relative/photo (1).png">', '![inline](data:image/png;base64,AA==)',
            '`![example](yyy.png)`', '~~~\n<img src="yyy.png">\n~~~', '[example](yyy.png)',
        ].join('\n\n');
        let external = 0;
        expect(managedImageRanges(markdown, () => external++)).toEqual([]);
        expect(external).toBe(3);
    });

    it('keeps literal spaces and parentheses in reference and HTML destinations', () => {
        const photo = 'marktext-image://local/Report (2).png';
        const markdown = `![a][x] ![b][x]\r\n\r\n[x]: <${photo}>\r\n\r\n<img src="${photo}">`;
        expect(managedImageRanges(markdown).map(({ start, end }) => markdown.slice(start, end))).toEqual([photo, photo]);
    });
});
