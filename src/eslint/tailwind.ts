/**
 * The class lists of an app styled with Tailwind, through eslint-plugin-better-tailwindcss,
 * read against the project's own entry stylesheet so its tokens are the classes that exist.
 * Correctness only: the order of the classes and their wrapping are Prettier's, through
 * prettier-plugin-tailwindcss. The rest of the Tailwind standard that a class shows is
 * `no-restricted-classes`: no `dark:`, `focus-visible:` for a ring, mobile first, and no
 * bracketed value where a token exists.
 */
import fs from 'node:fs';
import path from 'node:path';

import type { Linter } from 'eslint';
import betterTailwind from 'eslint-plugin-better-tailwindcss';

/** One `no-restricted-classes` entry: a pattern matched against each class, and why it is refused. */
type Restriction = { pattern: string; message: string; fix?: string };

/** A bracketed value for something `@theme` has a token for: `bg-[#e11d48]`, `text-[17px]`, `p-[13px]`. */
const RAW_VALUE = String.raw`^(?:.*:)?-?(?:text|font|leading|tracking|rounded(?:-[a-z]+)?|shadow|p[xytrblse]?|m[xytrblse]?|gap(?:-[xy])?|space-[xy])-\[`;

/** The standard's class rules a list shows, with the reason each one is refused. */
const RESTRICTIONS: Restriction[] = [
    {
        pattern: '(?:^|:)dark:',
        message:
            'No `dark:` variant. The theme lives in themes.css as a `[data-theme]` block; `dark:` doubles every class and knows only two themes.',
    },
    {
        pattern: '^(.*?)focus:((?:ring|outline).*)$',
        message:
            'A ring on `focus:` shows on every mouse click. Use `$1focus-visible:$2`, which shows it to the keyboard.',
        fix: '$1focus-visible:$2',
    },
    {
        pattern: String.raw`(?:^|:)(?:max-[^:]+|min-\[[^\]]*\]):`,
        message:
            'Mobile first. Unprefixed classes are the phone layout and the breakpoint tokens (`md:` and up) add to it; a new breakpoint is a `--breakpoint-*` token.',
    },
    {
        pattern: String.raw`-\[(?:#|(?:rgba?|hsla?|oklch|oklab|lch|lab|color|color-mix)\()`,
        message: 'A colour is a token. Add it to `@theme` by its role, and every theme gets to override it.',
    },
    {
        pattern: RAW_VALUE,
        message:
            'A raw value where `@theme` has a scale. Use the scale, or add the token; brackets are for one-off layout (`grid-cols-[14rem_1fr]`, `max-w-[60ch]`).',
    },
];

/** The plugin's correctness rules, and the stylistic ones that fix a class rather than move it. */
const RULES: Linter.RulesRecord = {
    'better-tailwindcss/no-unknown-classes': 'error',
    'better-tailwindcss/no-concatenated-classes': 'error',
    'better-tailwindcss/no-conflicting-classes': 'error',
    'better-tailwindcss/no-duplicate-classes': 'error',
    'better-tailwindcss/no-deprecated-classes': 'error',
    'better-tailwindcss/no-unnecessary-whitespace': 'error',
    'better-tailwindcss/enforce-canonical-classes': 'error',
    'better-tailwindcss/no-restricted-classes': ['error', { restrict: RESTRICTIONS }],
};

/**
 * @param rootDir The project root, where the plugin resolves tailwindcss and the entry from.
 * @param styles The styles folder, as the `tailwind-standards` gate is given it.
 * @param files The files whose class lists are read: the browser code and the templates.
 */
export function tailwindBlocks(rootDir: string, styles: string | undefined, files: string[]): Linter.Config[] {
    if (styles === undefined) {
        throw new Error(
            "styling: 'tailwind' checks every class against the project's entry stylesheet, found from the tailwind-standards gate's `styles`. Write it there as a string: `'tailwind-standards': { styles: 'src/styles', … }`, or skip the gate until the folder exists.",
        );
    }
    const entryPoint = `${styles}/index.css`;
    if (!fs.existsSync(path.join(rootDir, entryPoint))) {
        throw new Error(
            `styling: 'tailwind' checks every class against ${entryPoint}, and there is no such file. The Tailwind standard's styles folder holds it.`,
        );
    }
    return [
        {
            files,
            plugins: { 'better-tailwindcss': betterTailwind },
            // Classes a stylesheet declares (`.prose` for rendered Markdown) are known, not unknown.
            settings: { 'better-tailwindcss': { cwd: rootDir, entryPoint, detectComponentClasses: true } },
            rules: RULES,
        },
    ];
}
