/**
 * A family's standards as `larry()` takes them: a function of the project's resolved
 * roles rather than blocks built on the family's defaults, so a role the project moves
 * takes its rules with it. Each is tagged with its family, which `larry()` holds to the
 * preset, and with the roles its rules are on for, which the layout guard holds to the
 * repository. The base family has no roles, so its standards are built from the paths
 * the project names. A family with a frontend also gets the framework it is built with, and
 * one with a backend the database it stores data in and how it is built.
 */
import type { Linter } from 'eslint';

import type { Architecture } from './architecture.ts';
import type { Database } from './database.ts';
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

/** The roles whose rules are on, given the project's database: each must exist, or those rules lint nothing. */
type Roles<TPreset extends PresetName> = RoleOf<TPreset>[] | ((database: Database | null) => RoleOf<TPreset>[]);

/** What larry.config.ts says that the standards build on. */
type StandardsFacts = {
    /** The framework, Vue for a family with none, whose standards never read it. */
    framework: Frontend;
    database: Database | null;
    /** How the backend is built, null for a family with none. */
    architecture: Architecture | null;
};

export type FamilyStandards<TPreset extends PresetName> = ((
    input: StandardsInput[TPreset],
    facts: StandardsFacts,
) => Linter.Config[]) & {
    family: TPreset;
    /** The roles whose rules are on for a project with `database`. */
    roles: (database: Database | null) => RoleOf<TPreset>[];
};

export type AnyFamilyStandards = { [TPreset in PresetName]: FamilyStandards<TPreset> }[PresetName];

/** What a family's standards function is called: `vs-extension` → `vsExtensionStandards`. */
export const standardsName = (family: PresetName): string =>
    `${family.replace(/-([a-z])/g, (_dash, letter: string) => letter.toUpperCase())}Standards`;

export const familyStandards = <TPreset extends PresetName>(
    family: TPreset,
    roles: Roles<TPreset>,
    build: (input: StandardsInput[TPreset], facts: StandardsFacts) => object[],
): FamilyStandards<TPreset> =>
    Object.assign(
        // The blocks' inferred types disagree with ESLint's under exactOptionalPropertyTypes; ESLint validates every block at load.
        (input: StandardsInput[TPreset], facts: StandardsFacts) => build(input, facts) as Linter.Config[],
        { family, roles: typeof roles === 'function' ? roles : (): RoleOf<TPreset>[] => roles },
    );

/** The standards, given the roles of the family they were written for. Plain blocks are spliced in as they are. */
export const buildStandards = (
    standards: Linter.Config[] | AnyFamilyStandards,
    roles: {
        workspaces: Partial<FullstackWorkspaces>;
        layout: LayoutOverrides;
        paths: PresetPaths;
    },
    facts: StandardsFacts,
): Linter.Config[] => {
    const { workspaces, layout, paths } = roles;
    if (typeof standards !== 'function') return standards;
    switch (standards.family) {
        case 'base':
            return standards(paths, facts);
        case 'fullstack':
            return standards(fullstackLayout(workspaces, facts.architecture), facts);
        case 'api':
            return standards(resolveLayout('api', layout), facts);
        case 'electron':
            return standards(resolveLayout('electron', layout), facts);
        case 'library':
            return standards(resolveLayout('library', layout), facts);
        case 'spa':
            return standards(resolveLayout('spa', layout), facts);
        case 'tauri':
            return standards(resolveLayout('tauri', layout), facts);
        case 'vs-extension':
            return standards(resolveLayout('vs-extension', layout), facts);
    }
};
