// @vitest-environment happy-dom
import type { Muya } from '../../muya';
import type { ImageToken, LinkToken, Token } from '../types';
import { describe, expect, it } from 'vitest';
import InlineRenderer from '..';
import { generator, tokenizer } from '../lexer';

function firstToken<TType extends Token['type']>(
    src: string,
    type: TType,
): Extract<Token, { type: TType }> | undefined {
    return tokenizer(src, { hasBeginRules: false }).find(t => t.type === type) as
        | Extract<Token, { type: TType }>
        | undefined;
}

describe('reference targets', () => {
    it('uses the same label key as Marked while keeping the original link and image text', () => {
        const renderer = new InlineRenderer({} as Muya);
        const { label, info } = renderer.getLabelInfo({
            name: 'paragraph',
            text: '[  Straße\t B  ]: /a&amp;b "A &amp; B"',
        });
        expect(label).toBe('strasse b');
        expect(info).toEqual({ href: '/a&b', title: 'A & B' });

        const src = '[first][STRASSE  B] ![second][Straße\tb] [Straße B][]';
        const tokens = tokenizer(src, { labels: new Map([[label!, info!]]) });
        expect(tokens.filter(token => token.type !== 'text').map(token => token.type))
            .toEqual(['reference_link', 'reference_image', 'reference_link']);
        expect(generator(tokens)).toBe(src);
    });
});

describe('link destinations (#2377)', () => {
    // The two lines from the issue report.
    it('a bare destination may not contain spaces', () => {
        expect(firstToken('[link](/my uri)', 'link')).toBeUndefined();
        expect(generator(tokenizer('[link](/my uri)'))).toBe('[link](/my uri)');
    });

    it('pointy brackets are what allow a space, and are not part of the href', () => {
        expect(firstToken('[link](</my uri>)', 'link')?.href).toBe('/my uri');
    });

    // What the issue's second report runs into: a Joplin export writes every
    // local path in pointy brackets, so every one of its links and images used
    // to arrive with `<`/`>` glued onto the target.
    it('strips pointy brackets from a destination that needs no escaping', () => {
        expect(firstToken('[link](<https://example.com/a>)', 'link')?.href).toBe(
            'https://example.com/a',
        );
        expect(firstToken('![pic](<./Nächste Termine.png>)', 'image')?.src).toBe(
            './Nächste Termine.png',
        );
    });

    it('images follow the same grammar as links', () => {
        expect(firstToken('![pic](/my image.png)', 'image')).toBeUndefined();
        expect(firstToken('![pic](</my image.png>)', 'image')?.src).toBe('/my image.png');
    });

    it('an empty pointy-bracket destination is an empty href', () => {
        expect(firstToken('[link](<>)', 'link')?.href).toBe('');
    });

    it('an unterminated pointy bracket is not a destination', () => {
        expect(firstToken('[link](<foo)', 'link')).toBeUndefined();
        expect(firstToken('[link](<foo\\>)', 'link')).toBeUndefined();
    });

    it('a pointy-bracket destination may hold the closing paren', () => {
        expect(firstToken('[a](<b)c>)', 'link')?.href).toBe('b)c');
    });

    it('a bare destination keeps balanced parens and drops the escapes', () => {
        expect(firstToken('[link](foo(and(bar)))', 'link')?.href).toBe('foo(and(bar))');
        expect(firstToken('[link](foo\\(and\\(bar\\))', 'link')?.href).toBe('foo(and(bar)');
    });

    // A backslash escapes a backslash, so the `)` after `\\` closes the link
    // rather than being escaped itself. Miss that and the run stops being a
    // link at all — while the export path still renders one.
    it('treats `\\\\` as one escaped backslash', () => {
        expect(firstToken('[a](foo\\\\bar)', 'link')?.href).toBe('foo\\bar');
        expect(firstToken('[a](foo\\\\) bar)', 'link')?.raw).toBe('[a](foo\\\\)');
    });

    it('a bare destination with unbalanced parens is not a link', () => {
        expect(firstToken('[link](foo(and(bar))', 'link')).toBeUndefined();
    });

    it('accepts all three title delimiters', () => {
        for (const src of ['[link](/url "title")', `[link](/url 'title')`, '[link](/url (title))']) {
            const token = firstToken(src, 'link') as LinkToken;
            expect(token?.href, src).toBe('/url');
            expect(token?.title, src).toBe('title');
        }
    });

    it('rejects what follows the title instead of treating it as one', () => {
        expect(firstToken('[link](/url "title" "extra")', 'link')).toBeUndefined();
        expect(firstToken('[link](/url "title "and" title")', 'link')).toBeUndefined();
    });

    it('requires whitespace between destination and title', () => {
        expect(firstToken('[link](/url"title")', 'link')?.href).toBe('/url"title"');
        expect(firstToken('[link](<b>"title")', 'link')).toBeUndefined();
    });

    it('ends the link at its own closing paren, not the line\'s last one', () => {
        const token = firstToken('[a](b) c (d)', 'link') as LinkToken;

        expect(token.raw).toBe('[a](b)');
        expect(token.href).toBe('b');
    });

    it('does not mistake a paren inside the title for the link\'s end', () => {
        const token = firstToken('[a](/u "x)y") and (z)', 'link') as LinkToken;

        expect(token.raw).toBe('[a](/u "x)y")');
        expect(token.href).toBe('/u');
        expect(token.title).toBe('x)y');
    });

    // The renderer draws the `](…)` half of a link from `hrefAndTitle` and
    // `range`, and `format()` rebuilds the source from them, so both must keep
    // describing the raw text even though `href` no longer does.
    it('keeps the raw source on the token', () => {
        const token = firstToken('[link](</my uri> "t")', 'link') as LinkToken;

        expect(token.raw).toBe('[link](</my uri> "t")');
        expect(token.hrefAndTitle).toBe('</my uri> "t"');
        expect(token.range).toEqual({ start: 0, end: 21 });
    });

    it('keeps the raw source on an image token too', () => {
        const token = firstToken('![alt](<a b.png> "t")', 'image') as ImageToken;

        expect(token.raw).toBe('![alt](<a b.png> "t")');
        expect(token.srcAndTitle).toBe('<a b.png> "t"');
        expect(token.attrs.src).toBe('a b.png');
    });
});

