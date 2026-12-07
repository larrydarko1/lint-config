import type { Linter } from 'eslint';
import noUnsanitized from 'eslint-plugin-no-unsanitized';

/** A project function whose output is safe to hand to an HTML sink. */
type Sanitizer = {
    /** The call as written: `renderInline` (also matches `this.renderInline`) or `marked.parseInline`. */
    name: string;
    /** Why its output cannot carry markup the project did not write. */
    why: string;
};

export type SecurityOptions = {
    /**
     * Components allowed to use `v-html`: markup sanitised on the way in, or static copy
     * the project authors itself — never anything a user submitted.
     */
    vHtmlAllowed?: string[];
    /** Functions beyond `escapeHtml` and `DOMPurify.sanitize` whose output may reach an HTML sink. */
    sanitizers?: Sanitizer[];
};

/** Calls every project may hand to an HTML sink without naming them. */
const BUILT_IN_SANITIZERS = ['escapeHtml', 'DOMPurify.sanitize'];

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
 * @param layout.code Everything the crypto and `eval` bans cover.
 * @param layout.vue The components `v-html` is banned in; none for a family with no frontend.
 * @param layout.browser The code that runs in a page, where the HTML sinks are banned; none for a family with no frontend.
 * @param layout.browserTests The tests among it, which never ship.
 */
export const securityStandards = (
    layout: { code: string[]; vue: string[]; browser: string[]; browserTests: string[] },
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
    const names = [...BUILT_IN_SANITIZERS, ...sanitizers.map((sanitizer) => sanitizer.name)].flatMap((name) => [
        name,
        `this.${name}`,
    ]);
    const escape = { methods: names, taggedTemplates: names };

    return [
        {
            files: layout.code,
            rules: {
                'no-restricted-imports': ['error', { paths: bannedCryptoModules }],
                'no-eval': 'error',
                'no-implied-eval': 'error',
            },
        },
        ...(layout.browser.length > 0
            ? [
                  {
                      files: layout.browser,
                      ignores: layout.browserTests,
                      plugins: { 'no-unsanitized': noUnsanitized },
                      rules: {
                          'no-unsanitized/property': ['error', { escape }],
                          'no-unsanitized/method': ['error', { escape }],
                      },
                  } satisfies Linter.Config,
              ]
            : []),
        ...(layout.vue.length > 0
            ? [{ files: layout.vue, rules: { 'vue/no-v-html': 'error' } } satisfies Linter.Config]
            : []),
        ...(vHtmlAllowed.length > 0
            ? [{ files: vHtmlAllowed, rules: { 'vue/no-v-html': 'off' } } satisfies Linter.Config]
            : []),
    ];
};
