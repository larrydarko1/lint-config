/**
 * The login rules every database shares: the throttle, its keys, timing-uniform login, the
 * session ceiling through rotation and the reset token's lifetime. How a token is claimed,
 * revoked and stored is the database's own (mongo.ts, postgres.ts).
 */
import { exportedFn, memberFunctionBody } from '../../function-body.ts';
import {
    callArgs,
    callSites,
    callsOnly,
    catchBodies,
    evalProduct,
    fnBody,
    splitTopLevel,
    type CallSite,
} from '../../source.ts';
import type { SecurityContext } from '../group.ts';
import { THROTTLE_FNS, type SharedSecurityOptions } from './options.ts';

/** Names that hold a submitted credential, and must never key a cache entry raw. */
const CREDENTIAL_WORDS = ['email', 'username', 'password', 'identifier', 'phone'];

/** A hash verified against the dummy when there is none. */
const DUMMY_FALLBACK = /\?\?\s*DUMMY_HASH/;

/** Calls that turn a credential into something safe to store — a hash or a blind index. */
const DERIVATIONS = ['emailBlindIndex', 'blindIndex', 'throttleKey', 'createHash', 'sha256', 'hmac'];

/** Rules 14–16 and the ceiling half of 17. */
export function checkLogin(
    {
        auth,
        credentials = CREDENTIAL_WORDS,
        derivations = DERIVATIONS,
    }: Pick<SharedSecurityOptions, 'auth' | 'credentials' | 'derivations'>,
    backend: string[],
    { code, fail, counts }: SecurityContext,
): void {
    // ── 14. The login throttle fails OPEN ────────────────────────────────────
    // On the catch bodies: the function legitimately throws 429 elsewhere.
    const throttleSource = code(auth.throttleFile);
    const throttleFns = auth.throttleFns ?? THROTTLE_FNS;
    for (const name of throttleFns) {
        // Exported when declared, so login can call it; or a method of the adapter's object.
        const declared = fnBody(throttleSource, `export async function ${name}`);
        const body = declared === '' ? memberFunctionBody(throttleSource, name) : declared;
        if (body === '') {
            fail(
                auth.throttleFile,
                `${name}() is gone`,
                'The throttle is made of its functions: check before, count on failure, clear on success. Losing one leaves counters that never reset or failures that never count.',
            );
            continue;
        }

        const catches = catchBodies(body);
        if (catches.length === 0) {
            fail(
                auth.throttleFile,
                `${name}() has no catch around its Redis call`,
                'An unhandled Redis error propagates as a 500 from the login route, which is fail-closed with extra steps: a cache blip becomes a total auth outage.',
            );
        }
        for (const catchBody of catches) {
            if (/\bthrow\b/.test(catchBody)) {
                fail(
                    auth.throttleFile,
                    `${name}() rethrows from its catch`,
                    'That is fail-closed. A Redis outage then locks every user out of the platform — a worse availability failure than briefly relaxed throttling.',
                );
            }
            if (!/logger\.(?:warn|error)\(/.test(catchBody)) {
                fail(
                    auth.throttleFile,
                    `${name}() swallows its Redis error without logging`,
                    'Failing open is correct and invisible. Without the warning, the throttle can be off for days and nothing anywhere says so.',
                );
            }
        }
    }

    // ── 15. Throttle counters are keyed by a DERIVED identifier ──────────────
    // Follows the binding, not the name: a credential may reach the key only through a hash or blind index.
    const credentialWord = new RegExp(String.raw`\b(?:${credentials.map(RegExp.escape).join('|')})\b`, 'i');
    const derivationCall = new RegExp(String.raw`\b(?:${derivations.map(RegExp.escape).join('|')})\s*\(`);

    // The defining module takes the key as a parameter.
    const throttleCallers = backend.filter((rel) => rel !== auth.throttleFile);
    const throttleCalls = throttleCallers.flatMap((rel) => {
        const source = callsOnly(code(rel));
        return throttleFns.map((name) => ({ rel, source, name }));
    });
    for (const { rel, source, name } of throttleCalls) {
        for (const site of callSites(source, `${name}(`)) {
            if (!isCall(source, site)) continue;
            // The key is the first argument; a method may take a window or a duration after it.
            const [trimmed = ''] = splitTopLevel(site.args, ',');
            if (trimmed === '') continue;

            counts.throttleCalls += 1;
            // An identifier is graded on its binding, or on its own name when it has none.
            const isIdentifier = /^[A-Za-z_$][\w$]*$/.test(trimmed);
            const binding = isIdentifier ? bindingBefore(source, trimmed, site.index) : null;
            const expression = binding ?? trimmed;

            if (credentialWord.test(expression) && !derivationCall.test(expression)) {
                fail(
                    rel,
                    `${name}() is keyed by \`${expression.slice(0, 60)}\``,
                    'That is the submitted credential itself. It then lives in a Redis key, readable by anyone with access to the cache and outliving the request that carried it. Key by a blind index or a hash of it instead.',
                );
            } else if (isIdentifier && binding === null) {
                fail(
                    rel,
                    `${name}(${trimmed}) — nothing in this file binds \`${trimmed}\``,
                    'The gate cannot see what this key is made of, so it cannot tell a blind index from a raw email. Bind it locally, next to the call it keys.',
                );
            }
        }
    }

    // ── 16. Login is timing-uniform and answers with ONE error ───────────────
    const tokensSource = code(auth.tokensFile);
    const loginFn = exportedFn(tokensSource, auth.loginFn ?? 'loginUser');
    // Through a hasher port, login hands over the user's hash and the adapter falls back to DUMMY_HASH.
    const verifyAt = loginFn.search(auth.hasherFile === undefined ? /argon2\.verify\(/ : /\.verify\(\s*user\b/);
    // The driver says "no row" with null (MongoDB) or undefined (Kysely).
    const branchAt = loginFn.search(/if\s*\(\s*user\s*===?\s*(?:null|undefined)/);
    const fallsBack = auth.hasherFile === undefined ? loginFn : code(auth.hasherFile);

    if (auth.hasherFile !== undefined && !callArgs(fallsBack, 'argon2.verify(').some((a) => DUMMY_FALLBACK.test(a))) {
        fail(
            auth.hasherFile,
            'the hasher never verifies against DUMMY_HASH when it is handed no hash',
            'Login hands the hasher a missing hash for an unknown account. Unless the adapter verifies the password against the dummy hash then, the unknown-user path skips Argon2 and answers measurably faster.',
        );
    }
    if ((auth.hasherFile === undefined && !DUMMY_FALLBACK.test(loginFn)) || verifyAt === -1 || branchAt < verifyAt) {
        fail(
            auth.tokensFile,
            'login branches on user existence before running a hash verify',
            'A login against an account that does not exist has to cost the same time as one against an account that does. Skipping the verify makes the response time an oracle for which addresses are registered.',
        );
    }

    // A code-first AppError carries no status: it counts where a status map gives its code 401.
    const unauthorized = new Set(
        backend.flatMap((rel) => [...code(rel).matchAll(/\b([A-Z][A-Z0-9_]*)\s*:\s*401\b/g)].map((m) => m[1])),
    );
    const codes = new Set([
        ...[...loginFn.matchAll(/new AppError\(\s*401\s*,\s*'([A-Z_]+)'/g)].map((m) => m[1]),
        ...[...loginFn.matchAll(/new AppError\(\s*'([A-Z_]+)'/g)].map((m) => m[1]).filter((c) => unauthorized.has(c)),
    ]);
    if (codes.size !== 1) {
        fail(
            auth.tokensFile,
            codes.size === 0
                ? 'login throws no 401'
                : `login throws ${codes.size} different 401 codes (${[...codes].join(', ')})`,
            'Unknown user and wrong password must be indistinguishable. Two codes tell an attacker which half of the guess was right, which turns a password-spray into an account enumeration.',
        );
    }

    // ── 17. Refresh rotation keeps the session ceiling ───────────────────────
    const rotateFn = exportedFn(code(auth.rotateFile ?? auth.tokensFile), auth.rotateFn ?? 'rotateRefreshToken');
    const issued = callArgs(rotateFn, `${auth.issueFn ?? 'issueRefreshToken'}(`);
    if (
        issued.length === 0 ||
        !issued.every((args) => /\bexpiresAt:\s*record\.expiresAt\b/.test(args)) ||
        /new Date\(\s*Date\.now\(\)\s*\+/.test(rotateFn)
    ) {
        fail(
            auth.rotateFile ?? auth.tokensFile,
            'rotation does not carry `record.expiresAt` forward',
            'This is the quietest way to lose the absolute session ceiling: minting a fresh expiry on every refresh turns a seven-day limit into a sliding window, so a session never ends. Nothing errors and no test fails.',
        );
    }
}

/** Rule 20's lifetime half: how long a reset token lives, set in config or the domain, whatever stores it. */
export function checkResetLifetime({ config, auth }: SharedSecurityOptions, { code, fail }: SecurityContext): void {
    if (auth.passwordReset === undefined) return;
    const { ttlKey, ttlFile = config } = auth.passwordReset;
    // A config entry (`key: 60 * 60 * 1000,`) or a domain constant (`const KEY = 60 * 60 * 1000;`).
    const ttlEntry = new RegExp(String.raw`(?<![\w$])${RegExp.escape(ttlKey)}\s*[:=]\s*([\d*\s]+?)\s*[,;]`);
    const ttl = evalProduct(ttlEntry.exec(code(ttlFile))?.[1]);
    if (ttl <= 0 || ttl > 60 * 60 * 1000) {
        fail(
            ttlFile,
            ttl === 0 ? `${ttlKey} is not set` : `reset tokens live for ${ttl} ms`,
            'An hour at most. A reset link sits in an inbox, and an inbox is exactly what gets read later by somebody else.',
        );
    }
}

/**
 * Whether a `name(…)` match is a call: not the tail of a longer name (`unlock(`), and not a
 * declaration, which types its parameters or opens a body (`lock(key: string): Promise<void>;`).
 */
function isCall(source: string, site: CallSite): boolean {
    if (/[\w$]$/.test(source.slice(0, site.index))) return false;
    if (/^\s*[A-Za-z_$][\w$]*\??\s*:/.test(site.args)) return false;
    return !/^\s*(?::[^;{}=]*)?(?:\{|=>)/.test(source.slice(site.end + 1));
}

/**
 * The expression a local `const name = …` was last bound to before `before`
 * (nearest, since short names are rebound per function).
 *
 * @param before Offset of the call site.
 * @returns The right-hand side, or null when nothing binds it here.
 */
function bindingBefore(source: string, name: string, before: number): string | null {
    if (!/^[A-Za-z_$][\w$]*$/.test(name)) return null;

    const re = new RegExp(
        String.raw`\b(?:const|let|var)\s+${RegExp.escape(name)}\s*=\s*([^;\n]*(?:\n(?!\s*(?:const|let|var|return)\b)[^;\n]*)*)`,
        'g',
    );
    let found: string | null = null;
    let match: RegExpExecArray | null;

    while ((match = re.exec(source)) !== null) {
        if (match.index > before) break;
        found = (match[1] ?? '').trim();
    }

    return found;
}
