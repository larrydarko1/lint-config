/** Packages banned by name in `no-restricted-imports`, and the list every boundary between a UI and the rest bans. */

/** Every UI framework the standards support, with the libraries only an app built with one loads. */
export const UI_FRAMEWORKS = [
    'vue',
    '@vue',
    'vue-router',
    'pinia',
    'vue-i18n',
    'react',
    'react-dom',
    'react-router',
    'react-i18next',
    '@tanstack/react-query',
    '@angular',
    '@jsverse/transloco',
];

/**
 * A `no-restricted-imports` pattern that bans packages by name, each with every subpath.
 *
 * `group` cannot say this: its entries are gitignore globs, so a bare `electron` in a group
 * matches that segment at any depth and bans `@/schemas/electron` and `./electron` along with
 * the package. An anchored regex matches the specifier from its first character, so only the
 * package itself and `<name>/…` are banned. A name ending in `:` is a scheme — `node:` bans
 * every `node:` specifier.
 */
export const bannedPackages = (names: string[], message: string): { regex: string; message: string } => ({
    regex: `^(?:${names.map(alternative).join('|')})$`,
    message,
});

const escape = (name: string): string => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const alternative = (name: string): string => (name.endsWith(':') ? `${escape(name)}.*` : `${escape(name)}(?:/.*)?`);
