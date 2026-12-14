/**
 * MongoDB's security rules: the request sanitizer (an operator or a dotted path in a body is a
 * query), the driver's token writes, and no `$regex` built from a request.
 */
import { fnBody } from '../source.ts';
import type { SecurityAnchor, SecurityContext, SecurityGroup } from './group.ts';
import type { SharedSecurityOptions } from './shared/options.ts';
import { checkResetStore, checkTokenStore, patternEscaped, type TokenStore } from './stores.ts';

export type MongoSecurityOptions = {
    auth: {
        /**
         * The request sanitizer, and the prefix of its strip helpers (`stripDollarKeys` → `strip`).
         * It strips what it finds and refuses the request when it found anything.
         */
        sanitizer: { file: string; fn: string; strip?: string };
    };
    /** Trees scanned for a `$regex` built from input. Defaults to `backendDirs`. */
    regexDirs?: string[];
};

type Options = SharedSecurityOptions & MongoSecurityOptions;

const MONGO_STORE: TokenStore = {
    noun: 'collection',
    claims: (rotateFn): boolean =>
        /findOneAndUpdate\(\s*\{[^}]*tokenHash[\s\S]{0,120}?\$exists:\s*false/.test(rotateFn),
    reuseBranch: /if\s*\(\s*record\s*===?\s*null\s*\)\s*\{/,
    revokesFamily: /deleteMany\([^;]*familyId/,
    rawInsert: /insertOne\(\s*\{[^}]*\braw[A-Z]\w*\b/,
    hashedInsert: /insertOne\(\s*\{[\s\S]{0,120}?tokenHash/,
    consume: 'deleteOne',
};

export const mongoSecurity: SecurityGroup<Options> = {
    anchors: ({ auth }): SecurityAnchor[] => [
        { file: auth.sanitizer.file, contains: [`export function ${auth.sanitizer.fn}`] },
    ],
    inspect: (options, context): void => {
        checkSanitizer(options.auth.sanitizer, context);
        checkTokenStore(MONGO_STORE, options.auth, context);
        checkRegex(options.regexDirs ?? options.backendDirs, context);
        checkResetStore(MONGO_STORE, options.auth, context);
    },
    checked: (): string[] => [
        'the sanitizer refusing operator and prototype keys',
        'rotation claimed atomically',
        'no `$regex` built from user input',
    ],
};

/** Rule 12. */
function checkSanitizer(sanitizer: MongoSecurityOptions['auth']['sanitizer'], { code, fail }: SecurityContext): void {
    // ── 12. The NoSQL / prototype-pollution sanitizer ────────────────────────
    const sanitizerSource = code(sanitizer.file);
    const sanitizerFn = fnBody(sanitizerSource, `export function ${sanitizer.fn}`);
    const stripper = RegExp.escape(sanitizer.strip ?? 'strip');
    const uncovered = ['body', 'query'].filter(
        (target) => !new RegExp(String.raw`${stripper}\w*\(\s*req\.${RegExp.escape(target)}\b`).test(sanitizerFn),
    );

    if (uncovered.length > 0) {
        fail(
            sanitizer.file,
            `${sanitizer.fn}() never passes ${uncovered.map((t) => `req.${t}`).join(' or ')} to a strip function`,
            'A query string is an attack surface exactly like a body: `?role[$ne]=` is parsed into an object by Express before any handler sees it.',
        );
    }

    const keyShapes = [
        {
            what: 'a leading `$`',
            re: /startsWith\(\s*['"]\$['"]\s*\)/,
            why: 'a `$`-prefixed key is a Mongo operator, so `{"$ne": null}` in a body turns an equality check into "anything"',
        },
        {
            what: 'a dot',
            re: /includes\(\s*['"]\.['"]\s*\)|\.\s*indexOf\(\s*['"]\.['"]/,
            why: 'a dotted key is a Mongo path: `{"profile.role": "admin"}` reaches into a subdocument the handler never named',
        },
        {
            what: 'the prototype keys',
            re: /__proto__/,
            why: '`__proto__` in a parsed body is prototype pollution — one request changing the default value of a property on every object in the process',
        },
    ].filter((shape) => !shape.re.test(sanitizerSource));

    for (const shape of keyShapes) fail(sanitizer.file, `no longer strips keys by ${shape.what}`, `${shape.why}.`);

    // Stripping alone answers the probe with a 2xx: refusing is what tells it no, and logs it
    if (!/\bnext\(\s*new\s+\w+/.test(sanitizerFn)) {
        fail(
            sanitizer.file,
            `${sanitizer.fn}() never refuses a request that carried one of those keys`,
            'No client the app ships sends a `$`, dotted or prototype key, so a request carrying one is a probe. Stripped and answered 2xx, it reads as a success to the prober and leaves no trace for you; and it lets the most dangerous unknown key through where the validator refuses every harmless one. Compare what was sent with the stripped copy and pass an error to `next()`, as a security event.',
        );
    }
}

/** Rule 18. */
function checkRegex(regexDirs: string[], { code, sources, fail }: SecurityContext): void {
    // ── 18. No $regex built from unescaped user input ───────────────────────
    const inline = ['escapeRegex', 'RegExp.escape'];
    for (const rel of sources(regexDirs, /\.ts$/)) {
        const source = code(rel);
        for (const match of source.matchAll(/\$regex:\s*([^,}\n]+)/g)) {
            const value = (match[1] ?? '').trim();
            if (patternEscaped(value, source, inline, [...inline, 'new RegExp'])) continue;
            fail(
                rel,
                `passes \`$regex: ${value.slice(0, 40)}\` straight to Mongo`,
                'The database runs it as a pattern. An unescaped search term is a query someone else gets to write, and the engine has no timeout.',
            );
        }
    }
}
