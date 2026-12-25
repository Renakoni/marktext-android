// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { blockFromOpeningFence } from '../../../utils/diagram/fence';
import { CodeBlockLanguageSelector } from '../index';

// `selectItem` only touches a small, structurally-typed slice of the selector
// surface: `this._block` (the language-input content), `this.muya`, and — via
// `super.selectItem` — `this.cb` and `requestAnimationFrame(this.hide)`. So,
// like langInputContent/handlers.spec.ts, we drive the prototype method off a
// fake `this` and avoid the full Muya/DOM bootstrap. happy-dom supplies
// `requestAnimationFrame` for the inherited hide-on-select tail.
//
// NOTE: the real #4654 crash (mutating an orphaned block re-computes an OT
// path through a detached parent) cannot be reproduced with a structural mock
// — the mock's `block.text = name` is a plain property set, not the engine's
// path-computing setter. The end-to-end reproduction lives in
// e2e/tests/ui/code-block-language-selector-orphan-4654.spec.ts; this spec
// pins the guard's contract: a detached block (`outMostBlock` null) is left
// untouched.

function selectLanguage(fakeThis: unknown, name: string) {
    CodeBlockLanguageSelector.prototype.selectItem.call(
        fakeThis as CodeBlockLanguageSelector,
        { name },
    );
}

describe('codeBlockLanguageSelector.selectItem', () => {
    it('keeps attributes on a suggested language without overriding an exact diagram match', () => {
        const meta = { type: 'mermaid', infoSuffix: ' title=x', fenceLength: 4 };
        expect(blockFromOpeningFence('````mer title=x', 'mermaid')).toMatchObject({ name: 'diagram', meta });
        expect(blockFromOpeningFence('````mermaid title=x', 'other')).toMatchObject({ name: 'diagram', meta });
        expect(blockFromOpeningFence('~~~~mer title=x', 'mermaid')).toMatchObject({
            name: 'diagram', meta: { ...meta, fenceChar: '~' },
        });
        expect(blockFromOpeningFence('```py\nkeep this text', 'python')).toBeNull();
    });

    it.each([
        ['', 'python', 'python'],
        ['mer  title="a b"', 'mermaid', 'mermaid  title="a b"'],
        ['js\t{#demo}', 'javascript', 'javascript\t{#demo}'],
    ])('replaces only the language in an attached input "%s"', (info, name, expected) => {
        const lastContent = { setCursor: vi.fn() };
        const parent = {
            lang: info,
            lastContentInDescendant: vi.fn(() => lastContent),
        };
        const block = {
            blockName: 'language-input',
            text: info,
            parent,
            outMostBlock: parent, // truthy => attached to the document
            update: vi.fn(),
        };
        const fakeThis = { _block: block, muya: {}, hide: vi.fn() };

        selectLanguage(fakeThis, name);

        expect(block.text).toBe(expected);
        expect(block.update).toHaveBeenCalledTimes(1);
        expect(parent.lang).toBe(expected);
        expect(lastContent.setCursor).toHaveBeenCalledWith(0, 0);
    });

    // Regression: #4654 — when the language-input's block is detached from the
    // document (its code block was converted away while the picker stayed open),
    // `outMostBlock` is null and selectItem must bail without mutating, instead
    // of crashing on the orphaned parent chain.
    it('leaves a detached block untouched (outMostBlock null)', () => {
        const parent = { lang: '', lastContentInDescendant: vi.fn() };
        const block = {
            blockName: 'language-input',
            text: '',
            parent, // immediate parent exists, but...
            outMostBlock: null, // ...an ancestor is detached from the root
            update: vi.fn(),
        };
        const fakeThis = { _block: block, muya: {}, hide: vi.fn() };

        expect(() => selectLanguage(fakeThis, 'javascript')).not.toThrow();
        expect(block.text).toBe('');
        expect(block.update).not.toHaveBeenCalled();
        expect(parent.lang).toBe('');
    });
});

it('does not drop a suffix or an incomplete fence when choosing math', () => {
    expect(blockFromOpeningFence('```mat title="keep"', 'math', true)).toMatchObject({
        name: 'code-block', meta: { lang: 'math title="keep"' },
    });
    expect(blockFromOpeningFence('```mat\nbody', 'math', true)).toBeNull();
    expect(blockFromOpeningFence('~~~~mat', 'math', true)).toMatchObject({
        name: 'math-block', meta: { mathStyle: 'gfm', fenceLength: 4, fenceChar: '~' },
    });
});
