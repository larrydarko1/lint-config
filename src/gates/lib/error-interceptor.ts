/**
 * `error-handling/fullstack` rule 8: the frontend translates an error code once, in the HTTP
 * client's interceptor, through its i18n library (vue-i18n in Vue, i18next in React, Transloco
 * in Angular), and falls back to `errors.INTERNAL` for a code with no translation.
 */
import type { Frontend } from '../../eslint/frontend.ts';
import type { GateFailure } from './report.ts';

/** How the interceptor asks whether a code has a translation, and falls back, in each framework's i18n library. */
const TRANSLATION: Record<Frontend, { exists: RegExp; fallback: RegExp }> = {
    vue: { exists: /\bi18n\.global\.te\(/, fallback: /\bi18n\.global\.t\('errors\.INTERNAL'\)/ },
    react: { exists: /\b(?:i18next|i18n)\.exists\(/, fallback: /\b(?:i18next|i18n)\.t\('errors\.INTERNAL'\)/ },
    // Transloco has no `exists`: the active language's loaded translation is looked up by key.
    angular: { exists: /\.getTranslation\(/, fallback: /\.translate\('errors\.INTERNAL'\)/ },
};

/**
 * @param frontend The app's framework, which decides its i18n library.
 * @param client The HTTP client module's path, as findings name it.
 * @param source Its source, comments stripped.
 */
export function interceptorProblems(frontend: Frontend, client: string, source: string): GateFailure[] {
    const { exists, fallback } = TRANSLATION[frontend];
    const problems: GateFailure[] = [];
    // Two checks, not one regex, so the key may be built in a variable first.
    if (!source.includes('errors.${') || !exists.test(source)) {
        problems.push({
            file: client,
            what: 'the interceptor does not localise `data.error`',
            why: 'Translate the code once, in the interceptor, so every call site that reads `data.error` gets localised text with no per-site change.',
        });
    }
    if (!fallback.test(source)) {
        problems.push({
            file: client,
            what: 'no fallback for an unknown code',
            why: "A SCREAMING_SNAKE code with no translation must fall back to errors.INTERNAL — a raw code must never reach the user's eyes.",
        });
    }
    return problems;
}
