// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { Muya } from '../../../muya';

describe('scrollPage.updateRefLinkAndImage', () => {
    let muya: Muya;

    afterEach(() => {
        muya.destroy();
        vi.unstubAllGlobals();
    });

    it.each([
        ['c++', 'see [C++]', 'see [ccc]'],
        ['a(b', 'see [a(b]', 'see [ab]'],
        ['a.c', '![logo][a.c]', 'see [abc]'],
        ['foo bar', 'see [  FOO   bar ]', 'see [foobar]'],
        ['strasse b', 'see [Straße\tb]', 'see [strasseb]'],
        ['guide', 'see [guide]', '[guide]: https://example.org "[GUIDE]"'],
    ])('refreshes only references to %s', (label, reference, unrelated) => {
        vi.stubGlobal('MUYA_VERSION', 'test');
        const host = document.body.appendChild(document.createElement('div'));
        const markdown = `${reference}\n\n${unrelated}\n`;
        muya = new Muya(host, { markdown } as ConstructorParameters<typeof Muya>[1]);
        muya.init();
        const page = muya.editor.scrollPage!;
        const match = vi.spyOn(page.firstContentInDescendant()!, 'update');
        const other = vi.spyOn(page.lastContentInDescendant()!, 'update').mockImplementation(() => {});

        page.updateRefLinkAndImage(label);

        expect(match).toHaveBeenCalledOnce();
        expect(other).not.toHaveBeenCalled();
    });
});
