// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest';
import prism, { loadLanguage } from '../index';
import { getHighlightHtml } from '../../marked/getHighlightHtml';
import { loadedLanguages } from '../loadLanguage';

function resetCppState() {
    for (const lang of ['c', 'cpp']) {
        delete (prism.languages as Record<string, unknown>)[lang];
        loadedLanguages.delete(lang);
    }
}

afterEach(() => {
    vi.restoreAllMocks();
});

describe('loadLanguage dependency order', () => {
    it('loads a dependency before the dependent grammar that extends it', async () => {
        resetCppState();

        const addOrder: string[] = [];
        const realAdd = loadedLanguages.add.bind(loadedLanguages);
        vi.spyOn(loadedLanguages, 'add').mockImplementation((lang: string) => {
            addOrder.push(lang);
            return realAdd(lang);
        });

        await expect(loadLanguage('cpp')).resolves.toBeDefined();

        expect(addOrder).toContain('c');
        expect(addOrder).toContain('cpp');
        expect(addOrder.indexOf('c')).toBeLessThan(addOrder.indexOf('cpp'));
        expect(prism.languages.cpp).toBeTruthy();
        expect(() => prism.tokenize('int main(){}', prism.languages.cpp)).not.toThrow();
    });

    it('uses the same C++ aliases for rendering and export', async () => {
        await loadLanguage('C++');
        expect(prism.languages.cpp).toBeTruthy();
        for (const label of ['c++', 'h++', 'CPP']) {
            const html = getHighlightHtml('~~~' + label + '\nint main() { return 42; }\n~~~');
            expect(html).toContain('class="token keyword"');
        }
    });

    it('treats unsupported labels as plain code without invoking Prism helpers', async () => {
        const warn = vi.spyOn(console, 'warn');
        const highlight = vi.spyOn(prism, 'highlight');
        for (const label of ['constructor', 'extend', 'meta', 'untitled-lang']) {
            expect(await loadLanguage(label)).toEqual([{ lang: label, status: 'noexist' }]);
            expect(getHighlightHtml('~~~' + label + '\n<b>\n~~~')).toContain('&lt;b&gt;');
        }
        expect(highlight).not.toHaveBeenCalled();
        expect(warn).not.toHaveBeenCalled();
    });
});
