// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

function htmlResponse(html: string) {
    return new Response(html, {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
    });
}

describe('getPageTitle — parses <title> from HTML', () => {
    let fetchSpy: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        vi.stubGlobal('navigator', { onLine: true, userAgent: 'node-test' });
        fetchSpy = vi.fn();
        vi.stubGlobal('fetch', fetchSpy);
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('returns the <title> contents for an http(s) URL with a 200 text/html response', async () => {
        fetchSpy.mockResolvedValueOnce(
            htmlResponse('<html><head><title>Example Domain</title></head><body>x</body></html>'),
        );
        const { getPageTitle } = await import('../paste');

        const title = await getPageTitle('https://example.com/');

        expect(fetchSpy).toHaveBeenCalledTimes(1);
        expect(title).toBe('Example Domain');
    });

    it('returns empty string when URL does not start with http', async () => {
        const { getPageTitle } = await import('../paste');

        const title = await getPageTitle('file:///etc/passwd');

        expect(fetchSpy).not.toHaveBeenCalled();
        expect(title).toBe('');
    });

    it('returns empty string when offline', async () => {
        vi.stubGlobal('navigator', { onLine: false, userAgent: 'node-test' });
        const { getPageTitle } = await import('../paste');

        const title = await getPageTitle('https://example.com/');

        expect(fetchSpy).not.toHaveBeenCalled();
        expect(title).toBe('');
    });

    it('returns empty string when the response is not text/html', async () => {
        fetchSpy.mockResolvedValueOnce(
            new Response('{"hi":1}', {
                status: 200,
                headers: { 'content-type': 'application/json' },
            }),
        );
        const { getPageTitle } = await import('../paste');

        const title = await getPageTitle('https://example.com/api');

        expect(title).toBe('');
    });

    it('returns empty string on fetch error', async () => {
        fetchSpy.mockRejectedValueOnce(new Error('network'));
        const { getPageTitle } = await import('../paste');

        const title = await getPageTitle('https://example.com/');

        expect(title).toBe('');
    });

    it('recognizes host-only HTTP links and omits credentials and referrer', async () => {
        const { getPageTitle } = await import('../paste');
        fetchSpy.mockResolvedValueOnce(htmlResponse('<title> A &amp; B </title>'));
        expect(await getPageTitle('HTTPS://example.com')).toBe('A & B');
        expect(fetchSpy.mock.calls[0][1]).toMatchObject({ credentials: 'omit', referrerPolicy: 'no-referrer' });
    });

    it.each(['http:bad', 'https://', 'httpx://example.com', 'https://example.com/a b'])('does not request %s', async (url) => {
        const { getPageTitle } = await import('../paste');
        expect(await getPageTitle(url)).toBe('');
        expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('aborts a pending title request on timeout', async () => {
        const { getPageTitle } = await import('../paste');
        vi.useFakeTimers();
        fetchSpy.mockImplementation((_url, { signal }) => new Promise((_resolve, reject) => {
            signal.addEventListener('abort', () => reject(new Error('timeout')));
        }));
        const result = getPageTitle('https://example.com');
        await vi.advanceTimersByTimeAsync(1500);
        expect(await result).toBe('');
        expect(fetchSpy.mock.calls[0][1].signal.aborted).toBe(true);
        expect(vi.getTimerCount()).toBe(0);
    });
});
