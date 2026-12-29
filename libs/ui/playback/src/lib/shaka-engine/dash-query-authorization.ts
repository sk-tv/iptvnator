import type { ShakaRequestFilter } from './shaka-module.types';

const OPT_IN_PREFIX = '#iptvnator-forward-query=';
const PARAMETER_NAME = /^[A-Za-z0-9_.~-]{1,64}$/;
const MANIFEST_REQUEST = 0;
const SEGMENT_REQUEST = 1;

interface QueryPair {
    name: string;
    raw: string;
    hasValue: boolean;
}

function queryPairs(url: string): QueryPair[] {
    const withoutFragment = url.split('#', 1)[0];
    const queryIndex = withoutFragment.indexOf('?');
    if (queryIndex === -1) return [];

    return withoutFragment
        .slice(queryIndex + 1)
        .split('&')
        .flatMap((raw) => {
            const separator = raw.indexOf('=');
            const rawName = separator === -1 ? raw : raw.slice(0, separator);
            try {
                const name = decodeURIComponent(rawName);
                return PARAMETER_NAME.test(name)
                    ? [{
                          name,
                          raw,
                          hasValue: separator >= 0 && separator < raw.length - 1,
                      }]
                    : [];
            } catch {
                return [];
            }
        });
}

function httpsOrigin(url: string): string | undefined {
    try {
        const parsed = new URL(url);
        if (
            parsed.protocol === 'https:' &&
            !parsed.username &&
            !parsed.password
        ) {
            return parsed.origin;
        }
    } catch {
        // Malformed and relative request URLs are not eligible.
    }
    return undefined;
}

function optedInNames(fragment: string): string[] {
    try {
        const names = decodeURIComponent(
            fragment.slice(OPT_IN_PREFIX.length)
        ).split(',');
        if (
            names.length === 0 ||
            names.length > 16 ||
            names.some((name) => !PARAMETER_NAME.test(name))
        ) {
            return [];
        }
        return [...new Set(names)];
    } catch {
        return [];
    }
}

function selectedPairs(url: string, names: string[]): QueryPair[] {
    const pairs = queryPairs(url);
    return names.flatMap((name) => {
        const matches = pairs.filter((pair) => pair.name === name);
        // A duplicate or valueless source parameter is ambiguous. Never copy it.
        return matches.length === 1 && matches[0].hasValue ? matches : [];
    });
}

function appendMissingPairs(uri: string, pairs: QueryPair[]): string {
    const existing = new Set(queryPairs(uri).map(({ name }) => name));
    const missing = pairs.filter(({ name }) => !existing.has(name));
    if (missing.length === 0) return uri;

    const hashIndex = uri.indexOf('#');
    const base = hashIndex === -1 ? uri : uri.slice(0, hashIndex);
    const hash = hashIndex === -1 ? '' : uri.slice(hashIndex);
    const separator = base.includes('?')
        ? /[?&]$/.test(base)
            ? ''
            : '&'
        : '?';
    return base + separator + missing.map(({ raw }) => raw).join('&') + hash;
}

/**
 * Opt in per manifest using a client-only fragment with an explicit allowlist
 * of query parameter names. Only already-present values are carried forward,
 * byte-for-byte, to absolute HTTPS URLs on the original manifest origin.
 */
export function createDashQueryAuthorization(url: string): {
    manifestUrl: string;
    filter: ShakaRequestFilter;
} {
    const hashIndex = url.indexOf('#');
    const fragment = hashIndex === -1 ? '' : url.slice(hashIndex);
    const optedIn = fragment.startsWith(OPT_IN_PREFIX);
    const manifestUrl = optedIn ? url.slice(0, hashIndex) : url;
    const origin = optedIn ? httpsOrigin(manifestUrl) : undefined;
    const pairs = origin
        ? selectedPairs(manifestUrl, optedInNames(fragment))
        : [];

    return {
        manifestUrl,
        filter: (type, request) => {
            // Do not set a Cookie header or enable cross-origin credentials.
            request.allowCrossSiteCredentials = false;
            if (
                !origin ||
                !pairs.length ||
                (type !== MANIFEST_REQUEST && type !== SEGMENT_REQUEST) ||
                !request.uris
            ) {
                return;
            }
            request.uris = request.uris.map((uri) =>
                httpsOrigin(uri) === origin
                    ? appendMissingPairs(uri, pairs)
                    : uri
            );
        },
    };
}
