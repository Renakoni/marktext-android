// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { Muya } from '../../muya';

let muya: Muya;
function boot(markdown: string) {
    const host = document.createElement('div');
    document.body.append(host);
    muya = new Muya(host, { markdown });
    muya.init({ focus: false });
    return muya.editor.scrollPage!;
}

afterEach(() => {
    muya.destroy();
    muya.domNode.remove();
});

describe('composition ownership', () => {
    it.each(['missing', 'moved', 'expanded'])('commits to the original paragraph when the selection is %s', (state) => {
        const page = boot('draft\n\nnext');
        const first = page.firstContentInDescendant()!;
        const last = page.lastContentInDescendant()!;
        first.setCursor(5, 5, true);
        first.domNode!.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
        first.domNode!.textContent = 'draft中文';
        const selection = document.getSelection()!;
        if (state === 'missing')
            selection.removeAllRanges();
        else if (state === 'moved')
            last.setCursor(2, 2, true);
        else
            selection.setBaseAndExtent(first.domNode!.firstChild!, 1, last.domNode!, 0);

        const anchor = selection.anchorNode;
        const focus = selection.focusNode;
        first.domNode!.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '中文' }));
        muya.flush();
        expect(muya.getMarkdown()).toBe('draft中文\n\nnext\n');
        expect(muya.editor.isComposing).toBe(false);
        expect(selection.anchorNode).toBe(anchor);
        expect(selection.focusNode).toBe(focus);
        muya.undo();
        expect(muya.getMarkdown()).toBe('draft\n\nnext\n');
        muya.redo();
        expect(muya.getMarkdown()).toBe('draft中文\n\nnext\n');
    });

    it('separates an immediate edit at the new caret from the late commit', () => {
        const page = boot('draft\n\nnext');
        const first = page.firstContentInDescendant()!;
        const last = page.lastContentInDescendant()!;
        first.setCursor(5, 5, true);
        first.domNode!.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
        first.domNode!.textContent = 'draft中文';
        last.setCursor(2, 2, true);
        muya.domNode.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '中文' }));
        const edit = { bubbles: true, inputType: 'insertText', data: 'X' };
        last.domNode!.dispatchEvent(new InputEvent('beforeinput', edit));
        last.domNode!.textContent = 'neXxt';
        document.getSelection()!.collapse(last.domNode!.firstChild!, 3);
        last.domNode!.dispatchEvent(new InputEvent('input', edit));
        muya.flush();
        expect(muya.getMarkdown()).toBe('draft中文\n\nneXxt\n');
        muya.undo();
        expect(muya.getMarkdown()).toBe('draft中文\n\nnext\n');
        muya.undo();
        expect(muya.getMarkdown()).toBe('draft\n\nnext\n');
    });
});
