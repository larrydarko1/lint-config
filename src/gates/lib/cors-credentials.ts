/**
 * Rule 9 of api-standards: CORS and credentials, both halves. The server allows one origin,
 * from the validated config, with credentials; the frontend's one shared HTTP client sends
 * them. A hexagonal HTTP adapter is handed the origin, so its half moves to the composition root.
 */
import type { Architecture } from '../../eslint/architecture.ts';
import { configUseFailures, hexagonalRoot } from './config-value.ts';
import type { GateFailure } from './report.ts';
import { callArgs } from './source.ts';

type CorsFiles = {
    architecture: Architecture | null;
    /** Where the app mounts `cors()`, and its source, comments stripped. */
    indexFile: string;
    index: string;
    /** A hexagonal backend's composition root, when not the default. */
    compositionRoot: string | undefined;
    /** The frontend's shared HTTP client, and the call that builds it. */
    apiClient: string | undefined;
    clientFactory: string;
    /** A file's source, comments stripped, or null when it is missing. */
    codeOf: (rel: string) => string | null;
};

/** Every CORS and credentials problem. */
export function corsFailures(files: CorsFiles): GateFailure[] {
    const { index, indexFile, apiClient, clientFactory, compositionRoot, codeOf } = files;
    const { root, failures: rootFailures } = hexagonalRoot(files.architecture, compositionRoot, codeOf);
    const failures = configUseFailures({
        architecture: files.architecture,
        file: indexFile,
        values: [
            {
                key: 'corsOrigin',
                reads: [
                    {
                        source: index,
                        context: /\borigin:\s*/,
                        unread: {
                            what: 'cors() origin is not `config.corsOrigin`',
                            why: 'The single allowed origin comes from the Zod-validated env schema. A literal or a wildcard here bypasses that validation and, with credentials:true, is a cross-origin credential leak.',
                        },
                    },
                ],
            },
        ],
        root,
    });
    failures.push(...rootFailures);
    const fail = (file: string, what: string, why: string): void => {
        failures.push({ file, what, why });
    };
    if (!/credentials:\s*true/.test(index)) {
        fail(
            indexFile,
            'cors() is missing `credentials: true`',
            'Without it the browser drops the httpOnly refresh cookie and every session silently ends at access-token expiry.',
        );
    }
    if (apiClient === undefined) return failures;
    const clientSource = codeOf(apiClient);
    if (clientSource === null) {
        fail(
            apiClient,
            'missing',
            'One HTTP client module for the whole frontend — it is where the credential setting lives.',
        );
        return failures;
    }
    // From the shared instance, not the file: a per-call `withCredentials` elsewhere must not satisfy it.
    const [construction] = callArgs(clientSource, clientFactory);
    if (construction === undefined) {
        fail(
            apiClient,
            `does not construct the shared client with \`${clientFactory})\``,
            'The credential setting is checked on the shared instance, not anywhere in the file — a per-call option cannot answer for it. Point `clientFactory` at whatever builds the singleton.',
        );
    } else if (!/withCredentials:\s*true/.test(construction)) {
        fail(
            apiClient,
            'the shared HTTP client is missing `withCredentials: true`',
            'The client half of the same setting. `credentials: true` on the server alone does nothing — the browser still withholds the cookie unless the request asks for it, so every request but the ones that opt in individually loses the session.',
        );
    }
    return failures;
}
