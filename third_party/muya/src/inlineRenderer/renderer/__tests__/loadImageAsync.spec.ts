// @vitest-environment happy-dom

import type Renderer from '../index';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import loadImageAsync from '../loadImageAsync';

// Narrow cast for the fake renderer used in every test below — it only
// implements the Map fields loadImageAsync touches.
function asRenderer(r: IFakeRenderer): Renderer {
    return r as unknown as Renderer;
}

vi.mock('../../../utils/image', async importActual => ({
    ...(await importActual<typeof import('../../../utils/image')>()),
    loadImage: vi.fn(() => new Promise(() => {})), // never resolves; we only test the sync decision
}));

vi.mock('../../../utils/dom', () => ({
    insertAfter: vi.fn(),
    operateClassName: vi.fn(),
}));

interface IFakeRenderer {
    loadImageMap: Map<string, { id: string; isSuccess: boolean; width?: number; height?: number }>;
    urlMap: Map<string, string>;
    pendingImageLoads: Map<string, string>;
}

function makeRenderer(): IFakeRenderer {
    return {
        loadImageMap: new Map(),
        urlMap: new Map(),
        pendingImageLoads: new Map(),
    };
}

// Regression for marktext commit bca2ed62 (#3001 / #3010):
// "Internal image cache isn't reset if failed to load".
// The previous cache-key check `!this.loadImageMap.has(src)` would skip
// re-loading even after a transient failure, poisoning the entry forever.
// The fix retries whenever the cached entry has `isSuccess === false`.
describe('loadImageAsync — failed cache should retry', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('returns the cached info when the previous load succeeded', async () => {
        const { loadImage } = await import('../../../utils/image');
        const r = makeRenderer();
        r.loadImageMap.set('https://example.com/a.png', {
            id: 'mu-cached-success',
            isSuccess: true,
            width: 100,
            height: 50,
        });

        const out = loadImageAsync.call(
            asRenderer(r),
            { isUnknownType: false, src: 'https://example.com/a.png' },
            {},
        );

        expect(out).toEqual({
            id: 'mu-cached-success',
            isSuccess: true,
            width: 100,
            height: 50,
        });
        expect(loadImage).not.toHaveBeenCalled();
    });

    it('re-triggers loadImage when the previous load failed', async () => {
        const { loadImage } = await import('../../../utils/image');
        const r = makeRenderer();
        r.loadImageMap.set('https://example.com/b.png', {
            id: 'mu-cached-fail',
            isSuccess: false,
        });

        const out = loadImageAsync.call(
            asRenderer(r),
            { isUnknownType: false, src: 'https://example.com/b.png' },
            {},
        );

        // a fresh id is generated for the new attempt
        expect(out.id).not.toBe('mu-cached-fail');
        // the loader was invoked again
        expect(loadImage).toHaveBeenCalledTimes(1);
        expect(loadImage).toHaveBeenCalledWith('https://example.com/b.png', false);
    });

    it('triggers loadImage when nothing is cached', async () => {
        const { loadImage } = await import('../../../utils/image');
        const r = makeRenderer();

        loadImageAsync.call(
            asRenderer(r),
            { isUnknownType: false, src: 'https://example.com/c.png' },
            {},
        );

        expect(loadImage).toHaveBeenCalledTimes(1);
    });
});

