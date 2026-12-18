/**
 * Rules 3 and 6 of ws-standards: the handshake checks against the values the REST API uses.
 * The upgrade compares the origin (`allowRequest`, since CORS does not cover it), the polling
 * transport's `cors` option names it, and the client IP is counted from the right of
 * X-Forwarded-For by the Express hop count. A hexagonal gateway is handed both values, and the
 * composition root hands over `config`'s.
 */
import type { Architecture } from '../../eslint/architecture.ts';
import { configUseFailures, type ConfigRead, type ConfigValue } from './config-value.ts';
import type { GateFailure } from './report.ts';
import { propertyValue } from './source.ts';

type HandshakeFiles = {
    architecture: Architecture | null;
    /** The gateway module, and its body, header and comments stripped. */
    gateway: string;
    body: string;
    /** A hexagonal backend's composition root, when not the default. */
    compositionRoot: string | undefined;
    /** A file's source, comments stripped, or null when it is missing. */
    codeOf: (rel: string) => string | null;
};

/** Every origin and hop-count problem in the handshake. */
export function handshakeConfigFailures(files: HandshakeFiles): GateFailure[] {
    const { architecture, gateway, body, compositionRoot, codeOf } = files;
    const failures: GateFailure[] = [];
    const fail = (what: string, why: string): void => {
        failures.push({ file: gateway, what, why });
    };

    // ── 3. The origin check on the upgrade
    const originCheck = propertyValue(body, 'allowRequest');
    const originReads: ConfigRead[] = [
        {
            source: body,
            context: /cors:\s*\{[\s\S]{0,200}?origin:\s*/,
            unread: {
                what: 'the `cors` option is not `config.corsOrigin`',
                why: 'The polling-transport half of the same setting, and the same Zod-validated value the REST API uses.',
            },
        },
    ];
    if (originCheck === null) {
        fail(
            'no `allowRequest` origin check',
            'CORS does not govern a WebSocket upgrade. The `cors` option covers the polling transport only, so a client that opens with `transports: ["websocket"]` skips it entirely and any origin can hold a socket.',
        );
    } else {
        originReads.unshift({
            source: originCheck,
            unread: {
                what: '`allowRequest` does not compare against config.corsOrigin',
                why: 'The same single allowed origin as REST, from the same Zod-validated env value. Two sources for one origin is one that will disagree.',
            },
        });
    }
    const values: ConfigValue[] = [{ key: 'corsOrigin', reads: originReads }];

    // ── 6. The client IP mirrors the Express hop count
    if (/headers\[['"]x-forwarded-for['"]\]/i.test(body)) {
        values.push({ key: 'trustProxyHops', reads: hopReads(body) });
    } else {
        fail(
            'X-Forwarded-For is not parsed',
            'Socket.IO does not honour Express `trust proxy` — it has no such setting. Without parsing the header here, every rate limit keys off the proxy address and collapses to one shared bucket.',
        );
    }

    return [...failures, ...configUseFailures({ architecture, file: gateway, values, compositionRoot, codeOf })];
}

/** The hop count is the config value, and it counts back from the end of the header. */
function hopReads(body: string): ConfigRead[] {
    return [
        {
            source: body,
            unread: {
                what: 'the hop count is not `config.trustProxyHops`',
                why: 'Mirror the Express setting from the same config value. Two hop counts that can disagree eventually will, and the one that is wrong is the one nothing tests.',
            },
        },
        {
            source: body,
            context: /parts\.length\s*-\s*/,
            unread: {
                what: 'the trusted hop is not counted from the end of X-Forwarded-For',
                why: 'Proxies append, so the trusted entries are the rightmost ones. Counting from the left takes a value the client prepended and controls.',
            },
        },
    ];
}
