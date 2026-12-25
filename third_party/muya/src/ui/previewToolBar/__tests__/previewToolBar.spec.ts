// @vitest-environment happy-dom
import type { Muya } from '../../../muya';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PreviewToolBar } from '..';
import { BLOCK_DOM_PROPERTY } from '../../../config';
import EventCenter from '../../../event';

describe('preview toolbar lifecycle', () => {
    const root = document.createElement('div');
    const node = document.createElement('figure');
    const setCursor = vi.fn();
    const eventCenter = new EventCenter();
    const hit = vi.fn(() => [node]);
    const move = () => document.body.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
    let tools: PreviewToolBar;

    beforeEach(() => {
        vi.useFakeTimers();
        document.body.append(root);
        root.append(node);
        Object.assign(node, {
            [BLOCK_DOM_PROPERTY]: {
                blockName: 'math-block',
                parent: {},
                domNode: node,
                firstContentInDescendant: () => ({ setCursor }),
            },
        });
        Object.defineProperty(document, 'elementsFromPoint', { configurable: true, value: hit });
        tools = new PreviewToolBar({ domNode: root, eventCenter } as unknown as Muya);
        vi.spyOn(tools, 'show').mockImplementation(() => { tools.status = true; });
    });

    afterEach(() => {
        tools.destroy();
        eventCenter.detachAllDomEvents();
        node.remove();
        root.remove();
        Reflect.deleteProperty(document, 'elementsFromPoint');
        vi.restoreAllMocks();
        vi.clearAllMocks();
        vi.useRealTimers();
    });

    it('keeps actions inside the live editor', () => {
        document.body.append(node);
        move();
        expect(tools.show).not.toHaveBeenCalled();
        root.append(node);
        move();
        vi.advanceTimersByTime(300);
        tools.container!.querySelector<HTMLElement>('.edit')!.click();
        expect(setCursor).toHaveBeenCalledWith(0, 0);
    });

    it('ignores a stale action after the preview is detached', () => {
        move();
        node.remove();
        tools.container!.querySelector<HTMLElement>('.edit')!.click();
        expect(setCursor).not.toHaveBeenCalled();
        expect(tools.status).toBe(false);
    });

    it.each(['hide', 'destroy'] as const)('discards trailing hover on %s', (action) => {
        move();
        move();
        tools[action]();
        vi.advanceTimersByTime(400);
        expect(hit).toHaveBeenCalledTimes(1);
        expect(tools.status).toBe(false);
    });
});