describe('bracket boundaries and decoded destinations (#5979, #5981)', () => {
    it.each([
        '[outer [inner](/url[)](/outer)',
        '![img [alt]](<目录/a b).png> "title") and [x](/url)',
        '[a\\]b](foo\\(bar\\))',
        '[label](\n  /doc\n  "two\nlines"\n)',
        '[a](b "a\\\"b") and [x](<> "title")',
    ])('round-trips raw text and source offsets for %j', (source) => {
        const tokens = tokenizer(source);
        expect(generator(tokens)).toBe(source);
        expect(tokens.some(token => token.type === 'link' || token.type === 'image')).toBe(true);
        for (const token of tokens)
            expect(source.slice(token.range.start, token.range.end)).toBe(token.raw);
    });

    it('keeps links out of links and allows images inside links', () => {
        const nested = tokenizer('[outer [inner](/url[)](/outer)');
        expect(nested.map(token => token.type)).toEqual(['text', 'link', 'text']);
        expect(nested[1]).toMatchObject({ href: '/url[', anchor: 'inner' });
        expect(firstToken('[![alt](a.png)](/outer)', 'link')?.children[0]).toMatchObject({ type: 'image', src: 'a.png' });
    });

    it('allows code, HTML and math in a label without consuming their brackets', () => {
        for (const label of ['a `]` b', '<b title="]">text</b>', '$x[1]$']) {
            const source = '[' + label + '](/target)';
            expect(tokenizer(source)[0]).toMatchObject({ type: 'link', anchor: label, href: '/target' });
        }
    });

    it('decodes escaped punctuation and entities once for display and keeps the full raw link', () => {
        const source = '[a](/a&amp;b\\&amp;c "你&#x597D; &quot;")';
        expect(tokenizer(source)[0]).toMatchObject({
            type: 'link', href: '/a&b&amp;c', title: '你好 "', raw: source,
        });
        const paired = '[label\\\\](/url\\\\)';
        expect(tokenizer(paired)[0]).toMatchObject({ type: 'link', href: '/url\\', raw: paired });
    });

    it('leaves unmatched deeply nested brackets literal', () => {
        const source = '['.repeat(20000) + 'text' + ']'.repeat(20000);
        const tokens = tokenizer(source);
        expect(tokens.map(token => token.type)).toEqual(['text']);
        expect(generator(tokens)).toBe(source);
    });
});
