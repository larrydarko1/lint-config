/**
 * What runs on staged files before a commit. Each project's hook decides what
 * else to run around it (a typecheck, for instance) — that stays in .husky/.
 */

export type LintStagedOptions = {
    /** Also run `stylelint --fix` on staged CSS, SCSS and Vue files. Defaults to false. */
    stylelint?: boolean;
    /** Extra glob → command entries, merged last. */
    tasks?: Record<string, string | string[]>;
};

export function lintStaged(options: LintStagedOptions = {}): Record<string, string | string[]> {
    const { stylelint = false, tasks = {} } = options;

    return {
        // Prettier first, so ESLint judges the lines as they will be committed; again after, to lay out what ESLint fixed.
        '*.{js,mjs,cjs,ts,tsx,vue}': ['prettier --write', 'eslint --fix', 'prettier --write'],
        // Angular templates; index.html, which no ESLint config parses, is skipped without a warning.
        '*.html': ['prettier --write', 'eslint --fix --no-warn-ignored', 'prettier --write'],
        ...(stylelint ? { '*.{css,scss,vue}': ['stylelint --fix'] } : {}),
        '*.{css,scss,json,md}': ['prettier --write'],
        ...tasks,
    };
}

export default lintStaged();
