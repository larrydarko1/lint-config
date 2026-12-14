/**
 * Supabase Auth's settings. Auth signs the tokens and checks the passwords, so the security
 * baseline the other families write in their own code is, here, a few lines of config.jsonc.
 */
import { recordAt } from '../../json.ts';
import type { DriftContext } from '../group.ts';
import { CONFIG, type SupabaseState } from './state.ts';

/** The longest an access token may live, in seconds: the baseline's 15 minutes. */
const MAX_JWT_EXPIRY = 900;
const MIN_PASSWORD_LENGTH = 8;
/** Auth's name for the baseline's four character classes. */
const ALL_CLASSES = 'lower_upper_letters_digits_symbols';

/** Auth's tokens are short-lived and rotated, and its passwords meet the baseline. */
export function checkAuth({ config }: SupabaseState, { fail }: DriftContext): void {
    const auth = recordAt(config, 'auth');

    // ── 20. Access tokens live 15 minutes, and refresh tokens rotate ──────────
    const expiry = auth['jwt_expiry'];
    if (typeof expiry !== 'number' || expiry > MAX_JWT_EXPIRY) {
        fail(
            CONFIG,
            `sets auth.jwt_expiry to ${shown(expiry, 'nothing (Auth then uses 3600)')}, not at most ${MAX_JWT_EXPIRY}`,
            'supabase-js keeps the session in localStorage, where any script on the page can read it, so a stolen access token is the risk the lifetime bounds. Fifteen minutes is the baseline, and supabase-js refreshes it on its own.',
        );
    }
    if (auth['enable_refresh_token_rotation'] !== true) {
        fail(
            CONFIG,
            'does not set auth.enable_refresh_token_rotation to true',
            'Without rotation a refresh token never expires, and a stolen one keeps minting access tokens. With it, each use replaces the token, and replaying an old one ends the session.',
        );
    }

    // ── 21. Passwords meet the baseline ──────────────────────────────────────
    const length = auth['minimum_password_length'];
    if (typeof length !== 'number' || length < MIN_PASSWORD_LENGTH) {
        fail(
            CONFIG,
            `sets auth.minimum_password_length to ${shown(length, 'nothing (Auth then takes 6)')}, not at least ${MIN_PASSWORD_LENGTH}`,
            "Auth checks the password, not the app's form, so a request sent around the form is held only to this.",
        );
    }
    if (auth['password_requirements'] !== ALL_CLASSES) {
        fail(
            CONFIG,
            `does not set auth.password_requirements to "${ALL_CLASSES}"`,
            "The baseline asks for all four character classes, and Auth is what refuses a password without them: a request sent around the app's form is held only to this.",
        );
    }
}

/** A setting as the config wrote it, or what Auth does when it is left out. */
function shown(value: unknown, missing: string): string {
    return value === undefined ? missing : JSON.stringify(value);
}
