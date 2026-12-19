/** The credential rules: JWT calls, Argon2 parameters, the password schema, the refresh cookie and the placeholder denylist. */
import { braceBlock, callArgs, evalProduct, fnBody } from '../../source.ts';
import type { SecurityContext } from '../group.ts';
import type { SharedSecurityOptions } from './options.ts';

/** OWASP's Argon2id floor. Raising these is fine; the gate only catches a fall. */
const OWASP_ARGON2 = { memoryCost: 64 * 1024, timeCost: 3 };

/** The substrings the standard names for the production dev-placeholder denylist. */
const DEV_PLACEHOLDERS = ['dev_secret', 'change', 'replace-me', 'your-'];

/** Rule 1, over every shipped backend file. */
export function checkJwtCalls(backend: string[], { code, fail }: SecurityContext): void {
    // ── 1. JWT: verify pins the algorithm, sign sets an expiry ────────────────
    for (const rel of backend) {
        const source = code(rel);
        for (const args of callArgs(source, 'jwt.verify(')) {
            if (!/algorithms\s*:/.test(args)) {
                fail(
                    rel,
                    'calls jwt.verify() without pinning `algorithms`',
                    'Unpinned, the token itself chooses the algorithm it is checked against — including `none`, which needs no key at all.',
                );
            }
        }
        for (const args of callArgs(source, 'jwt.sign(')) {
            if (!/expiresIn\s*:/.test(args)) {
                fail(
                    rel,
                    'calls jwt.sign() without `expiresIn`',
                    'A token with no expiry is a permanent credential: revoking it means rotating the signing secret and logging out every user at once.',
                );
            }
        }
    }
}

