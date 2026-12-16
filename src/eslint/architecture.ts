/**
 * How a backend is built, named once in larry.config.ts as `architecture`: `larry()` reads it
 * from there and `larry check` gives it to the gates. A backend is layered unless it says
 * otherwise; a family with no backend leaves the line out.
 *
 * - `layered`: routes call services, services call `lib/`, nothing imports upwards.
 * - `hexagonal`: a core package that knows no technology, with ports it owns, and adapters
 *   around it. The core is a workspace of its own, so only the full-stack family has room
 *   for one.
 */
import { BACKEND_FAMILIES } from './database.ts';
import type { PresetName } from './presets.ts';

/** An architecture lint-config has rules for. */
export type Architecture = keyof typeof ARCHITECTURES;

/** A family some architecture is for, so one whose larry.config.ts may name it. */
export type ArchitectureFamily = (typeof ARCHITECTURES)[Architecture]['families'][number];

export const ARCHITECTURES = {
    layered: { families: BACKEND_FAMILIES },
    hexagonal: { families: ['fullstack'] },
} as const satisfies Record<string, { families: readonly PresetName[] }>;

/** What a backend is built as when larry.config.ts names nothing. */
const DEFAULT: Architecture = 'layered';

/** Widened, so any family can be looked up in it. */
const BACKENDS: readonly PresetName[] = BACKEND_FAMILIES;

/**
 * @param family The project's family.
 * @param stated `architecture` as larry.config.ts states it, `undefined` when left out.
 * @returns The architecture, null for a family with no backend, or what is wrong with the value.
 */
export function architectureOf(
    family: PresetName,
    stated: unknown,
): { architecture: Architecture | null } | { problem: string } {
    if (!BACKENDS.includes(family)) {
        return stated === undefined
            ? { architecture: null }
            : {
                  problem: `architecture is for a family with a backend: ${BACKEND_FAMILIES.join(', ')}. A ${family} project has none: remove the line.`,
              };
    }
    if (stated === undefined) return { architecture: DEFAULT };
    const names = architecturesFor(family).map((name) => `'${name}'`);
    if (!isArchitecture(stated) || !architecturesFor(family).includes(stated)) {
        const only =
            isArchitecture(stated) && family === 'api'
                ? ' A hexagonal core is a package of its own, and an api project is one package: build it as a fullstack project.'
                : '';
        return {
            problem: `in ${family} projects, architecture is ${names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} or ${names.at(-1)}`}, not ${JSON.stringify(stated)}.${only}`,
        };
    }
    return { architecture: stated };
}

/**
 * The architecture larry.config.ts names, held to the family.
 * @param config The config's file name and its `architecture`, or null for a project without one.
 */
export function resolveArchitecture(
    preset: PresetName,
    config: { file: string; architecture: unknown } | null,
): Architecture | null {
    const found = architectureOf(preset, config?.architecture);
    if ('problem' in found) throw new Error(`${config?.file ?? 'larry.config.ts'}: ${found.problem}`);
    return found.architecture;
}

/** The architectures a project of `family` may name. */
const architecturesFor = (family: PresetName): Architecture[] =>
    Object.keys(ARCHITECTURES)
        .filter(isArchitecture)
        .filter((name) => {
            const families: readonly PresetName[] = ARCHITECTURES[name].families;
            return families.includes(family);
        });

const isArchitecture = (value: unknown): value is Architecture =>
    Object.keys(ARCHITECTURES).some((name) => name === value);
