// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';

const loadRenderer = vi.fn();
vi.mock('../../utils/diagram', () => ({ default: loadRenderer }));

const { MarkdownToHtml } = await import('../markdownToHtml');

afterEach(() => {
    loadRenderer.mockReset();
    document.body.replaceChildren();
});

const graph = '```mermaid\ngraph TD; A-->B\n```\n';

describe('export render container (#5542)', () => {
    it.each([graph, '```plantuml\n@startuml\nA -> B\n@enduml\n```\n'])('cleans up when a renderer fails for %s', async (markdown) => {
        const renderer = new MarkdownToHtml(markdown);
        loadRenderer.mockRejectedValueOnce(new Error('Renderer unavailable'));
        await expect(renderer.renderHtml()).rejects.toThrow('Renderer unavailable');
        expect(document.querySelector('.mu-render-container')).toBeNull();

        renderer.markdown = 'Retry';
        await expect(renderer.renderHtml()).resolves.toContain('Retry');
        expect(document.querySelector('.mu-render-container')).toBeNull();
    });

    it('keeps an in-flight diagram measurable and isolated from a second export', async () => {
        const renderer = new MarkdownToHtml(graph);
        let finish!: () => void;
        const pending = new Promise<void>((resolve) => { finish = resolve; });
        const run = vi.fn(() => pending);
        loadRenderer.mockResolvedValueOnce({ initialize: vi.fn(), run });
        const first = renderer.renderHtml();
        await vi.waitFor(() => expect(run).toHaveBeenCalledOnce());

        const container = document.querySelector<HTMLElement>('.mu-render-container')!;
        expect(container.style.position).toBe('fixed');
        expect(container.style.visibility).toBe('hidden');
        renderer.markdown = '# Second';
        const second = await renderer.renderHtml();
        expect(second).toContain('Second');
        expect(container.isConnected).toBe(true);

        finish();
        expect(await first).not.toContain('Second');
        expect(container.isConnected).toBe(false);
    });
});
