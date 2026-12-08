/**
 * The rules for the code that runs in an app, whichever framework draws it: no native
 * dialogs, failures told through the one `notify`, every caught failure reported, and icons
 * in `components/icons/`, as `.vue` or `.tsx` components. Then
 * the framework's own rules: vue.ts for Vue, and for React the PascalCase its components need.
 */
import type { Linter } from 'eslint';

import type { Frontend } from '../frontend.ts';
import { bannedPackages } from './banned-packages.ts';
import { REACT_NAMING_CONVENTION } from './naming.ts';
import { vueStandards } from './vue.ts';

/** A frontend's unit tests, beside the code it tests. */
export const UNIT_TESTS = ['**/__tests__/**', '**/*.test.{ts,tsx}', '**/*.spec.{ts,tsx}'];

/** Where each framework keeps the notification module: Vue's composables, React's hooks. */
const NOTIFICATIONS_FOLDER: Record<Frontend, string> = { vue: 'composables', react: 'hooks' };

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
 * @param layout.vue The Vue components, which a React app has none of.
 * @param layout.frontend Everything that runs in the app.
 */
export const appStandards = (framework: Frontend, layout: { vue: string[]; frontend: string[] }): Linter.Config[] => [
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
    ...iconStandards(framework === 'vue' ? layout.vue : layout.vue.map((glob) => glob.replace(/\.vue$/, '.tsx'))),
    ...(framework === 'vue'
        ? vueStandards(layout)
        : [{ files: layout.frontend, rules: { '@typescript-eslint/naming-convention': REACT_NAMING_CONVENTION } }]),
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
