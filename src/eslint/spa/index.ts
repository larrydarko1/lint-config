/**
 * The SPA family: one browser app (Vue, React or Angular), in one package, with no server of its own.
 * Its rules are the shared ones in ../rules and the app's areas in ./areas.ts, given
 * this layout's folders; the full-stack family gives the same areas its frontend, with
 * the rules for a client of its own API on top. The selectors a project composes into
 * its own `no-restricted-syntax` blocks are re-exported individually below.
 */
import { familyStandards, type FamilyStandards } from '../family.ts';
import { angularTemplates } from '../framework-plugins.ts';
import { PRESETS } from '../presets.ts';
import { appStandards } from '../rules/app.ts';
import { testCodeSelectors } from '../rules/code-style.ts';
import { envStandards } from '../rules/env.ts';
import { htmlStandards, type HtmlOptions } from '../rules/html.ts';
import { i18nStandards, readsLocalesRole, type I18nOptions } from '../rules/i18n.ts';
import { refactoringStandards, type RefactoringOptions } from '../rules/refactoring.ts';
import { securityStandards, type SecurityOptions } from '../rules/security.ts';
import { testingStandards } from '../rules/testing.ts';
import { typescriptStandards } from '../rules/typescript.ts';
import { frontendAreas } from './areas.ts';

export { bannedCryptoModules } from '../rules/security.ts';
export { configModuleSelectors, noImportMetaEnv } from '../rules/env.ts';
export { noSingleLetterDeclaration, noFileURLToPath } from '../rules/code-style.ts';
export { tsSourceSelectors } from '../rules/typescript.ts';
export { noStoreLibraryPatterns, noToastLibraryPatterns } from '../rules/app.ts';
export { aliasOnlyImportPatterns } from '../rules/vue.ts';
export { functionContractsPlugin } from '../rules/function-contracts.ts';
export { utilsBannedImportPatterns } from '../rules/layering.ts';

export type SpaStandardsOptions = {
    /** See rules/security.ts — `vHtmlAllowed` and `sanitizers`. */
    security?: SecurityOptions;
    /**
     * `consoleAllowed`: files where `console` is the point — the app shell reporting a
     * boot failure it cannot yet report any other way.
     */
    logging?: { consoleAllowed?: string[] };
    /** See rules/html.ts — `globalStylesheet`. */
    html?: HtmlOptions;
    /** See rules/refactoring.ts — `markerFiles`. */
    refactoring?: RefactoringOptions;
    /** See rules/i18n.ts. Pass `false` for a single-language app. */
    i18n?: I18nOptions | false;
};
const E2E = ['e2e/**/*.ts'];

/** Tests sit beside the code, wherever the app is, so they are the same globs in every layout. */
const { tests: TESTS } = PRESETS.spa;

export function spaStandards(options: SpaStandardsOptions = {}): FamilyStandards<'spa'> {
    const { security, logging = {}, html, refactoring, i18n } = options;
    const { consoleAllowed = [] } = logging;

    return familyStandards('spa', readsLocalesRole(i18n) ? ['src', 'locales'] : ['src'], (layout, { framework }) => {
        /** The app's own code: what ships, and everything that runs in the app. */
        const source = [`${layout.src}/**/*.{ts,tsx,vue}`];
        const vue = [`${layout.src}/**/*.vue`];
        const templates = framework === 'angular' ? angularTemplates(source) : [];

        return [
            ...securityStandards({ code: source, vue, templates, browser: source, tests: TESTS }, security),
            ...typescriptStandards({ source, code: [...source, ...E2E], defaultExportAllowed: [] }),
            ...envStandards([...TESTS, 'scripts/**/*.ts', '*.config.{js,ts}']),
            ...(i18n === false
                ? []
                : i18nStandards(
                      {
                          vue,
                          frontend: source,
                          framework,
                          localeFiles: `${layout.locales}/*.json`,
                          usageSrc: layout.src,
                      },
                      i18n,
                  )),
            ...appStandards(framework, { vue, templates, frontend: source }),
            ...(framework === 'vue' ? htmlStandards({ vue, globalStylesheet: [] }, html) : []),
            ...refactoringStandards(
                { code: [...source, ...E2E], source, tests: TESTS, markerFiles: ['eslint.config.js'] },
                refactoring,
            ),
            ...testingStandards(['**/__tests__/**/*.{ts,tsx}', '**/*.test.{ts,tsx}', 'e2e/**/*.spec.ts']),
            ...frontendAreas(layout.src),
            { files: E2E, rules: { 'no-restricted-syntax': ['error', ...testCodeSelectors] } },
            ...(consoleAllowed.length > 0 ? [{ files: consoleAllowed, rules: { 'no-console': 'off' } }] : []),
        ];
    });
}
