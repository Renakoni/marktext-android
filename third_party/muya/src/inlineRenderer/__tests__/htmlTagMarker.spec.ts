// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CLASS_NAMES } from '../../config';
import { Muya } from '../../muya';

const bootedMuyas: Muya[] = [];

beforeEach(() => {
    vi.stubGlobal('MUYA_VERSION', 'test');
});

afterEach(() => {
    while (bootedMuyas.length)
        bootedMuyas.pop()!.destroy();
    document.getSelection()?.removeAllRanges();
    vi.unstubAllGlobals();
});

function boot(markdown: string): Muya {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const muya = new Muya(host, { markdown });
    muya.init();
    bootedMuyas.push(muya);
    return muya;
}

describe('inline <br> marker', () => {
    it('collapses the literal marker while keeping a real <br> line break', () => {
        const muya = boot('Line 1<br/>Line 2');
        const wrapper = muya.domNode.querySelector<HTMLElement>(
            `span.${CLASS_NAMES.MU_HTML_TAG}`,
        )!;
        const marker = wrapper.querySelector<HTMLElement>(
            `span.${CLASS_NAMES.MU_HIDE}`,
        )!;

        expect(marker.textContent).toBe('<br/>');
        expect(marker.classList.contains(CLASS_NAMES.MU_OUTPUT_REMOVE)).toBe(true);
        expect(marker.querySelector('br')).toBeNull();
        expect(wrapper.querySelector('br')).not.toBeNull();
    });

    it('reveals the marker once the caret sits inside the <br> token', () => {
        const muya = boot('Line 1<br/>Line 2');
        muya.editor.scrollPage!.firstContentInDescendant()!.setCursor(7, 7, true);

        const wrapper = muya.domNode.querySelector<HTMLElement>(
            `span.${CLASS_NAMES.MU_HTML_TAG}`,
        )!;
        const marker = wrapper.querySelector<HTMLElement>(
            `span.${CLASS_NAMES.MU_HTML_TAG}.${CLASS_NAMES.MU_OUTPUT_REMOVE}`,
        )!;

        expect(marker.textContent).toBe('<br/>');
        expect(marker.classList.contains(CLASS_NAMES.MU_HIDE)).toBe(false);
    });

    it.each(['<br>', '<br />', '<br/>', '<BR>', '<Br />'])('keeps %s intact when editing the next line', async (tag) => {
        const muya = boot(`one${tag}two`);
        const leaf = muya.editor.scrollPage!.firstContentInDescendant()!;
        leaf.setCursor(3 + tag.length, 3 + tag.length, true);
        leaf.text = `one${tag}三`;
        leaf.update();
        await vi.waitFor(() => expect(muya.getMarkdown()).toBe(`one${tag}三\n`));
        expect(muya.domNode.querySelectorAll(`span.${CLASS_NAMES.MU_HTML_TAG} > br`)).toHaveLength(1);
    });
});
