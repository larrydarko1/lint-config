/**
 * Rules 17, 18 and 20 ask the same of every database: claim a refresh token in one conditional
 * write, revoke its family on reuse, store refresh and reset tokens hashed, and hand it no
 * pattern a request wrote. What differs is the call that does each, so a database's group
 * names those calls and these rules read them. In a hexagonal backend the calls are in a store
 * adapter, so a use case's call into the store is read with the method's body at the call.
 */
import { exportedFn, memberFunctionBody } from '../function-body.ts';
import { balancedClose, braceBlock } from '../source.ts';
import type { SecurityContext } from './group.ts';
import type { AuthSurface } from './shared/options.ts';

/** The calls one database's driver writes tokens with. */
export type TokenStore = {
    /** What rows are kept in, for the reasons: `collection` or `table`. */
    noun: string;
    /** True when rotation claims the old token in one conditional write. */
    claims: (rotateFn: string) => boolean;
    /** The reuse branch's opening: the `if` on the driver's "no row" (`null`, `undefined`). */
    reuseBranch: RegExp;
    /** The call, inside that branch, that revokes the token's family. */
    revokesFamily: RegExp;
    /** An insert that writes a `raw…` value. */
    rawInsert: RegExp;
    /** An insert that writes `tokenHash`. */
    hashedInsert: RegExp;
    /** The call that inserts a row. */
    insert: string;
    /** The call that consumes a reset token. */
    consume: string;
    /** A delete of every token a user holds, written where the reset is redeemed. */
    revokesUser: RegExp;
};

/** A port's "no row", which the port defines: `null` or `undefined`. */
const PORT_REUSE_BRANCH = /if\s*\(\s*record\s*===?\s*(?:null|undefined)\s*\)\s*\{/;

/** A token handed to a store already hashed. */
const HASHED_HANDOVER = /tokenHash\s*:\s*[\w.]*(?:sha256|createHash)\s*\(/;

/** Rule 17's claim, reuse and storage halves. */
export function checkTokenStore(store: TokenStore, auth: AuthSurface, { code, fail }: SecurityContext): void {
    const rotateFile = auth.rotateFile ?? auth.tokensFile;
    const rotateSource = code(rotateFile);
    const storeSource = auth.tokenStore === undefined ? null : code(auth.tokenStore);
    const rotateFn = throughPort(exportedFn(rotateSource, auth.rotateFn ?? 'rotateRefreshToken'), storeSource);
    // Login, rotation and whatever they issue through: a hexagonal core keeps each in its own file.
    const tokensSource = rotateFile === auth.tokensFile ? rotateSource : `${code(auth.tokensFile)}\n${rotateSource}`;

    if (!store.claims(rotateFn)) {
        fail(
            rotateFile,
            'rotation does not claim the old token atomically',
            'Without a conditional claim, two refreshes arriving together both succeed, and the session quietly forks into two live token families.',
        );
    }

    const reuseBranch = braceBlock(rotateFn, storeSource === null ? store.reuseBranch : PORT_REUSE_BRANCH);
    if (reuseBranch === '' || !store.revokesFamily.test(reuseBranch)) {
        fail(
            rotateFile,
            'the reuse branch does not revoke the whole token family',
            'A token that was already rotated out coming back means it was stolen. Revoking only that one leaves the thief holding the newer one they took it from.',
        );
    }

    // Blank `sha256(rawToken)` first: the raw name legitimately appears inside it.
    const hashedOnly = tokensSource.replace(/(?:sha256|createHash)\([\s\S]{0,200}?\)/g, 'HASHED');
    // Checks what produced `tokenHash`, inline or via a binding.
    const hashedAtRest = /tokenHash\s*[:=]\s*[\w.]*(?:sha256|createHash)\s*\(/.test(tokensSource);
    if (
        !hashedAtRest ||
        store.rawInsert.test(hashedOnly) ||
        (storeSource !== null && store.rawInsert.test(storeSource))
    ) {
        fail(
            auth.tokensFile,
            'refresh tokens are not stored hashed',
            `Anyone who can read the ${store.noun} — a backup, a support query, a leaked dump — would otherwise be holding usable session credentials for every logged-in user.`,
        );
    }
}

/** Rule 20's storage halves, where there is a reset flow. */
export function checkResetStore(store: TokenStore, auth: AuthSurface, { code, fail }: SecurityContext): void {
    if (auth.passwordReset === undefined) return;
    const { file, resetFn, requestFile = file, requestFn, store: resetStore } = auth.passwordReset;
    const storeSource = resetStore === undefined ? null : code(resetStore);
    const forgot = exportedFn(code(requestFile), requestFn ?? 'forgotPassword');
    const reset = throughPort(exportedFn(code(file), resetFn ?? 'resetPassword'), storeSource);
    // Through a port, the use case hashes the token and the store inserts what it is handed.
    const hashed =
        storeSource === null
            ? /createHash\(\s*['"]sha256['"]\s*\)/.test(forgot) && store.hashedInsert.test(forgot)
            : HASHED_HANDOVER.test(forgot) &&
              throughPort(forgot, storeSource).includes(`${store.insert}(`) &&
              !store.rawInsert.test(storeSource);

    if (!hashed) {
        fail(
            requestFile,
            'reset tokens are not hashed at rest',
            `The raw token should exist only in the emailed link. Stored raw, reading the ${store.noun} is enough to take over any account with a pending reset.`,
        );
    }

    const revokes = reset.includes('revokeAllUserTokens(') || store.revokesUser.test(reset);
    if (!reset.includes(`${store.consume}(`) || !revokes) {
        fail(
            file,
            'completing a reset is not single-use, or does not revoke the sessions',
            'A password reset is the user saying "someone else may be in here". It has to consume its own token and log every existing session out.',
        );
    }
}

/**
 * Rule 18: whether a pattern handed to the database is a literal, or a value escaped inline or
 * one hop back at its binding.
 *
 * @param inline The calls that make a value safe as this database's pattern.
 * @param bound What a binding may build the value with, when it is more than `inline`.
 */
export function patternEscaped(value: string, source: string, inline: string[], bound = inline): boolean {
    if (/^['"`]/.test(value) || inline.some((call) => value.includes(`${call}(`))) return true;
    const calls = bound.map((call) => String.raw`${RegExp.escape(call)}\(`).join('|');
    const binding = String.raw`\b${RegExp.escape(value)}\s*=\s*[^;\n]*(?:${calls})`;
    return /^[A-Za-z_$][\w$]*$/.test(value) && new RegExp(binding).test(source);
}

/**
 * `body` with each call into the store adapter followed by the body of the method it calls
 * (`refreshTokens.claim(tokenHash)` → the conditional update `claim` makes), so a rule asking
 * what the use case writes reads through the port. `body` itself when there is no store.
 */
function throughPort(body: string, storeSource: string | null): string {
    if (storeSource === null) return body;
    const inserts: { at: number; text: string }[] = [];
    for (const call of body.matchAll(/\.([A-Za-z_$][\w$]*)\s*\(/g)) {
        const method = memberFunctionBody(storeSource, call[1] ?? '');
        const close = balancedClose(body, call.index + call[0].length - 1, '(', ')');
        if (method !== '' && close !== -1) inserts.push({ at: close + 1, text: ` { ${method} }` });
    }
    // From the end back, so each position still points into the original text; a nested call is read too.
    return inserts
        .sort((a, b) => b.at - a.at)
        .reduce((out, { at, text }) => out.slice(0, at) + text + out.slice(at), body);
}
