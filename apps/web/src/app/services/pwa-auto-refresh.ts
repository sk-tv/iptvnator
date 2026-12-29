import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import type { M3uRefreshOutcome } from '@iptvnator/playlist/shared/ui';

const REFRESH_INTERVAL_MS = 12 * 60 * 60 * 1000;
const RETRY_INTERVAL_MS = 60 * 60 * 1000;
const CHECK_INTERVAL_MS = 60 * 1000;

interface PwaAutoRefreshOptions {
    getPlaylists: () => readonly PlaylistMeta[];
    refresh: (playlist: PlaylistMeta) => Promise<M3uRefreshOutcome>;
}

interface RefreshAttempt {
    url: string;
    nextAttemptAt: number;
}

function isDue(
    playlist: PlaylistMeta,
    now: number
): playlist is PlaylistMeta & { url: string } {
    if (
        !playlist._id ||
        playlist.autoRefresh !== true ||
        !playlist.url ||
        !/^https?:\/\//i.test(playlist.url) ||
        playlist.serverUrl ||
        playlist.portalUrl
    ) {
        return false;
    }

    const updatedAt = playlist.updateDate;
    const lastRefresh =
        typeof updatedAt === 'number' &&
        Number.isFinite(updatedAt) &&
        updatedAt > 0
            ? updatedAt
            : Date.parse(playlist.importDate);
    return (
        !Number.isFinite(lastRefresh) || now - lastRefresh >= REFRESH_INTERVAL_MS
    );
}

/** Refresh opted-in remote M3U sources after 12 hours in an open web app. */
export function startPwaAutoRefresh({
    getPlaylists,
    refresh,
}: PwaAutoRefreshOptions): () => void {
    let running = false;
    let stopped = false;
    const attempts = new Map<string, RefreshAttempt>();
    const canRun = () => !stopped && document.visibilityState !== 'hidden';

    const check = async () => {
        if (running || !canRun()) return;
        running = true;

        try {
            const ids = new Set(getPlaylists().map(({ _id }) => _id));
            for (const id of attempts.keys()) {
                if (!ids.has(id)) attempts.delete(id);
            }

            for (const id of ids) {
                if (!canRun()) break;
                // A previous refresh might have changed the store. Use the
                // latest source so edits, removals and opt-outs are respected.
                const playlist = getPlaylists().find((item) => item._id === id);
                const now = Date.now();
                if (!playlist || !isDue(playlist, now)) continue;
                const url = playlist.url;
                const attempt = attempts.get(id);
                if (attempt?.url === url && now < attempt.nextAttemptAt) {
                    continue;
                }

                let outcome: M3uRefreshOutcome;
                try {
                    outcome = await refresh(playlist);
                } catch {
                    outcome = 'failed';
                }

                // Busy manual refreshes are not failures; check again soon.
                if (outcome === 'skipped') continue;
                attempts.set(id, {
                    url,
                    nextAttemptAt:
                        Date.now() +
                        (outcome === 'refreshed'
                            ? REFRESH_INTERVAL_MS
                            : RETRY_INTERVAL_MS),
                });
            }
        } finally {
            running = false;
        }
    };

    const onCheck = () => void check();
    const timer = window.setInterval(onCheck, CHECK_INTERVAL_MS);
    document.addEventListener('visibilitychange', onCheck);
    window.addEventListener('online', onCheck);
    onCheck();

    return () => {
        stopped = true;
        window.clearInterval(timer);
        document.removeEventListener('visibilitychange', onCheck);
        window.removeEventListener('online', onCheck);
    };
}
