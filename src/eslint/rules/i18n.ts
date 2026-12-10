import vueI18n from '@intlify/eslint-plugin-vue-i18n';
import type { ESLint, Linter } from 'eslint';
import * as jsoncParser from 'jsonc-eslint-parser';

import { angularTemplates } from '../framework-plugins.ts';
import type { Frontend } from '../frontend.ts';
import { UNIT_TESTS } from './app.ts';
import { RAW_TEXT_IGNORED } from './raw-text.ts';

export type I18nOptions = {
    /** The locale files as an ESLint glob. Defaults to the family's. */
    localeFiles?: string;
    /** The same set as the plugin wants it. Defaults to `./` + `localeFiles`. */
    localeDir?: string;
    /** The vue-i18n message syntax to validate. Defaults to `^11.0.0`. */
    messageSyntaxVersion?: string;
    /**
     * Literals that are not translatable copy — the app's own name, usually, since a
     * brand name reads the same in every locale.
     */
    ignoreText?: string[];
    /**
     * Keys `no-unused-keys` cannot see: namespaces addressed by a computed key, or a key
     * read as a plain property instead of through `t()`. Each entry goes unchecked, so
     * keep the list short.
     */
    unscannedKeys?: string[];
    /** The tree the unused-key scan reads. Defaults to the family's. */
    usageSrc?: string;
    /** Locale names that are not language codes but are meant to be there, like a joke locale. */
    customLocales?: string[];
};

// eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- the plugin's own types disagree with ESLint's under exactOptionalPropertyTypes; ESLint validates it at load. The same object, not a copy: a consumer registering it too would otherwise be refused.
const vueI18nPlugin = vueI18n as unknown as ESLint.Plugin;

/** Whether the family's `locales` role is read: not with i18n off, nor when `localeFiles` names the files itself. */
export const readsLocalesRole = (options: I18nOptions | false | undefined): boolean =>
    options !== false && options?.localeFiles === undefined;

/**
 * A React app gets only `notify-translated`: the vue-i18n rules misread i18next's messages, and
 * i18next-cli checks its keys. An Angular app adds `no-raw-text` on its templates; Transloco's
 * keys manager checks its keys.
 * @param layout.vue The components.
 * @param layout.frontend Everything that runs in the app, components and scripts both.
 * @param layout.framework What the app is built with.
 * @param layout.localeFiles The family's default for `options.localeFiles`.
 * @param layout.usageSrc The family's default for `options.usageSrc`.
 */
export const i18nStandards = (
    layout: { vue: string[]; frontend: string[]; framework: Frontend; localeFiles: string; usageSrc: string },
    options: I18nOptions = {},
): Linter.Config[] => {
    const {
        localeFiles = layout.localeFiles,
        localeDir = `./${localeFiles}`,
        messageSyntaxVersion = '^11.0.0',
        ignoreText = [],
        unscannedKeys = [],
        usageSrc = layout.usageSrc,
        customLocales = [],
    } = options;

    const noUnknownLocale: Linter.RuleEntry = ['error', { locales: customLocales }];
    // A test calls the module with plain strings to check what it does with them.
    const translated: Linter.Config = {
        files: layout.frontend,
        ignores: UNIT_TESTS,
        rules: { 'larry/notify-translated': 'error' },
    };

    if (layout.framework === 'react') return [translated];
    if (layout.framework === 'angular') {
        return [
            translated,
            { files: angularTemplates(layout.frontend), rules: { 'larry/no-raw-text': ['error', { ignoreText }] } },
        ];
    }
    return [
        {
            settings: {
                'vue-i18n': {
                    localeDir,
                    messageSyntaxVersion,
                },
            },
        },
        {
            files: layout.vue,
            plugins: { '@intlify/vue-i18n': vueI18nPlugin },
            rules: {
                '@intlify/vue-i18n/no-raw-text': [
                    'error',
                    {
                        // Pure whitespace/number/punctuation/symbol runs, and empty-string ternary branches.
                        ignorePattern: RAW_TEXT_IGNORED,
                        ignoreText,
                    },
                ],
                'vue/no-restricted-block': [
                    'error',
                    {
                        element: 'i18n',
                        message: `No per-component <i18n> blocks — every key lives in ${localeFiles.replace('*', '<locale>')}. A block splits a key away from its siblings, and no locale-parity check can see it.`,
                    },
                ],
                '@intlify/vue-i18n/no-i18n-t-path-prop': 'error',
            },
        },
        {
            files: layout.frontend,
            plugins: { '@intlify/vue-i18n': vueI18nPlugin },
            rules: {
                '@intlify/vue-i18n/no-missing-keys': 'error',
                '@intlify/vue-i18n/valid-message-syntax': 'error',
                '@intlify/vue-i18n/valid-plural-forms': 'error',
                '@intlify/vue-i18n/no-unknown-locale': noUnknownLocale,
                '@intlify/vue-i18n/prefer-linked-key-with-paren': 'error',
            },
        },
        translated,
        {
            files: [localeFiles],
            plugins: { '@intlify/vue-i18n': vueI18nPlugin },
            languageOptions: { parser: jsoncParser },
            rules: {
                '@typescript-eslint/naming-convention': 'off',
                '@intlify/vue-i18n/no-missing-keys-in-other-locales': 'error',
                '@intlify/vue-i18n/no-duplicate-keys-in-locale': 'error',
                '@intlify/vue-i18n/valid-message-syntax': 'error',
                '@intlify/vue-i18n/valid-plural-forms': 'error',
                '@intlify/vue-i18n/no-unknown-locale': noUnknownLocale,
                '@intlify/vue-i18n/prefer-linked-key-with-paren': 'error',
                '@intlify/vue-i18n/no-unused-keys': [
                    'error',
                    {
                        src: usageSrc,
                        extensions: ['.ts', '.tsx', '.vue'],
                        ignores: unscannedKeys,
                    },
                ],
            },
        },
    ];
};