// Regression: "Reload images" (`muya.invalidateImageCache()`) did not refresh
// a local image after its file was replaced on disk. The migration to the TS
// engine dropped the legacy muyajs `?msec=` cache-buster, so a fresh load after
// the cache was cleared re-requested the SAME `file://` URL — which Chromium
// serves from its in-memory image cache, keeping the stale bitmap. Each load
// of a `file://` source must therefore hit a unique URL so the browser
// re-reads the file. Remote (http/https) URLs are left untouched.
describe('loadImageAsync — local file cache-busting', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it.each(['success', 'failure'])('ignores a late %s from before a reload', async (result) => {
        const { loadImage } = await import('../../../utils/image');
        const r = makeRenderer();
        const image = { src: 'file:///tmp/replaced.png', isUnknownType: false };
        let finish!: () => void;
        vi.mocked(loadImage).mockImplementationOnce(url => new Promise((resolve, reject) => {
            finish = () => result === 'success'
                ? resolve({ url, width: 300, height: 150 })
                : reject(new Error('old file is gone'));
        })).mockResolvedValueOnce({ url: 'new.png', width: 1000, height: 500 });
        loadImageAsync.call(asRenderer(r), image, {});
        r.loadImageMap.clear();
        r.pendingImageLoads.clear();
        const fresh = loadImageAsync.call(asRenderer(r), image, {});
        await Promise.resolve();
        r.urlMap.set(image.src, 'new preview');
        finish();
        await new Promise(resolve => setTimeout(resolve, 0));

        expect(r.loadImageMap.get(image.src)).toMatchObject({ id: fresh.id, isSuccess: true, width: 1000 });
        expect(r.urlMap.get(image.src)).toBe('new preview');
        expect(r.pendingImageLoads.size).toBe(0);
    });

    it('appends a cache-busting query to file:// sources', async () => {
        const { loadImage } = await import('../../../utils/image');
        const r = makeRenderer();

        loadImageAsync.call(
            asRenderer(r),
            { isUnknownType: false, src: 'file:///tmp/pic.png' },
            {},
        );

        expect(loadImage).toHaveBeenCalledTimes(1);
        const loadedUrl = vi.mocked(loadImage).mock.calls[0][0];
        expect(loadedUrl).toMatch(/^file:\/\/\/tmp\/pic\.png\?[^=]+=[^&]+$/);
    });

    it.each(['file:///pic.svg#icon', 'file:///pic.svg?version=2#icon'])('keeps the fragment last for %s', async (src) => {
        const { loadImage } = await import('../../../utils/image');
        loadImageAsync.call(asRenderer(makeRenderer()), { isUnknownType: false, src }, {});
        const url = new URL(vi.mocked(loadImage).mock.calls[0][0]);
        expect(url.hash).toBe('#icon');
        expect(url.searchParams.has('mucache')).toBe(true);
        expect(url.searchParams.get('version')).toBe(new URL(src).searchParams.get('version'));
    });

    it('does NOT touch remote http(s) sources', async () => {
        const { loadImage } = await import('../../../utils/image');
        const r = makeRenderer();

        loadImageAsync.call(
            asRenderer(r),
            { isUnknownType: false, src: 'https://example.com/a.png' },
            {},
        );

        expect(loadImage).toHaveBeenCalledWith('https://example.com/a.png', false);
    });

    it('uses a different URL on each fresh load so a cleared cache refetches from disk', async () => {
        const { loadImage } = await import('../../../utils/image');
        vi.mocked(loadImage).mockImplementation(url =>
            Promise.resolve({ url, width: 10, height: 10 }),
        );
        const r = makeRenderer();

        // First render loads the image and caches it.
        loadImageAsync.call(
            asRenderer(r),
            { isUnknownType: false, src: 'file:///tmp/pic.png' },
            {},
        );
        await new Promise<void>(resolve => setTimeout(resolve, 0));
        // The cache is keyed by the plain src so ordinary re-renders hit it.
        expect(r.loadImageMap.has('file:///tmp/pic.png')).toBe(true);

        // invalidateImageCache() clears the maps; the next render is a cache miss.
        r.loadImageMap.clear();
        loadImageAsync.call(
            asRenderer(r),
            { isUnknownType: false, src: 'file:///tmp/pic.png' },
            {},
        );

        const firstUrl = vi.mocked(loadImage).mock.calls[0][0];
        const secondUrl = vi.mocked(loadImage).mock.calls[1][0];
        expect(secondUrl).not.toBe(firstUrl);
    });
});

// Regression for Copilot review on PR-11a (#224): the `mu-small-image`
// class added in `image.ts` was only applied on re-renders where the
// `loadImageMap` cache held the dimensions. On the *first* render of a
// fresh image (cache miss), `loadImageAsync` resolves asynchronously and
// mutates the DOM directly to add `mu-image-success` — but it never
// added `mu-small-image`, so a newly loaded small image only got the
// class on some unrelated subsequent re-render. The fix is to apply the
// class in `loadImageAsync`'s success handler too, where width/height
// are known.
describe('loadImageAsync — small image class on first load', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        document.body.innerHTML = '';
    });

    async function runLoad(loadResult: { url: string; width: number; height: number }) {
        const { loadImage } = await import('../../../utils/image');
        vi.mocked(loadImage).mockResolvedValueOnce(loadResult as unknown as Awaited<ReturnType<typeof loadImage>>);

        const r = makeRenderer();

        const { id } = loadImageAsync.call(
            asRenderer(r),
            { isUnknownType: false, src: 'https://example.com/fresh.png' },
            {},
        );

        // Stage the same DOM shape the renderer would have emitted:
        //   <span id={id} class="mu-inline-image mu-image-loading">
        //     <span class="mu-image-container"></span>
        //   </span>
        const wrapper = document.createElement('span');
        wrapper.id = id!;
        wrapper.classList.add('mu-inline-image', 'mu-image-loading');
        const container = document.createElement('span');
        container.classList.add('mu-image-container');
        wrapper.appendChild(container);
        document.body.appendChild(wrapper);

        // Flush the loadImage promise + the .then handler.
        await new Promise<void>(resolve => setTimeout(resolve, 0));

        return wrapper;
    }

    it('adds `mu-small-image` when loaded width is below 100px', async () => {
        const wrapper = await runLoad({ url: 'data:image/png;base64,x', width: 60, height: 200 });
        expect(wrapper.classList.contains('mu-image-success')).toBe(true);
        expect(wrapper.classList.contains('mu-small-image')).toBe(true);
    });

    it('adds `mu-small-image` when loaded height is below 100px', async () => {
        const wrapper = await runLoad({ url: 'data:image/png;base64,x', width: 300, height: 80 });
        expect(wrapper.classList.contains('mu-image-success')).toBe(true);
        expect(wrapper.classList.contains('mu-small-image')).toBe(true);
    });

    it('does NOT add `mu-small-image` when both dimensions are >= 100', async () => {
        const wrapper = await runLoad({ url: 'data:image/png;base64,x', width: 400, height: 300 });
        expect(wrapper.classList.contains('mu-image-success')).toBe(true);
        expect(wrapper.classList.contains('mu-small-image')).toBe(false);
    });
});