/** Rules 9–11. */
export function checkCredentials({ config, auth }: SharedSecurityOptions, { code, read, fail }: SecurityContext): void {
    const configSource = code(config);

    // ── 9. Argon2: config matches the dummy hash, and both meet the floor ────
    // Disagreement reopens the timing oracle; agreement below the floor is cheap to crack.
    const memoryCost = evalProduct(/memoryCost:\s*([\d*\s]+?)\s*,/.exec(configSource)?.[1]);
    const timeCost = Number(/timeCost:\s*(\d+)/.exec(configSource)?.[1] ?? 0);
    const parallelism = Number(/parallelism:\s*(\d+)/.exec(configSource)?.[1] ?? 0);
    const encoded = encodedArgonParams(read(auth.hasherFile ?? auth.tokensFile));

    if (encoded['m'] !== memoryCost || encoded['t'] !== timeCost || encoded['p'] !== parallelism) {
        fail(
            auth.hasherFile ?? auth.tokensFile,
            `DUMMY_HASH is m=${String(encoded['m'])},t=${String(encoded['t'])},p=${String(encoded['p'])} but config is m=${memoryCost},t=${timeCost},p=${parallelism}`,
            'The dummy hash is verified against on the unknown-user path so it costs the same wall-clock time as a real login. Computed with different parameters it costs a different time, and the difference is a probe for which accounts exist. Regenerate it.',
        );
    }
    if (memoryCost < OWASP_ARGON2.memoryCost || timeCost < OWASP_ARGON2.timeCost) {
        fail(
            config,
            `Argon2 is configured below the OWASP floor (memoryCost ${memoryCost}, timeCost ${timeCost})`,
            `The floor is memoryCost ${OWASP_ARGON2.memoryCost} (64 MB) and timeCost ${OWASP_ARGON2.timeCost}. Lowering it is how a slow test suite gets fixed, and it makes every stored password proportionally cheaper to crack offline.`,
        );
    }

    // ── 10. Password schema ──────────────────────────────────────────────────
    const passwordSource = code(auth.schemasFile);
    // Bounded at the next export, so another schema cannot satisfy it.
    const passwordFn = fnBody(passwordSource, auth.passwordSchema ?? 'passwordSchema');
    const classes = [
        { what: 'a minimum length of 8', re: /length\s*<\s*8/ },
        { what: 'a maximum length of 128', re: /length\s*>\s*128/ },
        { what: 'an uppercase letter', re: /\[A-Z\]/ },
        { what: 'a lowercase letter', re: /\[a-z\]/ },
        { what: 'a digit', re: /\[0-9\]|\\d/ },
        { what: 'a special character', re: /\[\^A-Za-z0-9\]/ },
    ].filter((c) => !c.re.test(passwordFn));

    if (classes.length > 0) {
        fail(
            auth.schemasFile,
            `the password schema does not require ${classes.map((c) => c.what).join(', ')}`,
            'This is the OWASP baseline, and the maximum matters as much as the minimum: Argon2 hashes whatever it is given, so an unbounded password is an unbounded amount of work per login attempt.',
        );
    }

    // ── 11. Refresh cookie flags ─────────────────────────────────────────────
    const cookieSource = code(auth.cookieFile);
    // The function's own braces, so `clearRefreshCookie` below cannot satisfy it.
    const cookieHeader = auth.cookieFn ?? 'function setRefreshCookie';
    const cookieFn = braceBlock(cookieSource, new RegExp(RegExp.escape(cookieHeader)));
    const cookiePath = auth.cookiePath ?? '/api/auth';
    const flags = [
        { what: 'httpOnly', re: /httpOnly:\s*true/, why: 'script on the page can read a cookie without it' },
        { what: 'secure', re: /secure:/, why: 'the cookie travels over plain HTTP without it' },
        {
            what: "sameSite: 'strict'",
            re: /sameSite:\s*['"]strict['"]/,
            why: 'another site can make the browser send it without this',
        },
        {
            what: `path: '${cookiePath}'`,
            re: new RegExp(String.raw`path:\s*(?:['"]${RegExp.escape(cookiePath)}['"]|\w*COOKIE_PATH)`),
            why: 'an unscoped path attaches the refresh token to every request the app makes',
        },
    ].filter((flag) => !flag.re.test(cookieFn));

    if (flags.length > 0) {
        fail(
            auth.cookieFile,
            `the refresh cookie is missing ${flags.map((f) => f.what).join(', ')}`,
            `The refresh token is the long-lived credential — ${flags.map((f) => f.why).join('; ')}.`,
        );
    }
}

/** Rule 13. */
export function checkPlaceholders({ envModule }: SharedSecurityOptions, { code, fail }: SecurityContext): void {
    // ── 13. The production dev-placeholder denylist ──────────────────────────
    const envSource = code(envModule);
    const denylist = /DEV_PLACEHOLDERS\s*=\s*\[([^\]]*)\]/.exec(envSource)?.[1] ?? '';
    const absent = DEV_PLACEHOLDERS.filter((placeholder) => !denylist.includes(`'${placeholder}'`));

    if (absent.length > 0) {
        fail(
            envModule,
            `the dev-placeholder denylist no longer covers ${absent.join(', ')}`,
            'These are the substrings a copy-pasted `.env.example` value carries. Without them production boots on a placeholder secret and nothing says so.',
        );
    }
    if (!/isProd\(\)[\s\S]{0,60}DEV_PLACEHOLDERS\.some/.test(envSource)) {
        fail(
            envModule,
            'the denylist is no longer applied behind a production guard',
            'Applied everywhere it blocks local development, and the first person it inconveniences deletes it. Applied nowhere it does nothing. It has to be production-only to survive.',
        );
    }
}

/** `{ m, t, p }` out of an encoded Argon2 hash (`$argon2id$v=19$m=65536,t=3,p=4$…`), by name. */
function encodedArgonParams(source: string): Record<string, number> {
    const encoded = /\$argon2id\$v=\d+\$([^$]+)\$/.exec(source)?.[1] ?? '';
    return Object.fromEntries([...encoded.matchAll(/([mtp])=(\d+)/g)].map((f) => [f[1] ?? '', Number(f[2])]));
}
