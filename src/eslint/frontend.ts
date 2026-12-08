/**
 * The framework an app's frontend is built with. Only the families that ship a frontend
 * choose one, and Vue is the default. React is wired the same way in each of them, though
 * only an SPA has been run against a real React app so far.
 */
import type { PresetName } from './presets.ts';

export type Frontend = (typeof FRONTENDS)[number];

/** A family that ships a frontend, so one that chooses its framework. */
export type AppFamily = (typeof APP_FAMILIES)[number];

export const FRONTENDS = ['vue', 'react'] as const;

export const APP_FAMILIES = ['electron', 'fullstack', 'spa', 'tauri'] as const satisfies readonly PresetName[];

/**
 * The framework `larry()` was given, held to the family, and whether `.vue` files are parsed.
 * eslint.config.js is plain JavaScript, so a wrong value fails here rather than linting as Vue.
 */
export function resolveFrontend(
    preset: PresetName,
    options: { frontend?: unknown; vue?: boolean },
): { frontend: Frontend; vue: boolean } {
    const { frontend = 'vue' } = options;
    if (options.frontend !== undefined && !isAppFamily(preset)) {
        throw new Error(`larry({ frontend }) chooses an app's framework; the '${preset}' preset has no frontend.`);
    }
    if (!isFrontend(frontend)) {
        throw new Error(`larry({ frontend }) is 'vue' or 'react', not ${JSON.stringify(frontend)}.`);
    }
    if (frontend === 'react' && options.vue === true) {
        throw new Error('larry({ vue: true }) parses `.vue` files, and a React app has none: leave `vue` out.');
    }
    return { frontend, vue: options.vue ?? (isAppFamily(preset) && frontend === 'vue') };
}

export const isFrontend = (value: unknown): value is Frontend => FRONTENDS.some((name) => name === value);

export const isAppFamily = (family: string): family is AppFamily => APP_FAMILIES.some((name) => name === family);
