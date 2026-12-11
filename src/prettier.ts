import { fileURLToPath } from 'node:url';

import type { Config } from 'prettier';

/** Takes no options: a project that needs a different value spreads this and overrides the one key. */
export const prettierConfig: Config = {
    singleQuote: true,
    useTabs: false,
    tabWidth: 4,
    printWidth: 120,
    quoteProps: 'consistent',
    objectWrap: 'preserve',
    trailingComma: 'all',
    bracketSameLine: true,
    arrowParens: 'always',
    htmlWhitespaceSensitivity: 'strict',
    vueIndentScriptAndStyle: false,
    semi: true,
    bracketSpacing: true,
    endOfLine: 'lf',
    singleAttributePerLine: true,
    // An Angular template's `@if` and `@for` blocks need Angular's parser; the HTML one reads them as text and drops their indentation.
    overrides: [{ files: '*.html', excludeFiles: 'index.html', options: { parser: 'angular' } }],
};

/**
 * The same config for an app styled with Tailwind: prettier-plugin-tailwindcss sorts each class
 * list, reading the entry stylesheet so the project's own utilities sort among Tailwind's. The
 * plugin is loaded from this package, so the project does not install it.
 * @param stylesheet The Tailwind entry, relative to the Prettier config: `'./src/styles/index.css'`.
 */
export function tailwindPrettierConfig(stylesheet: string): Config {
    return {
        ...prettierConfig,
        plugins: [fileURLToPath(import.meta.resolve('prettier-plugin-tailwindcss'))],
        tailwindStylesheet: stylesheet,
    };
}

/** @alias The same config, for `export { default } from '@larrydarko/lint-config/prettier'`. */
export default prettierConfig;
