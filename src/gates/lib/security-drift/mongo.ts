/**
 * MongoDB's security rules: the sanitizer's operator and path keys (one in a body is a query),
 * the driver's token writes, and no `$regex` built from a request.
 */
import type { SecurityAnchor, SecurityContext, SecurityGroup } from './group.ts';
import type { SharedSecurityOptions } from './shared/options.ts';
import { checkResetStore, checkTokenStore, patternEscaped, type TokenStore } from './stores.ts';

export type MongoSecurityOptions = {
    /** Trees scanned for a `$regex` built from input. Defaults to `backendDirs`. */
    regexDirs?: string[];
};

type Options = SharedSecurityOptions & MongoSecurityOptions;

const MONGO_STORE: TokenStore = {
    noun: 'collection',
    claims: (rotateFn): boolean =>
        /findOneAndUpdate\(\s*\{[^}]*tokenHash[\s\S]{0,120}?\$exists:\s*false/.test(rotateFn),
    reuseBranch: /if\s*\(\s*record\s*===?\s*null\s*\)\s*\{/,
    revokesFamily: /deleteMany\(\s*\{(?:[^{}]*,)?\s*familyId\s*[:,}]/,
    rawInsert: /insertOne\(\s*\{[^}]*\braw[A-Z]\w*\b/,
    hashedInsert: /insertOne\(\s*\{[\s\S]{0,120}?tokenHash/,
    insert: 'insertOne',
    consume: 'deleteOne',
    revokesUser: /deleteMany\(\s*\{\s*userId\b/,
};

export const mongoSecurity: SecurityGroup<Options> = {
    anchors: (): SecurityAnchor[] => [],
    inspect: (options, context): void => {
        checkOperatorKeys(options, context);
        checkTokenStore(MONGO_STORE, options.auth, context);
        checkRegex(options.regexDirs ?? options.backendDirs, context);
        checkResetStore(MONGO_STORE, options.auth, context);
    },
    checked: (): string[] => [
        'the sanitizer refusing operator and path keys',
        'rotation claimed atomically',
        'no `$regex` built from user input',
    ],
};

/** Rule 12, the keys only MongoDB reads: the shared group holds the rest of the sanitizer. */
function checkOperatorKeys({ auth: { sanitizer } }: Options, { code, fail }: SecurityContext): void {
    // ── 12. Operator and path keys ───────────────────────────────────────────
    const source = code(sanitizer.file);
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
    ].filter((shape) => !shape.re.test(source));

    for (const shape of keyShapes) fail(sanitizer.file, `no longer strips keys by ${shape.what}`, `${shape.why}.`);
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
