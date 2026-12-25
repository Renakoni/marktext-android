// @vitest-environment jsdom
import type { Mermaid } from 'mermaid';
import type { Muya } from '../../../muya';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MarkdownToHtml } from '../../../state/markdownToHtml';
import { renderMermaid } from '../mermaid';
import { renderDiagramForExport } from '../render';

const loadRenderer = vi.fn();
vi.mock('../index', () => ({ default: (...args: unknown[]) => loadRenderer(...args) }));

afterEach(() => {
    loadRenderer.mockReset();
    document.body.replaceChildren();
});

function deferred() {
    let resolve!: () => void;
    const promise = new Promise<void>((done) => {
        resolve = done;
    });
    return { promise, resolve };
}

function preview(code: string, theme: string) {
    const target = document.createElement('div');
    document.body.append(target);
    const done = loadRenderer('mermaid').then((mermaid: Mermaid) => renderMermaid(mermaid, { code, theme, target }));
    return { target, done };
}

describe('mermaid render isolation', () => {
    it('keeps each concurrent preview theme until its asynchronous render finishes', async () => {
        let theme = '';
        const started = deferred();
        const release = deferred();
        loadRenderer.mockResolvedValue({
            initialize: (config: { theme: string }) => { theme = config.theme; },
            parse: vi.fn(),
            render: async (_id: string, code: string) => {
                if (code === 'first') {
                    started.resolve();
                    await release.promise;
                }
                return { svg: `<svg><text>${code}:${theme}</text></svg>` };
            },
        });
        const first = preview('first', 'dark');
        await started.promise;
        const second = preview('second', 'default');
        await Promise.resolve();
        await Promise.resolve();
        release.resolve();
        await Promise.all([first.done, second.done]);

        expect(first.target.textContent).toBe('first:dark');
        expect(second.target.textContent).toBe('second:default');
    });

    it('shares the render queue with a text-only export and keeps frontmatter first', async () => {
        let theme = '';
        const render = vi.fn(async (_id: string, code: string) => ({ svg: `<svg><text>${theme}:${code}</text></svg>` }));
        loadRenderer.mockResolvedValue({
            initialize: (config: { theme: string }) => { theme = config.theme; },
            parse: vi.fn(),
            render,
        });
        const target = document.createElement('div');
        const exporting = renderDiagramForExport({
            target, type: 'mermaid', code: '---\ntitle: Demo\n---\ngraph TD', htmlLabels: false,
            mermaidTheme: 'dark', vegaTheme: 'dark', plantumlServer: '', sequenceTheme: 'hand',
        });
        const live = preview('live', 'default');
        await Promise.all([exporting, live.done]);
        expect(target.textContent).toContain('dark:---\ntitle: Demo\n---\n%%{init: {"htmlLabels":false}}%%');
        expect(live.target.textContent).toBe('default:live');
        expect(render.mock.calls[0][0]).not.toBe(render.mock.calls[1][0]);
    });

    it('continues rendering after an earlier diagram fails', async () => {
        loadRenderer.mockResolvedValue({
            initialize: vi.fn(),
            parse: vi.fn().mockRejectedValueOnce(new Error('invalid')).mockResolvedValue(undefined),
            render: async () => ({ svg: '<svg><text>valid</text></svg>' }),
        });
        const invalid = preview('invalid', 'dark');
        const valid = preview('valid', 'default');
        await expect(invalid.done).rejects.toThrow('invalid');
        await valid.done;
        expect(valid.target.textContent).toBe('valid');
    });

    it('does not let a live preview change an in-flight HTML export theme', async () => {
        let theme = '';
        const started = deferred();
        const release = deferred();
        loadRenderer.mockResolvedValue({
            initialize: (config: { theme: string }) => { theme = config.theme; },
            run: async ({ nodes }: { nodes: HTMLElement[] }) => {
                started.resolve();
                await release.promise;
                nodes[0].innerHTML = `<svg><text>export:${theme}</text></svg>`;
            },
            parse: vi.fn(),
            render: async () => ({ svg: `<svg><text>preview:${theme}</text></svg>` }),
        });
        const exported = new MarkdownToHtml('```mermaid\ngraph TD; A-->B\n```').renderHtml();
        await started.promise;
        const live = preview('live', 'dark');
        await Promise.resolve();
        await Promise.resolve();
        release.resolve();
        const html = await exported;
        await live.done;
        expect(html).toContain('export:default');
        expect(live.target.textContent).toBe('preview:dark');
    });

    it('allows a queued preview between export diagrams without restoring an editor theme', async () => {
        let theme = '';
        const started = deferred();
        const release = deferred();
        const order: string[] = [];
        const initialize = vi.fn((config: { theme: string }) => {
            theme = config.theme;
        });
        loadRenderer.mockResolvedValue({
            initialize,
            run: async ({ nodes }: { nodes: HTMLElement[] }) => {
                const code = nodes[0].textContent!;
                if (code.includes('First')) {
                    started.resolve();
                    await release.promise;
                }
                const label = code.includes('First') ? 'first' : 'second';
                order.push(label);
                nodes[0].innerHTML = `<svg><text>${label}:${theme}</text></svg>`;
            },
            parse: vi.fn(),
            render: async () => {
                order.push('preview');
                return { svg: `<svg><text>preview:${theme}</text></svg>` };
            },
        });
        const markdown = ['First', 'Second'].map(label => `\`\`\`mermaid\ngraph TD; ${label}-->End\n\`\`\``).join('\n\n');
        const muya = { options: { mermaidTheme: 'forest' } } as Muya;
        const exported = new MarkdownToHtml(markdown, muya).renderHtml();
        await started.promise;
        const live = preview('live', 'dark');
        release.resolve();
        const [html] = await Promise.all([exported, live.done]);

        expect(order).toEqual(['first', 'preview', 'second']);
        expect(html).toContain('first:default');
        expect(html).toContain('second:default');
        expect(live.target.textContent).toBe('preview:dark');
        expect(initialize.mock.calls.map(([config]) => config.theme)).toEqual(['default', 'dark', 'default']);
    });

    it('releases the queue when rendering or event binding fails', async () => {
        const render = vi.fn()
            .mockRejectedValueOnce(new Error('render failed'))
            .mockResolvedValueOnce({
                svg: '<svg><text>binding</text></svg>',
                bindFunctions: () => { throw new Error('binding failed'); },
            })
            .mockResolvedValueOnce({ svg: '<svg><text>recovered</text></svg>' });
        loadRenderer.mockResolvedValue({ initialize: vi.fn(), parse: vi.fn(), render });
        const failedRender = preview('first', 'dark');
        const failedBinding = preview('second', 'default');
        const valid = preview('third', 'forest');

        await expect(failedRender.done).rejects.toThrow('render failed');
        await expect(failedBinding.done).rejects.toThrow('binding failed');
        await valid.done;

        expect(valid.target.textContent).toBe('recovered');
        expect(new Set(render.mock.calls.map(([id]) => id)).size).toBe(3);
    });
});
