/**
 * Finds larry.config.ts at the repository root, imports it, and checks what it holds
 * against the registry. The types catch most mistakes in the editor, but a config in
 * plain JavaScript has none, and a typo in a gate's name must not quietly skip it, nor
 * one in an option's name quietly leave the gate on its default.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { CONFIG_FILES } from '../config.ts';
import { architectureOf } from '../eslint/architecture.ts';
import { databaseOf, databasesFor } from '../eslint/database.ts';
import { STYLINGS, frameworkOf, stylingOf } from '../eslint/frontend.ts';
import { FAMILIES, isFamily, type PresetName } from '../eslint/presets.ts';
import { isRecord } from '../gates/lib/json.ts';
import { FAMILY_NODE_MAJOR, NEWEST_LTS, NODE_MAJORS, PREVIOUS_LTS, isNodeMajor } from '../gates/lib/node-major.ts';
import { FAMILY_VERSIONING, VERSIONINGS, isVersioning } from '../gates/lib/versioning.ts';
import { GATES, gatesFor, type GateName, type ProjectFacts } from '../gates/registry.ts';
import { databaseOptionProblems, isRequired, unknownOptionProblems } from './options.ts';
import { renamedOptionProblems } from './renames.ts';

/** A config that loaded, reduced to what the runner needs. */
export type LoadedConfig = {
    /** The config's file name, relative to the root. */
    file: string;
    family: PresetName;
    /** The options for each configured gate. A gate the family runs that is not here takes no required option, and runs on its defaults. */
    options: Map<GateName, Record<string, unknown>>;
    /** Each skipped gate, with its reason. */
    skipped: Map<GateName, string>;
} & ProjectFacts;

/**
 * @param root The repository root, where the config sits.
 * @returns The config, validated.
 * @throws When there is no config, or it does not load or validate. The message lists every problem.
 */
export async function loadConfig(root: string): Promise<LoadedConfig> {
    const file = CONFIG_FILES.find((name) => fs.existsSync(path.join(root, name)));
    if (file === undefined) {
        throw new Error(
            `no ${CONFIG_FILES.join(' or ')} in ${root}. Create one that default-exports defineConfig({ family, gates }) from @larrydarko/lint-config/config.`,
        );
    }
    let mod: unknown;
    try {
        mod = await import(pathToFileURL(path.join(root, file)).href);
    } catch (error) {
        throw new Error(`${file} does not load: ${error instanceof Error ? error.message : String(error)}`, {
            cause: error,
        });
    }
    return { file, ...validateConfig(isRecord(mod) ? mod['default'] : undefined, file) };
}

/** Whether `name` is a gate in the registry. */
export const isGate = (name: string): name is GateName => Object.hasOwn(GATES, name);

/**
 * @param config What the config file default-exports.
 * @param file The file's name, for the messages.
 * @returns The family, its release scheme, Node major, frontend, styling, database and architecture, and each gate's options or reason for skipping it.
 * @throws When anything is wrong, listing every problem rather than the first.
 */
