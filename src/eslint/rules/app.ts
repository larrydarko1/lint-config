/**
 * The rules for the code that runs in an app, whichever framework draws it: no native
 * dialogs, failures told through the one `notify`, every caught failure reported, and icons
 * in `components/icons/` as `.vue` or `.tsx` components, or Angular's `shared/icons/`. Then
 * the framework's own rules: vue.ts for Vue, for React the PascalCase its components need,
 * and for Angular the one notification center in `app.html`.
 */
import type { Linter } from 'eslint';

import type { Frontend } from '../frontend.ts';
import { bannedPackages } from './banned-packages.ts';
import { REACT_NAMING_CONVENTION } from './naming.ts';
import { vueStandards } from './vue.ts';

/** A frontend's unit tests, beside the code it tests. */
export const UNIT_TESTS = ['**/__tests__/**', '**/*.test.{ts,tsx}', '**/*.spec.{ts,tsx}'];

/** Where each framework keeps the notification module: Vue's composables, React's hooks, Angular's shared UI. */
const NOTIFICATIONS_FOLDER: Record<Frontend, string> = { vue: 'composables', react: 'hooks', angular: 'shared' };

const FRAMEWORK_STANDARDS: Record<
    Frontend,
    (layout: { vue: string[]; templates: string[]; frontend: string[] }) => Linter.Config[]
> = {
    vue: (layout): Linter.Config[] => [...iconStandards(layout.vue), ...vueStandards(layout)],
    react: (layout): Linter.Config[] => [
        ...iconStandards(layout.vue.map((glob) => glob.replace(/\.vue$/, '.tsx'))),
        { files: layout.frontend, rules: { '@typescript-eslint/naming-convention': REACT_NAMING_CONVENTION } },
    ],
    angular: (layout): Linter.Config[] => [
        ...angularIconStandards(
            layout.vue.map((glob) => glob.replace(/\*\*\/\*\.vue$/, '**/shared/icons/*.ts')),
            layout.templates,
        ),
        { files: layout.templates, rules: { 'larry/notification-center': 'error' } },
    ],
};

export const noStoreLibraryPatterns = [
    bannedPackages(
        ['pinia', 'vuex', 'redux', '@reduxjs/toolkit', 'react-redux', 'zustand', 'jotai', 'mobx', 'recoil'],
        'No store library by default — state lives in composables (Vue) or hooks and the query cache (React). Reach for a store only when state is genuinely cross-view and shared by 3+ unrelated components, and add the exception here deliberately.',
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
            'react-toastify',
            'react-hot-toast',
            'sonner',
            'notistack',
            'sweetalert2',
        ],
        "No notification library — the app owns one notification component and one function that feeds it (`notify.error(…)`), styled with the app's tokens and translated with its locale. A second channel splits where messages appear and how repeats collapse.",
    ),
];

/**
 * @param layout.vue The Vue components, which a React or Angular app has none of.
 * @param layout.templates The Angular templates, which a Vue or React app has none of.
 * @param layout.frontend Everything that runs in the app.
 */
export const appStandards = (
    framework: Frontend,
    layout: { vue: string[]; templates: string[]; frontend: string[] },
): Linter.Config[] => [
    {
        files: layout.frontend,
        rules: {
            'larry/no-native-dialog': 'error',
            'larry/notify-usage': ['error', { folder: NOTIFICATIONS_FOLDER[framework] }],
        },
    },
    // A test catches to assert on the failure; that is the test's way of showing it.
    { files: layout.frontend, ignores: UNIT_TESTS, rules: { 'larry/catch-reports': 'error' } },
    // One home for icons — see icons.ts.
    ...FRAMEWORK_STANDARDS[framework](layout),
];

/**
 * @param components Each components glob, `src/**\/*.vue` or `src/**\/*.tsx`, beside which the
 * icons folder sits: `src/components/icons/*.vue`.
 */
function iconStandards(components: string[]): Linter.Config[] {
    const icons = components.map((glob) => glob.replace(/\*\*\/\*\.(vue|tsx)$/, 'components/icons/*.$1'));
    return [
        { files: components, ignores: icons, rules: { 'larry/no-inline-svg': 'error' } },
        { files: icons, rules: { 'larry/icon-component': 'error' } },
    ];
}

/**
 * An Angular icon is a `.ts` component whose drawing is its inline template, which the
 * processor hands ESLint as a file of its own beneath the `.ts`: `icon-search.ts/…component.html`.
 * @param icons Each icons folder's components, `src/**\/shared/icons/*.ts`.
 * @param templates Every template, where an inline `<svg>` is judged.
 */
const angularIconStandards = (icons: string[], templates: string[]): Linter.Config[] => {
    const iconTemplates = icons.map((glob) => `${glob}/*.html`);
    return [
        { files: templates, ignores: iconTemplates, rules: { 'larry/no-inline-svg': 'error' } },
        { files: icons, ignores: UNIT_TESTS, rules: { 'larry/icon-component': 'error' } },
        { files: iconTemplates, rules: { 'larry/icon-component': 'error' } },
    ];
};
