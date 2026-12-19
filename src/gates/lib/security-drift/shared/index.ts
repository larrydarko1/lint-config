/**
 * The security rules every backend shares, whatever it stores data in: the Express entry, the
 * request sanitizer, the credentials, login and the edge. A backend with no database runs these
 * alone.
 */
import { COMPOSITION_ROOT } from '../../config-value.ts';
import { plural } from '../../report.ts';
import type { SecurityAnchor, SecurityGroup } from '../group.ts';
import { checkCredentials, checkJwtCalls, checkPlaceholders } from './credentials.ts';
import { checkEdge, checkEscapeHtml } from './edge.ts';
import { checkEntry } from './entry.ts';
import { checkLogin, checkResetLifetime } from './login.ts';
import { THROTTLE_FNS, type PasswordReset, type SharedSecurityOptions } from './options.ts';
import { checkSanitizer } from './sanitizer.ts';

export const sharedSecurity: SecurityGroup<SharedSecurityOptions> = {
    anchors: ({
        entry,
        architecture,
        compositionRoot,
        config,
        envModule,
        auth,
        nginx,
        traefik,
        fileRoutes = [],
    }): SecurityAnchor[] => [
        { file: entry, contains: ['helmet(', 'cors(', 'strictTransportSecurity'] },
        // A hexagonal root creates the server, so the timeouts are read there.
        ...(architecture === 'hexagonal'
            ? [{ file: compositionRoot ?? COMPOSITION_ROOT, contains: [['createServer(', '.listen(']] }]
            : []),
        { file: config, contains: ['argon2:', 'memoryCost'] },
        { file: envModule, contains: ['DEV_PLACEHOLDERS'] },
        { file: auth.cookieFile, contains: [auth.cookieFn ?? 'function setRefreshCookie'] },
        ...(auth.hasherFile === undefined
            ? [{ file: auth.tokensFile, contains: ['DUMMY_HASH', exported(auth.loginFn ?? 'loginUser')] }]
            : [
                  { file: auth.tokensFile, contains: [exported(auth.loginFn ?? 'loginUser')] },
                  { file: auth.hasherFile, contains: ['DUMMY_HASH'] },
              ]),
        { file: auth.rotateFile ?? auth.tokensFile, contains: [exported(auth.rotateFn ?? 'rotateRefreshToken')] },
        ...(auth.tokenStore === undefined ? [] : [{ file: auth.tokenStore, contains: [] }]),
        { file: auth.throttleFile, contains: [throttleLandmark(auth.throttleFns?.[0] ?? THROTTLE_FNS[0] ?? '')] },
        { file: auth.schemasFile, contains: [auth.passwordSchema ?? 'passwordSchema'] },
        { file: auth.sanitizer.file, contains: [`export function ${auth.sanitizer.fn}`] },
        ...(auth.escapeHtmlFile === undefined
            ? []
            : [{ file: auth.escapeHtmlFile, contains: ['function escapeHtml'] }]),
        ...(auth.passwordReset === undefined ? [] : resetAnchors(auth.passwordReset)),
        ...(nginx === undefined ? [] : [{ file: nginx, contains: ['location'] }]),
        ...(traefik === undefined
            ? []
            : [
                  { file: traefik.tlsOption, contains: ['kind: TLSOption'] },
                  { file: traefik.ingress, contains: ['kind: IngressRoute'] },
              ]),
        ...fileRoutes.map((route) => ({ file: route.file, contains: ['sendFile'] })),
        ...fileRoutes.flatMap((route) =>
            route.params === undefined
                ? []
                : [{ file: route.params.file, contains: [`export const ${route.params.schema} =`] }],
        ),
    ],
    inspect: (options, context): void => {
        const backend = context.sources(options.backendDirs, /\.ts$/);
        context.counts.backend = backend.length;

        checkJwtCalls(backend, context);
        checkEntry(options, context);
        checkSanitizer(options, context);
        checkCredentials(options, context);
        checkPlaceholders(options, context);
        checkLogin(options, backend, context);
        checkEscapeHtml(options, context);
        checkResetLifetime(options, context);
        checkEdge(options, context);
    },
    checked: (counts): string[] => [
        'headers and CSP locked',
        'the proxy trusted by hop count',
        'the sanitizer refusing prototype keys',
        'Argon2 at the OWASP floor and matching its dummy hash',
        `the throttle failing open on ${plural(counts.throttleCalls, 'derived key', 'derived keys')}`,
        'rotation ceilinged',
    ],
};

/** Where a reset token is redeemed, where it is issued when that is another file, its store adapter, and where its lifetime is set. */
function resetAnchors({ file, resetFn, requestFile, requestFn, store, ttlFile }: PasswordReset): SecurityAnchor[] {
    return [
        { file, contains: [exported(resetFn ?? 'resetPassword')] },
        ...(requestFile === undefined
            ? []
            : [{ file: requestFile, contains: [exported(requestFn ?? 'forgotPassword')] }]),
        ...(store === undefined ? [] : [{ file: store, contains: [] }]),
        ...(ttlFile === undefined ? [] : [{ file: ttlFile, contains: [] }]),
    ];
}

/** A function's landmark as it is exported: declared, or a `const` factory. */
function exported(name: string): string[] {
    return [`export async function ${name}`, `export const ${name} =`];
}

/** A throttle function's landmark: declared, or an adapter's arrow property or method. */
function throttleLandmark(name: string): string[] {
    return [`export async function ${name}`, `${name}:`, `async ${name}(`];
}
