/**
 * PostgreSQL's security rules, as Kysely writes the queries: the token writes, and no regex
 * operator fed a request. A key in a body cannot turn into an operator here (Kysely parameterises
 * every value), so the sanitizer holds only the prototype keys every backend refuses.
 */
import type { SecurityAnchor, SecurityContext, SecurityGroup } from './group.ts';
import type { SharedSecurityOptions } from './shared/options.ts';
import { checkResetStore, checkTokenStore, patternEscaped, type TokenStore } from './stores.ts';

export type PostgresSecurityOptions = {
    /** Trees scanned for a regex operator fed input. Defaults to `backendDirs`. */
    regexDirs?: string[];
};

type Options = SharedSecurityOptions & PostgresSecurityOptions;

const POSTGRES_STORE: TokenStore = {
    noun: 'table',
    claims: claimsInOneUpdate,
    reuseBranch: /if\s*\(\s*record\s*===?\s*undefined\s*\)\s*\{/,
    revokesFamily: /deleteFrom\([^;]*?\.where\(\s*['"]familyId['"]/,
    rawInsert: /insertInto\([^)]*\)\s*\.values\(\s*\{[^}]*\braw[A-Z]\w*\b/,
    hashedInsert: /insertInto\([^)]*\)\s*\.values\(\s*\{[\s\S]{0,120}?tokenHash/,
    insert: 'insertInto',
    consume: 'deleteFrom',
    revokesUser: /deleteFrom\([^)]*\)\s*\.where\(\s*['"]userId['"]/,
};

/** A `(column, operator, value)` call whose operator reads the value as a regex. */
const REGEX_OPERATOR =
    /\(\s*['"][\w.]+['"]\s*,\s*['"](!?~\*?|(?:not\s+)?similar\s+to)['"]\s*,\s*((?:[^,()\n]|\([^()\n]*\))+)/gi;

export const postgresSecurity: SecurityGroup<Options> = {
    anchors: (): SecurityAnchor[] => [],
    inspect: (options, context): void => {
        checkTokenStore(POSTGRES_STORE, options.auth, context);
        checkRegexOperators(options.regexDirs ?? options.backendDirs, context);
        checkResetStore(POSTGRES_STORE, options.auth, context);
    },
    checked: (): string[] => ['rotation claimed atomically', 'no regex operator fed user input'],
};

/**
 * Whether rotation claims the token in one `UPDATE … SET used = true WHERE token_hash = … AND
 * used = false RETURNING …`: of two racing refreshes, only one gets a row back.
 */
function claimsInOneUpdate(rotateFn: string): boolean {
    return [...rotateFn.matchAll(/\.updateTable\(/g)].some(({ index }) => {
        const end = rotateFn.indexOf('.execute', index);
        const chain = rotateFn.slice(index, end === -1 ? rotateFn.length : end);
        return (
            /\.set\(\s*\{[^}]*\bused:\s*true\b/.test(chain) &&
            /\.where\(\s*['"]used['"]\s*,\s*['"](?:=|is)['"]\s*,\s*false\s*\)/.test(chain) &&
            /\.where\(\s*['"]tokenHash['"]/.test(chain) &&
            chain.includes('.returning(')
        );
    });
}

/** Rule 18, as Postgres reads a pattern. */
function checkRegexOperators(regexDirs: string[], { code, sources, fail }: SecurityContext): void {
    // ── 18. No regex operator fed unescaped user input ──────────────────────
    for (const rel of sources(regexDirs, /\.ts$/)) {
        const source = code(rel);
        for (const match of source.matchAll(REGEX_OPERATOR)) {
            const value = (match[2] ?? '').trim();
            // Not RegExp.escape: its `\x2c` escapes run into the hex digits after them in Postgres.
            if (patternEscaped(value, source, ['escapeRegex'])) continue;
            fail(
                rel,
                `passes \`${match[1] ?? '~'} ${value.slice(0, 40)}\` straight to Postgres`,
                'The database runs it as a pattern. An unescaped search term is a query someone else gets to write, and one with back-references can run until `statement_timeout` stops it, if one is set. Escape it with a helper that backslashes the metacharacters: `RegExp.escape` writes `\\x2c`, which Postgres reads together with any hex digits after it.',
            );
        }
    }
}
