/**
 * The framework a project's frontend is built with and how it is styled, each named once in
 * larry.config.ts, as `frontend` and `styling`: `larry()` reads them from there and
 * `larry check` gives them to the gates. The families that ship a frontend default to Vue
 * styled with SCSS. A base project names them only if it has a frontend, and the other
 * families have none to name.
 */
import type { PresetName } from './presets.ts';

export type Frontend = (typeof FRONTENDS)[number];

/** How the frontend is styled: SCSS modules and tokens, or Tailwind's utility classes. */
export type Styling = (typeof STYLINGS)[number];

/** A family that ships a frontend, so one that chooses its framework. */
export type AppFamily = (typeof APP_FAMILIES)[number];

const FRONTENDS = ['vue', 'react', 'angular'] as const;

export const STYLINGS = ['scss', 'tailwind'] as const;

export const APP_FAMILIES = ['electron', 'fullstack', 'spa', 'tauri'] as const satisfies readonly PresetName[];

/**
 * @param family The project's family.
 * @param stated `frontend` as larry.config.ts states it, `undefined` when left out.
 * @returns The framework, null for a project with none, or what is wrong with the value.
 */
export function frameworkOf(family: PresetName, stated: unknown): { frontend: Frontend | null } | { problem: string } {
    if (!isAppFamily(family) && family !== 'base' && stated !== undefined) {
        return {
            problem: `frontend is for a family that ships one: ${APP_FAMILIES.join(', ')}, or a base project that has one. A ${family} project has none: remove the line.`,
        };
    }
    if (stated !== undefined && !isFrontend(stated)) {
        const names = FRONTENDS.map((name) => `'${name}'`);
        return {
            problem: `frontend is ${names.slice(0, -1).join(', ')} or ${names.at(-1)}, not ${JSON.stringify(stated)}.`,
        };
    }
    return { frontend: stated ?? (isAppFamily(family) ? 'vue' : null) };
}

/**
 * @param family The project's family.
 * @param frontend The framework `frameworkOf` found, null for a project with none.
 * @param stated `styling` as larry.config.ts states it, `undefined` when left out.
 * @returns How the frontend is styled, null for a project with none, or what is wrong with the value.
 */
export function stylingOf(
    family: PresetName,
    frontend: Frontend | null,
    stated: unknown,
): { styling: Styling | null } | { problem: string } {
    if (frontend === null && stated !== undefined) {
        return {
            problem:
                family === 'base'
                    ? 'styling is for the frontend a base project names: add `frontend`, or remove the line.'
                    : `styling is for a family that ships a frontend: ${APP_FAMILIES.join(', ')}. A ${family} project has none: remove the line.`,
        };
    }
    if (stated !== undefined && !isStyling(stated)) {
        return {
            problem: `styling is ${STYLINGS.map((name) => `'${name}'`).join(' or ')}, not ${JSON.stringify(stated)}.`,
        };
    }
    return { styling: stated ?? (frontend === null ? null : 'scss') };
}

/**
 * The framework larry.config.ts names, held to the family, and whether `.vue` files are parsed.
 * @param config The config's file name and its `frontend`, or null for a project without one.
 * @param vue `larry({ vue })`, when given.
 */
export function resolveFrontend(
    preset: PresetName,
    config: { file: string; frontend: unknown } | null,
    vue: boolean | undefined,
): { frontend: Frontend | null; vue: boolean } {
    const framework = frameworkOf(preset, config?.frontend);
    if ('problem' in framework) throw new Error(`${config?.file ?? 'larry.config.ts'}: ${framework.problem}`);
    const { frontend } = framework;
    if (frontend !== null && frontend !== 'vue' && vue === true) {
        throw new Error(
            `larry({ vue: true }) parses \`.vue\` files, and ${frontend === 'react' ? 'a React' : 'an Angular'} app has none: leave \`vue\` out.`,
        );
    }
    return { frontend, vue: vue ?? frontend === 'vue' };
}

/**
 * How larry.config.ts says the frontend is styled, held to the family and the framework.
 * @param config The config's file name and its `styling`, or null for a project without one.
 */
export function resolveStyling(
    preset: PresetName,
    frontend: Frontend | null,
    config: { file: string; styling: unknown } | null,
): Styling | null {
    const found = stylingOf(preset, frontend, config?.styling);
    if ('problem' in found) throw new Error(`${config?.file ?? 'larry.config.ts'}: ${found.problem}`);
    return found.styling;
}

export const isAppFamily = (family: string): family is AppFamily => APP_FAMILIES.some((name) => name === family);

const isFrontend = (value: unknown): value is Frontend => FRONTENDS.some((name) => name === value);

const isStyling = (value: unknown): value is Styling => STYLINGS.some((name) => name === value);
