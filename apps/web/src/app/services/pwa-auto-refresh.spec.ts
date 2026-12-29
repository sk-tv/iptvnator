import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { startPwaAutoRefresh } from './pwa-auto-refresh';

const HOUR = 60 * 60 * 1000;
const MINUTE = 60 * 1000;
const NOW = Date.parse('2026-01-01T12:00:00Z');

function source(id: string, overrides: Partial<PlaylistMeta> = {}): PlaylistMeta {
    return {
        _id: id,
        title: id,
        count: 1,
        url: 'https://provider.test/' + id + '.m3u',
        importDate: new Date(NOW - 12 * HOUR).toISOString(),
        autoRefresh: true,
        ...overrides,
    };
}

describe('PWA auto-refresh', () => {
    let stop: (() => void) | undefined;
    let playlists: PlaylistMeta[];
    let visibility: DocumentVisibilityState;
    const refresh = jest.fn<
        Promise<'refreshed' | 'failed' | 'skipped'>,
        [PlaylistMeta]
    >();

    const start = () => {
        stop = startPwaAutoRefresh({ getPlaylists: () => playlists, refresh });
        return jest.advanceTimersByTimeAsync(0);
    };

    beforeEach(() => {
        jest.useFakeTimers({ now: NOW });
        refresh.mockReset();
        refresh.mockResolvedValue('refreshed');
        playlists = [];
        visibility = 'visible';
        jest.spyOn(document, 'visibilityState', 'get').mockImplementation(
            () => visibility
        );
    });

    afterEach(() => {
        stop?.();
        stop = undefined;
        jest.restoreAllMocks();
        jest.useRealTimers();
    });

    it('refreshes only opted-in, due remote M3U sources', async () => {
        const due = source('due');
        const refreshed = source('recent', { updateDate: NOW - HOUR });
        const later = source('later', { updateDate: NOW - 12 * HOUR + MINUTE });
        playlists = [
            due,
            refreshed,
            later,
            source('off', { autoRefresh: false }),
            source('file', { url: undefined, filePath: '/list.m3u' }),
            source('portal', { portalUrl: 'https://portal.test' }),
            source('xtream', { serverUrl: 'https://portal.test' }),
        ];
        await start();
        expect(refresh.mock.calls).toEqual([[due]]);
        await jest.advanceTimersByTimeAsync(MINUTE);
        expect(refresh.mock.calls).toEqual([[due], [later]]);
    });

    it('backs off failures and retries busy sources at the next check', async () => {
        const failed = source('failed');
        const busy = source('busy');
        playlists = [failed, busy];
        refresh.mockResolvedValueOnce('failed').mockResolvedValueOnce('skipped');
        await start();
        await jest.advanceTimersByTimeAsync(MINUTE);
        expect(refresh.mock.calls).toEqual([[failed], [busy], [busy]]);
        await jest.advanceTimersByTimeAsync(HOUR - MINUTE);
        expect(refresh.mock.calls).toEqual([[failed], [busy], [busy], [failed]]);
        await jest.advanceTimersByTimeAsync(11 * HOUR);
        expect(refresh).toHaveBeenCalledTimes(4);
    });

    it('waits until visible and checks immediately on return', async () => {
        const due = source('due');
        playlists = [due];
        visibility = 'hidden';
        await start();
        await jest.advanceTimersByTimeAsync(HOUR);
        expect(refresh).not.toHaveBeenCalled();
        visibility = 'visible';
        document.dispatchEvent(new Event('visibilitychange'));
        await jest.advanceTimersByTimeAsync(0);
        expect(refresh.mock.calls).toEqual([[due]]);
        stop?.();
        await jest.advanceTimersByTimeAsync(24 * HOUR);
        window.dispatchEvent(new Event('online'));
        expect(refresh).toHaveBeenCalledTimes(1);
    });

    it('does not overlap checks and respects changes while refreshing', async () => {
        const first = source('first');
        const second = source('second');
        const third = source('third');
        playlists = [first, second, third];
        let finish: (outcome: 'refreshed') => void = () => undefined;
        refresh.mockImplementationOnce(
            () => new Promise((resolve) => {
                finish = resolve;
            })
        );
        await start();
        window.dispatchEvent(new Event('online'));
        await jest.advanceTimersByTimeAsync(5 * MINUTE);
        expect(refresh.mock.calls).toEqual([[first]]);
        playlists = [
            first,
            { ...second, autoRefresh: false },
            { ...third, url: 'https://provider.test/edited.m3u' },
        ];
        finish('refreshed');
        await jest.advanceTimersByTimeAsync(0);
        expect(refresh.mock.calls).toEqual([[first], [playlists[2]]]);
    });

    it('picks up newly enabled sources without restarting the app', async () => {
        playlists = [source('new', { autoRefresh: false })];
        await start();
        expect(refresh).not.toHaveBeenCalled();
        playlists = [source('new')];
        await jest.advanceTimersByTimeAsync(MINUTE);
        expect(refresh.mock.calls).toEqual([[playlists[0]]]);
    });

    it('waits another 12 hours after a successful refresh', async () => {
        playlists = [source('due')];
        await start();
        await jest.advanceTimersByTimeAsync(12 * HOUR - MINUTE);
        expect(refresh).toHaveBeenCalledTimes(1);
        await jest.advanceTimersByTimeAsync(MINUTE);
        expect(refresh).toHaveBeenCalledTimes(2);
    });

    it('continues to later sources when a refresh rejects', async () => {
        playlists = [source('failed'), source('next')];
        refresh.mockRejectedValueOnce(new Error('network failure'));
        await start();
        expect(refresh.mock.calls).toEqual([[playlists[0]], [playlists[1]]]);
    });
});
