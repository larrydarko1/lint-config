/**
 * A family's standards as `larry()` takes them: a function of the project's resolved
 * roles rather than blocks built on the family's defaults, so a role the project moves
 * takes its rules with it. Each is tagged with its family, which `larry()` holds to the
 * preset, and with the roles its rules are on for, which the layout guard holds to the
 * repository. The base family has no roles, so its standards are built from the paths
 * the project names. A family with a frontend also gets the framework it is built with.
 */
import type { Linter } from 'eslint';

import type { Frontend } from './frontend.ts';
import {
    fullstackLayout,
    resolveLayout,
    type FamilyLayouts,
    type FullstackLayout,
    type FullstackWorkspaces,
    type LayoutOverrides,
    type PresetName,
    type PresetPaths,
    type SinglePackagePreset,
} from './presets.ts';

/** What each family's standards are built from: the full-stack role globs, a family's resolved layout, or the base family's paths. */
type StandardsInput = FamilyLayouts & { base: PresetPaths; fullstack: FullstackLayout };

/** A single-package family's role names. The full-stack family's workspaces have a guard of their own. */
type RoleOf<TPreset extends PresetName> = TPreset extends SinglePackagePreset
    ? keyof FamilyLayouts[TPreset] & string
    : never;

export type FamilyStandards<TPreset extends PresetName> = ((
    input: StandardsInput[TPreset],
    framework: Frontend,
) => Linter.Config[]) & {
    family: TPreset;
    /** The roles whose rules are on: each must exist, or those rules lint nothing. */
    roles: RoleOf<TPreset>[];
};

export type AnyFamilyStandards = { [TPreset in PresetName]: FamilyStandards<TPreset> }[PresetName];

/** What a family's standards function is called: `vs-extension` → `vsExtensionStandards`. */
export const standardsName = (family: PresetName): string =>
    `${family.replace(/-([a-z])/g, (_dash, letter: string) => letter.toUpperCase())}Standards`;

export const familyStandards = <TPreset extends PresetName>(
    family: TPreset,
    roles: RoleOf<TPreset>[],
    build: (input: StandardsInput[TPreset], framework: Frontend) => object[],
): FamilyStandards<TPreset> =>
    Object.assign(
        // The blocks' inferred types disagree with ESLint's under exactOptionalPropertyTypes; ESLint validates every block at load.
        (input: StandardsInput[TPreset], framework: Frontend) => build(input, framework) as Linter.Config[],
        { family, roles },
    );

/** The standards, given the roles of the family they were written for. Plain blocks are spliced in as they are. */
export const buildStandards = (
    standards: Linter.Config[] | AnyFamilyStandards,
    roles: {
        workspaces: Partial<FullstackWorkspaces>;
        layout: LayoutOverrides;
        paths: PresetPaths;
        frontend: Frontend;
    },
): Linter.Config[] => {
    const { workspaces, layout, paths, frontend } = roles;
    if (typeof standards !== 'function') return standards;
    switch (standards.family) {
        case 'base':
            return standards(paths, frontend);
        case 'fullstack':
            return standards(fullstackLayout(workspaces), frontend);
        case 'api':
            return standards(resolveLayout('api', layout), frontend);
        case 'electron':
            return standards(resolveLayout('electron', layout), frontend);
        case 'library':
            return standards(resolveLayout('library', layout), frontend);
        case 'spa':
            return standards(resolveLayout('spa', layout), frontend);
        case 'tauri':
            return standards(resolveLayout('tauri', layout), frontend);
        case 'vs-extension':
            return standards(resolveLayout('vs-extension', layout), frontend);
    }
};
