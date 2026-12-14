/** The rules at the edge: escapeHtml, the reverse proxy, the TLS floor, the open mounts and the file routes. */
import { balancedClose, braceBlock, callsOnly } from '../../source.ts';
import type { SecurityContext } from '../group.ts';
import { scriptSrcClean } from './entry.ts';
import type { FileRoute, SharedSecurityOptions } from './options.ts';

/** The six headers a reverse proxy has to repeat in every `location` block. */
const PROXY_HEADERS = [
    'X-Frame-Options',
    'X-Content-Type-Options',
    'Referrer-Policy',
    'Permissions-Policy',
    'Content-Security-Policy',
    'Strict-Transport-Security',
];

/** Rule 19. */
export function checkEscapeHtml({ auth }: SharedSecurityOptions, { code, fail }: SecurityContext): void {
    // ── 19. escapeHtml, where the server renders HTML ────────────────────────
    // Optional: only where the server renders HTML.
    if (auth.escapeHtmlFile === undefined) return;
    const source = code(auth.escapeHtmlFile);
    const escapeFn = braceBlock(source, /function escapeHtml/);
    const uncoveredChars = ['&amp;', '&lt;', '&gt;', '&quot;', '&#x27;'].filter((entity) => !escapeFn.includes(entity));
    if (uncoveredChars.length > 0) {
        fail(
            auth.escapeHtmlFile,
            `escapeHtml() does not emit ${uncoveredChars.join(', ')}`,
            'All five OWASP characters or none: escaping four of them leaves one attribute-breaking character, which is all an injected payload needs.',
        );
    }
}

