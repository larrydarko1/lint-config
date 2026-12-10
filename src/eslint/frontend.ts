/**
 * The framework a project's frontend is built with, named once, as `frontend` in
 * larry.config.ts: `larry()` reads it from there and `larry check` gives it to the gates.
 * The families that ship a frontend default to Vue. A base project names one only if it
 * has one, and the other families have none to name.
 */
import type { PresetName } from './presets.ts';

export type Frontend = (typeof FRONTENDS)[number];

/** A family that ships a frontend, so one that chooses its framework. */
export type AppFamily = (typeof APP_FAMILIES)[number];

const FRONTENDS = ['vue', 'react', 'angular'] as const;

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

export const isAppFamily = (family: string): family is AppFamily => APP_FAMILIES.some((name) => name === family);

const isFrontend = (value: unknown): value is Frontend => FRONTENDS.some((name) => name === value);
