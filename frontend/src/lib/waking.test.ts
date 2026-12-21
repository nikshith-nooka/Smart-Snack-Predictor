import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { getCollections, isWaking, isWakingError, retryWakingNow, WAKING_MESSAGE, WakingError } from './api';
import { ErrorState } from '../components/ui';

// What cloudflare/worker.js answers while the Hugging Face Space starts.
const WORKER_DETAIL = 'Smart Snack is waking up after a quiet spell. This can take a few minutes.';
const wakingAnswer = () => Response.json({ detail: WORKER_DETAIL, status: 503, waking: true }, { status: 503 });
const ok = () => Response.json([]);

describe('while the hosted model is waking up', () => {
    let fetchMock: ReturnType<typeof vi.fn>;
    beforeEach(() => { vi.useFakeTimers(); fetchMock = vi.fn(); vi.stubGlobal('fetch', fetchMock); });
    afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

    it('retries by itself and says so, then loads', async () => {
        fetchMock.mockImplementationOnce(wakingAnswer).mockImplementationOnce(wakingAnswer).mockImplementation(ok);
        const done = getCollections();
        await vi.advanceTimersByTimeAsync(0);
        expect(isWaking()).toBe(true);
        await vi.advanceTimersByTimeAsync(10_000);
        await expect(done).resolves.toEqual([]);
        expect(fetchMock).toHaveBeenCalledTimes(3);
        expect(isWaking()).toBe(false);
    });

    it('Retry asks again at once instead of waiting for the next timed try', async () => {
        fetchMock.mockImplementationOnce(wakingAnswer).mockImplementation(ok);
        const done = getCollections();
        await vi.advanceTimersByTimeAsync(0);
        expect(fetchMock).toHaveBeenCalledTimes(1);
        retryWakingNow();
        await vi.advanceTimersByTimeAsync(0); // no time passes
        await expect(done).resolves.toEqual([]);
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it("gives up after a while with the waking message, never the server's error text", async () => {
        fetchMock.mockImplementation(wakingAnswer);
        const done = getCollections().catch(e => e);
        await vi.advanceTimersByTimeAsync(6 * 60_000);
        const e = await done;
        expect(e).toBeInstanceOf(WakingError);
        expect(isWakingError(e)).toBe(true);
        expect(e.message).toBe(WAKING_MESSAGE);
        expect(e.message).not.toContain(WORKER_DETAIL);
        expect(isWaking()).toBe(false); // the page's own notice takes over from the banner
    });

    it('other 503s are still errors', async () => {
        fetchMock.mockImplementation(() => Response.json({ detail: 'Busy', status: 503 }, { status: 503 }));
        await expect(getCollections()).rejects.toThrow('Busy');
    });
});

describe('the waking notice every page shows', () => {
    it('is a status with an icon, the words and a Retry button, not an error', () => {
        const html = renderToStaticMarkup(createElement(ErrorState, { message: WAKING_MESSAGE, onRetry: () => undefined }));
        expect(html).toContain('role="status"');
        expect(html).not.toContain('role="alert"');
        expect(html).not.toContain('danger');
        expect(html).toContain('Waking up the model (~30 s)');
        expect(html).toMatch(/<svg[^>]*aria-hidden="true"/);
        expect(html).toMatch(/<button[^>]*>.*Retry<\/button>/);
    });

    it('leaves real errors as they were', () => {
        const html = renderToStaticMarkup(createElement(ErrorState, { message: 'Unknown category', onRetry: () => undefined }));
        expect(html).toContain('role="alert"');
        expect(html).toContain('Try again');
    });
});
