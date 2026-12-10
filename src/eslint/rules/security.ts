import type { Linter } from 'eslint';

/** A project function whose output is safe to hand to an HTML sink. */
type Sanitizer = {
    /** The call as written: `renderInline` (also matches `this.renderInline`) or `marked.parseInline`. */
    name: string;
    /** Why its output cannot carry markup the project did not write. */
    why: string;
};

export type SecurityOptions = {
    /**
     * Components allowed to use `v-html`, or Angular templates allowed to bind `[innerHTML]`:
     * markup sanitised on the way in, or static copy the project authors itself — never
     * anything a user submitted.
     */
    vHtmlAllowed?: string[];
    /** Functions beyond `escapeHtml` and `DOMPurify.sanitize` whose output may reach an HTML sink. */
    sanitizers?: Sanitizer[];
};

export const bannedCryptoModules = [
    {
        name: 'bcrypt',
        message: 'Password hashing must use Argon2id (argon2), never bcrypt',
    },
    {
        name: 'bcryptjs',
        message: 'Password hashing must use Argon2id (argon2), never bcrypt',
    },
    {
        name: 'scrypt-js',
        message: 'Password hashing must use Argon2id (argon2), never scrypt',
    },
    {
        name: 'scryptsy',
        message: 'Password hashing must use Argon2id (argon2), never scrypt',
    },
    {
        name: 'crypto-js',
        message: 'Use Node’s built-in `node:crypto` (AES-256-GCM / HMAC-SHA-256), not crypto-js',
    },
];

/**
 * @param layout.code Everything the crypto, `eval` and unescaped-RegExp bans cover.
 * @param layout.vue The components `v-html` is banned in; none for a family with no frontend.
 * @param layout.templates The Angular templates `[innerHTML]` is banned in; none for any other frontend.
 * @param layout.browser The code that runs in a page, where the HTML sinks are banned; none for a family with no frontend.
 * @param layout.tests The tests, which never ship: the RegExp and HTML-sink rules leave them out.
 */
export const securityStandards = (
    layout: { code: string[]; vue: string[]; templates: string[]; browser: string[]; tests: string[] },
    options: SecurityOptions = {},
): Linter.Config[] => {
    const { vHtmlAllowed = [], sanitizers = [] } = options;
    for (const { name, why } of sanitizers) {
        // eslint.config.js is plain JavaScript, so a `why` left out arrives as undefined.
        if (typeof why !== 'string' || why.trim() === '') {
            throw new Error(
                `security.sanitizers: \`${name}\` has no \`why\`. Naming a function safe is a claim about what it does, so write down why its output is.`,
            );
        }
    }
    return [
        {
            files: layout.code,
            rules: {
                'no-restricted-imports': ['error', { paths: bannedCryptoModules }],
                'no-eval': 'error',
                'no-implied-eval': 'error',
            },
        },
        { files: layout.code, ignores: layout.tests, rules: { 'larry/no-unescaped-regexp': 'error' } },
        ...(layout.browser.length > 0
            ? [
                  {
                      files: layout.browser,
                      ignores: layout.tests,
                      rules: {
                          'larry/no-unsanitized-html': [
                              'error',
                              { sanitizers: sanitizers.map((sanitizer) => sanitizer.name) },
                          ],
                      },
                  } satisfies Linter.Config,
              ]
            : []),
        ...(layout.vue.length > 0
            ? [{ files: layout.vue, rules: { 'vue/no-v-html': 'error' } } satisfies Linter.Config]
            : []),
        ...(layout.templates.length > 0
            ? [{ files: layout.templates, rules: { 'larry/no-html-binding': 'error' } } satisfies Linter.Config]
            : []),
        ...(vHtmlAllowed.length > 0
            ? [
                  {
                      files: vHtmlAllowed,
                      rules:
                          layout.templates.length > 0 ? { 'larry/no-html-binding': 'off' } : { 'vue/no-v-html': 'off' },
                  } satisfies Linter.Config,
              ]
            : []),
    ];
};
