/** The Express entry's rules: CORS, helmet's headers, trust proxy, the body cap and the timeouts. */
import { configUseFailures, hexagonalRoot } from '../../config-value.ts';
import { braceBlock, evalProduct } from '../../source.ts';
import type { SecurityContext } from '../group.ts';
import type { SharedSecurityOptions } from './options.ts';

/**
 * True when a CSP `script-src` list carries neither unsafe token. Per directive:
 * `unsafe-inline` is accepted on `style-src` for Vue's `:style`.
 *
 * @param directives The `scriptSrc: [...]` array body or an nginx `script-src …` run.
 */
export const scriptSrcClean = (directives: string): boolean => !/unsafe-inline|unsafe-eval/.test(directives);

export function checkEntry(
    { entry, config, architecture, compositionRoot }: SharedSecurityOptions,
    { code, fail }: SecurityContext,
): void {
    const entrySource = code(entry);
    const configSource = code(config);
    // An anchor holds the root, so it is never missing here.
    const { root } = hexagonalRoot(architecture, compositionRoot, code);
    /** A value a hexagonal adapter is handed: read as `deps.<key>`, filled by the root from config. */
    const handed = (key: string, context: RegExp, unread: { what: string; why: string }): void => {
        const reads = [{ source: entrySource, context, unread }];
        for (const f of configUseFailures({ architecture, file: entry, values: [{ key, reads }], root })) {
            fail(f.file, f.what, f.why);
        }
    };

    // ── 2. CORS is the configured allowlist ──────────────────────────────────
    const cors = {
        what: 'does not set the CORS origin from config',
        why: "`origin: '*'` lets any site on the internet call this API with the browser's credentials attached. The allowlist has to come from config so it differs between environments.",
    };
    if (/origin\s*:\s*['"]\*['"]/.test(entrySource)) fail(entry, cors.what, cors.why);
    else if (root !== null) handed('corsOrigin', /cors\(\s*\{[\s\S]*?origin\s*:\s*/, cors);
    else if (!/cors\(\s*\{[\s\S]*?origin\s*:\s*config\./.test(entrySource)) fail(entry, cors.what, cors.why);

    // ── 3. helmet CSP ────────────────────────────────────────────────────────
    const cspMissing = [
        { key: 'defaultSrc', want: "'self'", re: /defaultSrc:\s*\["'(?:self|none)'"\]/ },
        { key: 'objectSrc', want: "'none'", re: /objectSrc:\s*\["'none'"\]/ },
        { key: 'frameAncestors', want: "'none'", re: /frameAncestors:\s*\["'none'"\]/ },
    ].filter((directive) => !directive.re.test(entrySource));

    if (cspMissing.length > 0) {
        fail(
            entry,
            `helmet CSP does not lock ${cspMissing.map((d) => d.key).join(', ')}`,
            'These three are what stop a page from loading scripts off another origin, embedding a Flash-era plugin object, and being framed by a clickjacking site.',
        );
    }

    const helmetScriptSrc = /scriptSrc\s*:\s*\[([^\]]*)\]/.exec(entrySource)?.[1] ?? '';
    if (!scriptSrcClean(helmetScriptSrc)) {
        fail(
            entry,
            'helmet CSP `script-src` allows unsafe-inline or unsafe-eval',
            'Either one gives injected markup a way to execute, which is the single thing CSP exists to prevent. `style-src` may carry `unsafe-inline` as a documented exception; `script-src` may not.',
        );
    }

    // ── 4. HSTS + Permissions-Policy ─────────────────────────────────────────
    // Read from the brace-balanced block, not the first `maxAge:` in the file.
    const hsts = braceBlock(entrySource, /strictTransportSecurity\s*:\s*\{/);
    const maxAge = Number((/maxAge:\s*([\d_]+)/.exec(hsts)?.[1] ?? '0').replace(/_/g, ''));

    if (maxAge < 31_536_000 || !/includeSubDomains:\s*true/.test(hsts)) {
        fail(
            entry,
            `helmet HSTS is ${maxAge === 0 ? 'not set' : `max-age=${maxAge}`} without a full year and includeSubDomains`,
            'HSTS is what closes the first-request downgrade window a TLS floor cannot. Under a year, or without subdomains, the window stays open on exactly the requests an attacker picks.',
        );
    }
    if (!/preload:\s*(?:true|false)/.test(hsts)) {
        fail(
            entry,
            'helmet HSTS leaves `preload` to the library default',
            'Preloading is hard to reverse and forces HTTPS on every present and future subdomain. Writing `preload: false` records that the decision was made; omitting the key leaves nothing showing it was ever considered.',
        );
    }
    if (!entrySource.includes('Permissions-Policy')) {
        fail(
            entry,
            'sends no Permissions-Policy header',
            'Camera, microphone and geolocation stay available to anything that gets script onto the page until this header turns them off.',
        );
    }

    // ── 5. helmet's three fixed headers ──────────────────────────────────────
    const fixedMissing = [];
    if (!/frameguard:\s*\{\s*action:\s*['"]deny['"]/.test(entrySource)) {
        fixedMissing.push("frameguard: { action: 'deny' }");
    }
    if (!/noSniff:\s*true/.test(entrySource)) fixedMissing.push('noSniff: true');
    if (!/referrerPolicy:\s*\{\s*policy:\s*['"](?:strict-origin-when-cross-origin|no-referrer)['"]/.test(entrySource)) {
        fixedMissing.push('referrerPolicy: strict-origin-when-cross-origin | no-referrer');
    }
    if (fixedMissing.length > 0) {
        fail(
            entry,
            `helmet does not explicitly set ${fixedMissing.join(', ')}`,
            'Each is one line and each has a default that has moved between helmet majors. Written out, an upgrade cannot quietly change what the app sends.',
        );
    }

    // ── 6. trust proxy is a hop COUNT ────────────────────────────────────────
    const trustArg = /app\.set\(\s*['"]trust proxy['"]\s*,\s*([^)]+?)\s*\)/.exec(entrySource)?.[1];
    const trust = {
        what:
            trustArg === undefined
                ? "does not call app.set('trust proxy', …)"
                : `sets \`trust proxy\` to \`${trustArg}\``,
        why: 'It must be the validated numeric hop count from config. With `true`, a client can prepend its own X-Forwarded-For entry and become any IP it likes — defeating every rate limit, dedup and IP-bound token at once.',
    };
    if (root !== null) handed('trustProxyHops', /app\.set\(\s*['"]trust proxy['"]\s*,\s*/, trust);
    else if (trustArg?.startsWith('config.') !== true) fail(entry, trust.what, trust.why);
    if (
        !/TRUST_PROXY_HOPS:\s*z\.coerce\.number\(\)[\s\S]{0,120}?\.int\(\)[\s\S]{0,80}?\.nonnegative\(\)/.test(
            configSource,
        )
    ) {
        fail(
            config,
            'does not validate TRUST_PROXY_HOPS as a non-negative integer',
            'A hop count that parses as NaN, or as a boolean, makes Express fall back to trusting everything — the exact state the rule above exists to prevent.',
        );
    }

    // ── 7. Request-size cap ──────────────────────────────────────────────────
    const limit = /express\.json\(\s*\{[^}]*limit:\s*['"]([^'"]+)['"]/.exec(entrySource)?.[1];
    const unit = (value: string): number => (/mb$/i.test(value) ? 1024 * 1024 : /kb$/i.test(value) ? 1024 : 1);
    const bytes = limit === undefined ? 0 : Number(limit.replace(/[a-z]+$/i, '')) * unit(limit);

    if (bytes <= 0 || bytes > 10 * 1024 * 1024) {
        fail(
            entry,
            limit === undefined ? 'passes no `limit` to express.json()' : `caps JSON bodies at \`${limit}\``,
            'Without a cap, one request can buffer as much memory as the client is willing to send. The standard caps JSON at 10 MB; file uploads go through a streaming route, not through the JSON parser.',
        );
    }

    // ── 8. Protocol-attack timeouts ──────────────────────────────────────────
    // Absent and `= 0` are reported separately. A hexagonal root creates the server, so it sets them.
    const server = root ?? { file: entry, source: entrySource };
    const headersExpr = /server\.headersTimeout\s*=\s*([\d_*\s]+);/.exec(server.source)?.[1];
    const requestExpr = /server\.requestTimeout\s*=\s*([\d_*\s]+);/.exec(server.source)?.[1];
    const headersTimeout = evalProduct(headersExpr);
    const requestTimeout = evalProduct(requestExpr);

    if (headersTimeout <= 0 || headersTimeout > 60_000) {
        fail(
            server.file,
            headersExpr === undefined
                ? 'does not set server.headersTimeout'
                : `sets server.headersTimeout to ${headersTimeout} ms`,
            'Slowloris holds sockets open by dribbling out headers. This is the only timeout that bounds it, and its default has moved across Node majors — so it is set explicitly, at a minute or less.',
        );
    }
    if (requestTimeout <= 0) {
        fail(
            server.file,
            requestExpr === undefined ? 'does not set server.requestTimeout' : 'sets server.requestTimeout to 0',
            'Zero disables it. A slow POST then holds a connection for as long as it likes, which is the other half of the same attack.',
        );
    }
}
