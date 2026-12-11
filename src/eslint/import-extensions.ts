/**
 * Whether an import names its file's extension. Bundled code omits `.ts`, since the bundler
 * resolves it; code Node runs directly must name the real `.ts` file, or Node can't find it.
 */
import type { Linter } from 'eslint';
import { createTypeScriptImportResolver } from 'eslint-import-resolver-typescript';
import importX from 'eslint-plugin-import-x';

export type ImportExtensionsOptions = {
    /** Folders Node executes directly (`['scripts/**\/*.ts']`), where the specifier must name the real `.ts` file. */
    nodeRun?: string[];
};

/** Bundled code omits `.ts`; code Node runs directly must name it. */
export const importExtensionBlocks = (option: boolean | ImportExtensionsOptions): Linter.Config[] => {
    const { nodeRun = [] } = typeof option === 'object' ? option : {};
    return [
        {
            files: ['**/*.{ts,tsx,vue}'],
            plugins: { 'import-x': importX },
            settings: {
                'import-x/resolver-next': [createTypeScriptImportResolver({ alwaysTryTypes: true })],
            },
            rules: {
                // ignorePackages skips deep package imports (e.g. 'electron-log/main.js').
                'import-x/extensions': [
                    'error',
                    'never',
                    { ignorePackages: true, pattern: { vue: 'always', json: 'always' } },
                ],
            },
        },
        ...(nodeRun.length > 0
            ? [
                  {
                      files: nodeRun,
                      rules: {
                          'import-x/extensions': ['error', 'always', { ignorePackages: true }],
                      },
                  } satisfies Linter.Config,
              ]
            : []),
    ];
};
