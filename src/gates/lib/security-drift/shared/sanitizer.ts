/**
 * The request sanitizer every backend keeps: a prototype key in a parsed body pollutes the
 * process whatever stores the data, so it is refused before any route reads the request. A
 * database whose queries a key can steer adds its own keys (mongo.ts).
 */
import { fnBody } from '../../source.ts';
import type { SecurityContext } from '../group.ts';
import type { SharedSecurityOptions } from './options.ts';

/** The keys that reach `Object.prototype` from a parsed body. */
const PROTOTYPE_KEYS = ['__proto__', 'constructor', 'prototype'];

/** Rule 12. */
export function checkSanitizer({ auth: { sanitizer } }: SharedSecurityOptions, { code, fail }: SecurityContext): void {
    // ── 12. The request sanitizer ────────────────────────────────────────────
    const source = code(sanitizer.file);
    const body = fnBody(source, `export function ${sanitizer.fn}`);
    const stripper = RegExp.escape(sanitizer.strip ?? 'strip');
    const uncovered = ['body', 'query'].filter(
        (target) => !new RegExp(String.raw`${stripper}\w*\(\s*req\.${RegExp.escape(target)}\b`).test(body),
    );

    if (uncovered.length > 0) {
        fail(
            sanitizer.file,
            `${sanitizer.fn}() never passes ${uncovered.map((t) => `req.${t}`).join(' or ')} to a strip function`,
            'A query string is an attack surface exactly like a body: `?a[__proto__][admin]=1` is parsed into an object by Express before any handler sees it.',
        );
    }

    const unnamed = PROTOTYPE_KEYS.filter((key) => !source.includes(`'${key}'`) && !source.includes(`"${key}"`));
    if (unnamed.length > 0) {
        fail(
            sanitizer.file,
            `never names the prototype ${unnamed.length === 1 ? 'key' : 'keys'} ${unnamed.map((key) => `\`${key}\``).join(', ')}`,
            '`__proto__` in a parsed body is prototype pollution — one request changing the default value of a property on every object in the process — and a deep merge reaches the same object through `{"constructor": {"prototype": …}}`, so refusing one name leaves the others open.',
        );
    }

    // Stripping alone answers the probe with a 2xx: refusing is what tells it no, and logs it
    if (!/\bnext\(\s*new\s+\w+/.test(body)) {
        fail(
            sanitizer.file,
            `${sanitizer.fn}() never refuses a request that carried one of those keys`,
            'No client the app ships sends a key the sanitizer strips, so a request carrying one is a probe. Stripped and answered 2xx, it reads as a success to the prober and leaves no trace for you; and it lets the most dangerous unknown key through where the validator refuses every harmless one. Compare what was sent with the stripped copy and pass an error to `next()`, as a security event.',
        );
    }
}