/** Rules 21–24. */
export function checkEdge(
    { entry, auth, nginx, traefik, unauthenticatedMounts, fileRoutes = [] }: SharedSecurityOptions,
    { code, read, fail, counts }: SecurityContext,
): void {
    // ── 21. The reverse proxy repeats every header ──────────────────────────
    // Optional: only where the repo ships a proxy config.
    if (nginx !== undefined) {
        const source = read(nginx).replace(/^\s*#.*$/gm, '');
        const blocks = nginxLocations(source);
        counts.locations = blocks.length;

        for (const block of blocks) {
            const missing = PROXY_HEADERS.filter((header) => !block.body.includes(header));
            if (missing.length > 0) {
                fail(
                    nginx,
                    `\`${block.name}\` is missing ${missing.join(', ')}`,
                    'nginx `add_header` does not inherit into a block that sets any header of its own, so one location with its own cache header silently loses all six. They are repeated in every block for that reason.',
                );
            }
        }

        const nginxScriptSrc = /script-src([^;"]*)/.exec(source)?.[1] ?? '';
        if (!scriptSrcClean(nginxScriptSrc)) {
            fail(
                nginx,
                'the proxy CSP `script-src` allows unsafe-inline or unsafe-eval',
                'The proxy header is the one the browser gets for the static app. A strict policy on the API and a loose one here protects nothing.',
            );
        }
    }

    // ── 22. The TLS floor is pinned and referenced ──────────────────────────
    if (traefik !== undefined) {
        if (!/minVersion:\s*VersionTLS1[23]/.test(read(traefik.tlsOption))) {
            fail(
                traefik.tlsOption,
                'does not pin a TLS 1.2 floor',
                'Traefik does not do this by default. Without the pin the edge negotiates whatever the client asks for, including versions with known downgrade attacks.',
            );
        }
        const ingress = read(traefik.ingress);
        if (!ingress.includes('options:') || !ingress.includes(traefik.optionName)) {
            fail(
                traefik.ingress,
                `does not reference the \`${traefik.optionName}\` TLSOption`,
                'A TLSOption nothing references is a file that passes review and changes nothing about what the edge accepts.',
            );
        }
    }

    // ── 23. Only the named mounts are unauthenticated ───────────────────────
    // Optional: only where auth is applied at the mount.
    if (unauthenticatedMounts !== undefined) {
        const mounted = [...code(entry).matchAll(/app\.use\(\s*['"](\/[^'"]*)['"][^\n]*\)/g)]
            .filter((match) => !match[0].includes(auth.requireAuth ?? 'requireAuth'))
            .map((match) => match[1] ?? '');
        const unexpected = mounted.filter((mount) => !unauthenticatedMounts.includes(mount));
        const gone = unauthenticatedMounts.filter((mount) => !mounted.includes(mount));

        if (unexpected.length > 0) {
            fail(
                entry,
                `mounts ${unexpected.join(', ')} without requireAuth`,
                'The credential surface has to be open — you cannot require a token to obtain one. Anything else is a data route that lost its guard, and it looks exactly like the ten lines above it.',
            );
        }
        if (gone.length > 0) {
            fail(
                entry,
                `no longer mounts ${gone.join(', ')} at all`,
                'The list of deliberately open mounts is only worth anything while it matches reality. A stale entry hides the next addition to it.',
            );
        }
    }

    // ── 24. An unauthenticated static-file route keeps its stand-in controls ─
    for (const route of fileRoutes) {
        const source = callsOnly(code(route.file));
        const unchecked = uncheckedSegments(source, route, code);
        if (unchecked.length > 0) {
            fail(
                route.file,
                `no longer validates every path segment against a regex (${unchecked.join(', ')})`,
                `${route.why} Each control stands in for the authentication this route does not have: a pattern that cannot express a separator or a \`..\` segment makes traversal unreachable before sendFile is asked anything.`,
            );
        }
        const controls = [
            {
                what: 'confines sendFile to a root',
                re: /root:\s*\w/,
                why: 'root confinement is what turns a path that did get through into a 404 instead of a file read',
            },
            {
                what: 'denies dotfiles',
                re: /dotfiles:\s*['"]deny['"]/,
                why: 'without it the route serves `.env` and `.git/config` from inside that root',
            },
            {
                what: 'checks the request origin',
                re: route.originCheck ?? /isSameOrigin\s*\(/,
                why: 'an <img> carries no token, so the origin is the only thing distinguishing the app from a scraper',
            },
            // Two tokens: the policy string is usually a constant declared elsewhere.
            {
                what: 'sets a Content-Security-Policy on the response',
                re: /Content-Security-Policy/,
                why: 'an SVG served from this origin is a document, not a picture — it runs whatever it contains unless the response forbids it',
            },
            {
                what: 'sandboxes that policy',
                re: /\bsandbox\b/,
                why: 'the `sandbox` directive is the half that denies the document its own origin, and a CSP without it still lets the SVG talk back',
            },
        ].filter((control) => !control.re.test(source));

        for (const control of controls) {
            fail(
                route.file,
                `no longer ${control.what}`,
                `${route.why} Each control stands in for the authentication this route does not have: ${control.why}.`,
            );
        }
    }
}

/**
 * Every `location … { … }` block of an nginx config, brace-balanced.
 *
 * @param source Comment-stripped nginx configuration.
 */
function nginxLocations(source: string): { name: string; body: string }[] {
    const blocks: { name: string; body: string }[] = [];
    let i = 0;

    while ((i = source.indexOf('location', i)) !== -1) {
        const open = source.indexOf('{', i);
        const close = open === -1 ? -1 : balancedClose(source, open, '{', '}');
        if (close === -1) break;
        blocks.push({ name: source.slice(i, open).trim(), body: source.slice(open, close) });
        i = close + 1;
    }

    return blocks;
}

/**
 * The `:segments` of a file route that no `z.string().regex(…)` checks. The
 * schema is read from the route file, or from the module `params` names — in
 * which case the route must also hand that schema to its validator.
 *
 * @returns The unchecked segments, `:name` each; `params` itself when the route never validates with it.
 */
function uncheckedSegments(source: string, route: FileRoute, code: (rel: string) => string): string[] {
    const segments = [...source.matchAll(/\.(?:get|head)\(\s*['"`]([^'"`]+)['"`]/g)].flatMap((m) =>
        [...(m[1] ?? '').matchAll(/:(\w+)/g)].map((s) => s[1] ?? ''),
    );
    let schema = source;
    if (route.params !== undefined) {
        const { file, schema: name } = route.params;
        const escaped = RegExp.escape(name);
        if (!new RegExp(String.raw`\bparams:\s*${escaped}\b`).test(source)) return [`params: ${name}`];
        schema = braceBlock(code(file), new RegExp(String.raw`export const ${escaped}\s*=\s*z\.object\(\s*\{`));
    }
    if (segments.length === 0) return schema.includes('z.string().regex(') ? [] : ['every segment'];
    return segments
        .filter((name) => !new RegExp(String.raw`\b${RegExp.escape(name)}:\s*z\.string\(\)\.regex\(`).test(schema))
        .map((name) => `:${name}`);
}
