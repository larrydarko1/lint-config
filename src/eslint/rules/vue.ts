import type { Linter } from 'eslint';

import { bannedPackages } from './banned-packages.ts';

export const aliasOnlyImportPatterns = [
    {
        group: ['../*', './*'],
        message:
            'Use the `@/` alias, not a relative path — `@/composables/feed/useFeed`, not `../../composables/feed/useFeed` or `./useFeed`. Relative paths break silently when a file moves and hide the import depth.',
    },
];

/** A frontend's unit tests, beside the code it tests. */
export const UNIT_TESTS = ['**/__tests__/**', '**/*.test.{ts,tsx}', '**/*.spec.{ts,tsx}'];

export const noStoreLibraryPatterns = [
    bannedPackages(
        ['pinia', 'vuex'],
        'No store library by default — state lives in composables. Reach for a store only when state is genuinely cross-view and shared by 3+ unrelated components, and add the exception here deliberately.',
    ),
];

export const noToastLibraryPatterns = [
    bannedPackages(
        [
            'vue-toastification',
            'vue-sonner',
            'notivue',
            'vue3-toastify',
            'vue-toast-notification',
            '@kyvg/vue3-notification',
            'sweetalert2',
        ],
        "No notification library — the app owns one notification component and one function that feeds it (`notify.error(…)`), styled with the app's tokens and translated with its locale. A second channel splits where messages appear and how repeats collapse.",
    ),
];

/**
 * @param layout.vue The components.
 * @param layout.frontend Everything that runs in the Vue app, components and scripts both.
 */
export const vueStandards = (layout: { vue: string[]; frontend: string[] }): Linter.Config[] => [
    // One home for icons — see icons.ts.
    { files: layout.vue, ignores: iconFiles(layout.vue), rules: { 'larry/no-inline-svg': 'error' } },
    { files: iconFiles(layout.vue), rules: { 'larry/icon-component': 'error' } },
    {
        files: layout.vue,
        rules: {
            'vue/component-api-style': ['error', ['script-setup']],
            'vue/block-order': ['error', { order: ['script', 'template', 'style'] }],
            'vue/define-props-declaration': ['error', 'type-based'],
            'vue/define-emits-declaration': ['error', 'type-based'],
            'vue/require-macro-variable-name': 'error',
            'vue/require-explicit-emits': 'error',
            'vue/no-required-prop-with-default': 'error',
            'vue/no-template-shadow': 'error',
            'vue/no-v-text': 'error',
            'vue/v-for-delimiter-style': 'error',
            'vue/prefer-true-attribute-shorthand': 'error',
            'vue/prefer-separate-static-class': 'error',
            'vue/no-unused-refs': 'error',
            'vue/block-lang': ['error', { script: { lang: 'ts' } }],
            'vue/define-macros-order': 'error',
            // A component the template names but nothing imports renders as an unknown element, silently.
            // The router's and vue-i18n's are registered globally by their plugins.
            'vue/no-undef-components': [
                'error',
                { ignorePatterns: ['^(RouterView|RouterLink|router-view|router-link|i18n-t|I18nT)$'] },
            ],
            'vue/no-undef-properties': 'error',
            // A prop or emit nobody reads is a contract the parent keeps paying for.
            'vue/no-unused-properties': 'error',
            'vue/no-unused-emit-declarations': 'error',
            'vue/require-explicit-slots': 'error',
            'vue/prefer-use-template-ref': 'error',
            'vue/no-template-target-blank': 'error',
            'vue/no-useless-v-bind': 'error',
            'vue/no-useless-mustaches': 'error',
            'vue/no-restricted-syntax': [
                'error',
                {
                    selector: 'TSAsExpression',
                    message:
                        'No `as` in a template: the type rules cannot see it there. Move the expression into `<script setup>` and narrow it with a check — `targetOf(e, HTMLInputElement)`, a typed computed, a typed helper.',
                },
            ],
        },
    },
    {
        files: layout.frontend,
        rules: {
            'vue/no-ref-object-reactivity-loss': 'error',
            'vue/require-typed-ref': 'error',
            'vue/no-side-effects-in-computed-properties': 'error',
            'larry/no-native-dialog': 'error',
            'larry/notify-usage': 'error',
        },
    },
    // A test catches to assert on the failure; that is the test's way of showing it.
    { files: layout.frontend, ignores: UNIT_TESTS, rules: { 'larry/catch-reports': 'error' } },
    { files: layout.vue, rules: { 'larry/notification-center': 'error' } },
];

/** Where the standard keeps icons, under each components glob: `src/**\/*.vue` → `src/components/icons/*.vue`. */
const iconFiles = (vue: string[]): string[] =>
    vue.map((glob) => glob.replace(/\*\*\/\*\.vue$/, 'components/icons/*.vue'));