describe('loadImageAsync — accessible failure state on first load', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        document.body.innerHTML = '';
    });

    it('exposes the rendered failure text as the image accessible name', async () => {
        const { loadImage } = await import('../../../utils/image');
        vi.mocked(loadImage).mockRejectedValueOnce(new Error('image unavailable'));
        const r = makeRenderer();

        const { id } = loadImageAsync.call(
            asRenderer(r),
            { isUnknownType: false, src: 'https://example.com/broken.png' },
            { alt: 'Descriptive broken image alternative' },
        );

        const wrapper = document.createElement('span');
        wrapper.id = id!;
        wrapper.classList.add('mu-inline-image', 'mu-image-loading');
        wrapper.setAttribute(
            'fail-text',
            'Load image failed: Descriptive broken image alternative',
        );
        wrapper.appendChild(document.createElement('span'));
        document.body.appendChild(wrapper);

        await new Promise<void>(resolve => setTimeout(resolve, 0));

        expect(wrapper.getAttribute('role')).toBe('img');
        expect(wrapper.getAttribute('aria-label')).toBe(
            'Load image failed: Descriptive broken image alternative',
        );
    });
});

// Regression for #4991: an SVG carrying only a `viewBox` has no intrinsic
// size, so Chromium resolves its used width against the containing block —
// and `.mu-image-container` is shrink-to-fit, so that width collapses to 0 and
// the image renders as nothing. Pinning the measured width (the CSS default
// object size the browser fell back to) gives the container a width to shrink
// to. Images that carry a size of their own are left alone, as are images
// whose attributes already state one.
describe('loadImageAsync — pins a width for images with no intrinsic size', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        document.body.innerHTML = '';
    });

    async function runLoad(
        loadResult: { url: string; width: number; height: number },
        attrs: Record<string, string> = {},
    ) {
        const { loadImage } = await import('../../../utils/image');
        vi.mocked(loadImage).mockResolvedValueOnce(
            loadResult as unknown as Awaited<ReturnType<typeof loadImage>>,
        );

        const r = makeRenderer();
        const { id } = loadImageAsync.call(
            asRenderer(r),
            { isUnknownType: false, src: 'https://example.com/diagram.svg' },
            attrs,
        );

        const wrapper = document.createElement('span');
        wrapper.id = id!;
        wrapper.classList.add('mu-inline-image', 'mu-image-loading');
        const container = document.createElement('span');
        container.classList.add('mu-image-container');
        wrapper.appendChild(container);
        document.body.appendChild(wrapper);

        await new Promise<void>(resolve => setTimeout(resolve, 0));

        return wrapper.querySelector('img')!;
    }

    it('honors numeric dimensions from inline HTML on first load', async () => {
        const img = await runLoad(
            { url: 'https://example.com/test.png', width: 100, height: 50 },
            { width: '80', height: '40' },
        );
        expect(img.getAttribute('width')).toBe('80');
        expect(img.getAttribute('height')).toBe('40');
    });

    it('pins the measured width when the browser fell back to its default object size', async () => {
        const img = await runLoad({
            url: 'https://example.com/diagram.svg',
            width: 300,
            height: 136,
        });
        expect(img.style.width).toBe('300px');
    });

    it('leaves an image that has an intrinsic size alone', async () => {
        const img = await runLoad({
            url: 'https://example.com/photo.png',
            width: 800,
            height: 600,
        });
        expect(img.style.width).toBe('');
    });

    it('does not override a width stated by the image attributes', async () => {
        const img = await runLoad(
            { url: 'https://example.com/diagram.svg', width: 300, height: 136 },
            { width: '80' },
        );
        expect(img.style.width).toBe('');
        expect(img.getAttribute('width')).toBe('80');
    });

    it('does not pin when the attributes state a height — the ratio then gives a width', async () => {
        const img = await runLoad(
            { url: 'https://example.com/diagram.svg', width: 300, height: 136 },
            { height: '90' },
        );
        expect(img.style.width).toBe('');
    });
});
