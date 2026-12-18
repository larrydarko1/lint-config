/**
 * Rule 4 of ws-standards: the handshake verifies the access token inside an io.use()
 * middleware, with the REST API's secret and a pinned algorithm, and reads it from
 * `handshake.auth`. The verify is inline in the gateway, or in `authModule`: a function, a
 * `const` bound to one, or an object's method (`verify: (token) => {…}`), which the gateway
 * reaches by calling `call` (default `fn`). A hexagonal gateway calls the port it is handed
 * (`deps.authenticate`), the adapter verifies with the secret it is handed (`options.secret`),
 * and the composition root builds that adapter from `config.jwt`.
 */
import type { Architecture } from '../../eslint/architecture.ts';
import type { CompositionRoot } from './config-value.ts';
import type { GateFailure } from './report.ts';
import { declaredFunction, functionParts, propertyValue, type CallSite } from './source.ts';

/** Where the handshake verify really happens, when it is not inline. */
export type AuthModule = {
    file: string;
    /** The function holding the `jwt.verify`. */
    fn: string;
    /** What the gateway calls to reach it, when not `fn` itself: a hexagonal gateway calls its port, `deps.authenticate`. */
    call?: string;
};

type HandshakeAuth = {
    architecture: Architecture | null;
    /** The gateway module, and its body, header and comments stripped. */
    gateway: string;
    body: string;
    /** The gateway's `io.use(` calls. */
    uses: CallSite[];
    authModule: AuthModule | undefined;
    /** From `hexagonalRoot`: the composition root that builds the auth adapter. */
    root: CompositionRoot | null;
    /** A file's source, comments stripped, or null when it is missing. */
    codeOf: (rel: string) => string | null;
};

/** The REST API's secret, read straight from config. */
const CONFIG_SECRET = /jwt\.verify\([\s\S]{0,200}?config\.jwt\.secret/;

/** A secret the adapter was handed: `options.secret`, never a literal or an env read. */
const HANDED_SECRET = /jwt\.verify\([^,]*,\s*(?<![\w$])[A-Za-z_$][\w$]*\.secret\b/;

/** Every handshake-auth problem, and where the verify (or the call reaching it) sits in the body, -1 for nowhere. */
export function handshakeAuthFailures(input: HandshakeAuth): { failures: GateFailure[]; verifyAt: number } {
    const { gateway, body, authModule } = input;
    const failures: GateFailure[] = [];
    const fail = (what: string, why: string): void => {
        failures.push({ file: gateway, what, why });
    };
    const inlineVerifyAt = body.indexOf('jwt.verify');
    const delegateAt = authModule === undefined ? -1 : body.indexOf(`${authModule.call ?? authModule.fn}(`);
    const verifyAt = inlineVerifyAt !== -1 ? inlineVerifyAt : delegateAt;
    const moduleSource = inlineVerifyAt !== -1 || authModule === undefined ? null : input.codeOf(authModule.file);
    const verifySource =
        inlineVerifyAt !== -1 ? body : moduleSource === null ? '' : verifyBody(moduleSource, authModule?.fn ?? '');

    if (verifyAt === -1) {
        fail(
            'no jwt.verify() on the handshake',
            `Verify the access token in an io.use() middleware${authModule === undefined ? '' : ` (inline, or through ${authModule.call ?? authModule.fn})`} and stash the user id on the socket. An unauthenticated socket must never reach a handler.`,
        );
        return { failures, verifyAt };
    }
    if (!input.uses.some((site) => verifyAt > site.index && verifyAt < site.end)) {
        fail(
            'the handshake verify is not inside an io.use() middleware',
            'Authentication belongs in io.use(), which runs before the connection is established. Anywhere else and an unauthenticated socket is already connected while it is being checked.',
        );
    }
    // A hexagonal auth adapter may verify with the secret it is handed, which the root fills from config.
    const handed = input.architecture === 'hexagonal' && moduleSource !== null && HANDED_SECRET.test(verifySource);
    if (!handed && !CONFIG_SECRET.test(verifySource)) {
        fail(
            'the handshake does not verify with `config.jwt.secret`',
            `The same secret as the REST API — a socket is not a separate trust domain, and a second secret is a second thing to rotate.${input.architecture === 'hexagonal' ? ' A hexagonal auth adapter verifies with the secret it is handed (`options.secret`), and the composition root builds it from `config.jwt`.' : ''}`,
        );
    } else if (handed && input.root !== null && !rootBuildsFromConfig(input.root.source, moduleSource)) {
        failures.push({
            file: input.root.file,
            what: `does not build the auth adapter from \`config.jwt\``,
            why: `The handshake's adapter verifies with the secret it is handed, so the composition root must call a factory exported by ${authModule?.file ?? 'the auth module'} with \`config.jwt\`. Handed anything else, a socket is checked against a secret the REST API does not use.`,
        });
    }
    if (!/jwt\.verify\([\s\S]{0,200}?algorithms:\s*\['HS256'\]/.test(verifySource)) {
        fail(
            'jwt.verify() does not pin `algorithms`',
            "Pin `{ algorithms: ['HS256'] }`. An unpinned verify accepts a token whose algorithm the attacker chose, which is how `alg: none` and the RS256-to-HS256 confusion both work.",
        );
    }
    if (!body.includes('handshake.auth')) {
        fail(
            'the handshake token is not read from `handshake.auth`',
            'Never the query string — it is written verbatim into every proxy and access log along the way.',
        );
    }
    return { failures, verifyAt };
}

/** The body of `fn` in the auth module: a function, a `const` bound to one, or an object's method or arrow property. */
function verifyBody(source: string, fn: string): string {
    const declared = declaredFunction(source, fn);
    if (declared !== null) return declared.body;
    const property = propertyValue(source, fn);
    const arrow = property === null ? null : functionParts(property);
    if (arrow !== null) return arrow.body;
    const method = new RegExp(String.raw`(?:^|[{,;]\s*)(?:async\s+)?${RegExp.escape(fn)}\s*(?=\()`, 'm').exec(source);
    if (method === null) return '';
    return functionParts(source.slice(method.index + method[0].length))?.body ?? '';
}

/** The root calls a factory the auth module exports with `config.jwt`. */
function rootBuildsFromConfig(rootSource: string, moduleSource: string): boolean {
    const factories = [...moduleSource.matchAll(/\bexport\s+(?:async\s+)?(?:function\s+|const\s+)([A-Za-z_$][\w$]*)/g)];
    return factories.some(([, name = '']) =>
        new RegExp(String.raw`\b${RegExp.escape(name)}\s*\(\s*config\.jwt\s*[,)]`).test(rootSource),
    );
}