function validateConfig(config: unknown, file: string): Omit<LoadedConfig, 'file'> {
    if (!isRecord(config)) {
        throw new Error(`${file} must default-export the config: \`export default defineConfig({ family, gates })\`.`);
    }
    const { family, gates = {}, versioning, nodeMajor, frontend, styling, database, architecture } = config;
    if (!isFamily(family)) {
        throw new Error(`${file}: family is ${JSON.stringify(family)}, not one of ${FAMILIES.join(', ')}.`);
    }
    if (!isRecord(gates)) throw new Error(`${file}: gates must be an object keyed by gate name.`);

    const problems: string[] = [];
    const scheme = family === 'base' ? versioning : FAMILY_VERSIONING[family];
    if (family !== 'base' && versioning !== undefined) {
        problems.push(
            `versioning is for the base family. A ${family} project's releases are numbered by ${FAMILY_VERSIONING[family]}, which its family fixes: remove the line.`,
        );
    } else if (!isVersioning(scheme)) {
        problems.push(
            `a base project names how its releases are numbered: versioning: ${VERSIONINGS.map((v) => `'${v}'`).join(' or ')}${versioning === undefined ? '' : `, not ${JSON.stringify(versioning)}`}. semver if someone can stay on an old copy, calver if everyone gets the latest.`,
        );
    }
    const major = family === 'base' ? nodeMajor : FAMILY_NODE_MAJOR[family];
    if (family !== 'base' && nodeMajor !== undefined) {
        problems.push(
            `nodeMajor is for the base family. A ${family} project is written for Node ${FAMILY_NODE_MAJOR[family]}, which its family fixes: remove the line.`,
        );
    } else if (family === 'base' && !isNodeMajor(nodeMajor)) {
        problems.push(
            `a base project names the Node major it is written for: nodeMajor: ${NODE_MAJORS.join(' or ')}${nodeMajor === undefined ? '' : `, not ${JSON.stringify(nodeMajor)}`}. ${NEWEST_LTS}, the newest LTS, unless it is a package: then ${PREVIOUS_LTS}, so its consumers get a year to move.`,
        );
    }
    const stated = frameworkOf(family, frontend);
    if ('problem' in stated) problems.push(stated.problem);
    const styled = 'problem' in stated ? { styling: null } : stylingOf(family, stated.frontend, styling);
    if ('problem' in styled) problems.push(styled.problem);
    const stored = databaseOf(family, database);
    if ('problem' in stored) problems.push(stored.problem);
    const built = architectureOf(family, architecture);
    if ('problem' in built) problems.push(built.problem);
    const knownStyling = 'problem' in stated || 'problem' in styled ? null : styled.styling;
    const knownDatabase = 'problem' in stored ? null : stored.database;
    const runs: readonly string[] = gatesFor(family, knownStyling, knownDatabase);
    // A setting larry check could not read might hold any value, so no gate is refused for it.
    const stylings = 'problem' in stated || 'problem' in styled ? STYLINGS : [knownStyling];
    const databases = 'problem' in stored ? [null, ...databasesFor(family)] : [knownDatabase];
    const couldRun = new Set<string>(
        stylings.flatMap((styling) => databases.flatMap((database) => gatesFor(family, styling, database))),
    );
    const options = new Map<GateName, Record<string, unknown>>();
    const skipped = new Map<GateName, string>();

    for (const [name, value] of Object.entries(gates)) {
        if (!isGate(name)) {
            problems.push(`"${name}" is not a gate. ${family} projects run: ${runs.join(', ')}.`);
        } else if (!couldRun.has(name)) {
            problems.push(notRunProblem(name, family, knownStyling, knownDatabase));
        } else if (!isRecord(value)) {
            problems.push(`"${name}" must be the gate's options, or { skip: 'why this project does not run it' }.`);
        } else if (typeof value['skip'] !== 'string') {
            // Only a reason skips the gate: any other `skip` is an option, named wrong or renamed.
            options.set(name, value);
            problems.push(...renamedOptionProblems(name, value), ...unknownOptionProblems(name, value));
            if (!('problem' in stored)) problems.push(...databaseOptionProblems(name, value, stored.database));
        } else if (value['skip'].trim() === '') {
            problems.push(`"${name}" is skipped without a reason. Say why this project does not run it.`);
        } else if (Object.keys(value).length > 1) {
            problems.push(`"${name}" is skipped and given options. Keep one or the other.`);
        } else {
            skipped.set(name, value['skip']);
        }
    }

    const missing = runs.filter(
        (name) => isGate(name) && isRequired(name, knownDatabase) && !Object.hasOwn(gates, name),
    );
    if (missing.length > 0) {
        problems.push(
            `${missing.map((name) => `"${name}"`).join(', ')} ${missing.length === 1 ? 'needs' : 'need'} options only this project can give: name ${missing.length === 1 ? 'it' : 'each'} in gates, with ${missing.length === 1 ? 'its' : 'their'} options or { skip: 'why this project does not run it' }.`,
        );
    }

    if (
        problems.length > 0 ||
        !isVersioning(scheme) ||
        typeof major !== 'number' ||
        'problem' in stated ||
        'problem' in styled ||
        'problem' in stored ||
        'problem' in built
    ) {
        throw new Error(`${file}:\n${problems.map((p) => `  • ${p}`).join('\n')}`);
    }
    return {
        family,
        versioning: scheme,
        nodeMajor: major,
        frontend: stated.frontend,
        styling: styled.styling,
        database: stored.database,
        architecture: built.architecture,
        options,
        skipped,
    };
}

/** Why a gate the family has is not one this project runs: its styling or database, or the family itself. */
function notRunProblem(
    name: GateName,
    family: PresetName,
    styling: ProjectFacts['styling'],
    database: ProjectFacts['database'],
): string {
    const forStyling = GATES[name].styling;
    const runIn = (stylingIn: ProjectFacts['styling'], databaseIn: ProjectFacts['database']): boolean =>
        (gatesFor(family, stylingIn, databaseIn) as readonly string[]).includes(name);
    if (forStyling !== undefined && runIn(forStyling, database)) {
        const current = styling === null ? 'has no frontend' : `is styled with ${styling}`;
        return `"${name}" is for a frontend styled with ${forStyling}, and this one ${current}, so its options would never be read.`;
    }
    if (GATES[name].needsDatabase === true && databasesFor(family).some((stored) => runIn(styling, stored))) {
        return `"${name}" checks the project's database, and this one's database is none, so its options would never be read.`;
    }
    return `"${name}" is not a gate ${family} projects run, so its options would never be read.`;
}
