import { createDashQueryAuthorization } from './dash-query-authorization';

const manifest = 'https://provider.example/live/index.mpd';
const segment = 'https://provider.example/live/chunk.m4s';
const marker = '#iptvnator-forward-query=';

describe('DASH query authorization', () => {
    it('requires explicit opt-in and preserves ordinary fragments', () => {
        const url = manifest + '?token=sample#t=12';
        const auth = createDashQueryAuthorization(url);
        const request = { uris: [segment], allowCrossSiteCredentials: true };

        auth.filter(1, request);

        expect(auth.manifestUrl).toBe(url);
        expect(request.uris).toEqual([segment]);
        expect(request.allowCrossSiteCredentials).toBe(false);
    });

    it('strips the marker and copies only allowlisted raw query pairs', () => {
        const url = manifest + '?token=a%2fb%3D+1&signature=abc%2Bdef&private=no';
        const auth = createDashQueryAuthorization(
            url + marker + 'token,signature'
        );
        const request = { uris: [segment + '?part=1#t=2'] };

        auth.filter(1, request);

        expect(auth.manifestUrl).toBe(url);
        expect(request.uris).toEqual([
            segment + '?part=1&token=a%2fb%3D+1&signature=abc%2Bdef#t=2',
        ]);
    });

    it('preserves existing values and recognizes encoded parameter names', () => {
        const auth = createDashQueryAuthorization(
            manifest + '?%74oken=sample&sig=other' + marker + 'token,sig'
        );
        const request = { uris: [segment + '?token=segment-specific'] };

        auth.filter(1, request);

        expect(request.uris).toEqual([
            segment + '?token=segment-specific&sig=other',
        ]);
    });

    it('never adds credentials to another origin or a relative URI', () => {
        const auth = createDashQueryAuthorization(
            manifest + '?token=sample' + marker + 'token'
        );
        const uris = [
            segment,
            'https://other.example/live/chunk.m4s',
            'https://provider.example:444/live/chunk.m4s',
            'http://provider.example/live/chunk.m4s',
            'https://user@provider.example/live/chunk.m4s',
            'https://provider.example.evil.example/live/chunk.m4s',
            '/live/chunk.m4s',
            'data:text/plain,example',
        ];
        const request = { uris: [...uris] };

        auth.filter(1, request);

        expect(request.uris).toEqual([
            segment + '?token=sample',
            ...uris.slice(1),
        ]);
    });

    it('only handles manifest and segment request types', () => {
        const auth = createDashQueryAuthorization(
            manifest + '?token=sample' + marker + 'token'
        );
        for (const type of [0, 1, 2, 3, 4, 5, 6]) {
            const request = {
                uris: [segment],
                headers: { 'X-Example': 'value' },
                allowCrossSiteCredentials: true,
            };
            auth.filter(type, request);
            expect(request.uris).toEqual([
                type === 0 || type === 1 ? segment + '?token=sample' : segment,
            ]);
            expect(request.headers).toEqual({ 'X-Example': 'value' });
            expect(request.allowCrossSiteCredentials).toBe(false);
        }
    });

    it('ignores duplicate, empty and missing source parameters', () => {
        const auth = createDashQueryAuthorization(
            manifest +
                '?token=first&token=second&sig=&valid=yes' +
                marker +
                'token,sig,missing,valid'
        );
        const request = { uris: [segment] };

        auth.filter(1, request);

        expect(request.uris).toEqual([segment + '?valid=yes']);
    });

    it('rejects malformed allowlists and non-HTTPS or userinfo manifests', () => {
        for (const url of [
            manifest + '?token=sample' + marker + 'token,%invalid',
            manifest + '?token=sample' + marker + 'token,*',
            'http://provider.example/live/index.mpd?token=sample' + marker + 'token',
            'https://user@provider.example/live/index.mpd?token=sample' + marker + 'token',
        ]) {
            const auth = createDashQueryAuthorization(url);
            const request = { uris: [segment] };
            auth.filter(1, request);
            expect(request.uris).toEqual([segment]);
        }
    });

    it('appends to empty query strings without double separators and is idempotent', () => {
        const auth = createDashQueryAuthorization(
            manifest + '?token=sample' + marker + 'token'
        );
        const request = { uris: [segment + '?', segment + '?part=1&'] };
        auth.filter(1, request);
        auth.filter(1, request);

        expect(request.uris).toEqual([
            segment + '?token=sample',
            segment + '?part=1&token=sample',
        ]);
    });
});
