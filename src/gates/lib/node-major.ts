/**
 * The Node major a project is written for. CI installs it, a Docker image starts from it,
 * engines.node declares it and @types/node describes it, so one number decides all four.
 * What the family ships fixes it, except for base, which names its own. The package-json
 * gate holds engines.node and @types/node to it here; pipeline and docker hold CI and the
 * images to engines.node.
 */
import path from 'node:path';

import type { PresetName } from '../../eslint/presets.ts';
import { recordAt, stringAt } from './json.ts';
import type { GateFailure } from './report.ts';

/** What a base project may name: the newest LTS, or the one before it for a package its consumers need a year to follow. */
export type NodeMajor = typeof NEWEST_LTS | typeof PREVIOUS_LTS;

/** The newest Node LTS and the one before it. Raise both each October, when Node promotes the next. */
export const NEWEST_LTS = 26;
export const PREVIOUS_LTS = 24;

export const NODE_MAJORS = [NEWEST_LTS, PREVIOUS_LTS] as const satisfies readonly NodeMajor[];

/**
 * Each family's major. An app or a service runs on the newest LTS. A library supports the LTS
 * before it, so its consumers get a year to move to each new one. An Electron app runs on the
 * Node Electron bundles (24, as of Electron 45), and an extension on the one VS Code bundles
 * (24.18, as of VS Code 1.134). Raise each with the release that moves it.
 */
export const FAMILY_NODE_MAJOR: Record<Exclude<PresetName, 'base'>, number> = {
    'api': NEWEST_LTS,
    'electron': 24,
    'fullstack': NEWEST_LTS,
    'library': PREVIOUS_LTS,
    'spa': NEWEST_LTS,
    'tauri': NEWEST_LTS,
    'vs-extension': 24,
};

/** engines.node as a floor: `>=26`, or `>=26.1.0` when the code needs a later minor. */
const NODE_FLOOR = /^>=\s*(\d+)(?:\.\d+){0,2}$/;

export const isNodeMajor = (value: unknown): value is NodeMajor => NODE_MAJORS.some((major) => major === value);

/** Whether engines.node is written as the floor of `major`. */
export const isFloorOf = (range: string, major: number): boolean =>
    Number(NODE_FLOOR.exec(range.trim())?.[1]) === major;

/** The major a range starts from: 26 for `^26.6.5`, `>=26` and `26.x`. Undefined when it starts from no version, as `*`, `latest`, `<27` and `workspace:^26.0.0` do. */
export function firstMajor(range: string): number | undefined {
    const digits = /^\s*(?:[~^=]|>=?)?\s*v?(\d+)/.exec(range)?.[1];
    return digits === undefined ? undefined : Number(digits);
}

/**
 * @param manifests Each manifest to read, root first, by its path from the project's root.
 * @param nodeMajor The Node major the code is written for.
 * @returns A failure when the root's engines.node is not the major's floor, and for each @types/node on another major.
 */
export function inspectNodeMajor(
    manifests: { file: string; pkg: unknown; isRoot: boolean }[],
    nodeMajor: number,
): GateFailure[] {
    const problems: GateFailure[] = [];
    for (const { file, pkg, isRoot } of manifests) {
        // A workspace may not declare engines at all; an absent one is left to the required fields and `pipeline`.
        const floor = isRoot ? stringAt(recordAt(pkg, 'engines'), 'node') : undefined;
        if (floor !== undefined && !isFloorOf(floor, nodeMajor)) {
            problems.push({
                file,
                what: `\`engines.node\` is "${floor}", not ">=${nodeMajor}"`,
                why: `This project is written for Node ${nodeMajor}: its family's major, or the \`nodeMajor\` a base larry.config.ts names. CI installs the engines.node floor and a Docker image starts from it, so the floor is that major, and ">=" lets a newer Node install it too.`,
            });
        }
        for (const field of ['dependencies', 'devDependencies'] as const) {
            const types = stringAt(recordAt(pkg, field), '@types/node');
            const major = types === undefined ? undefined : firstMajor(types);
            if (types === undefined || major === undefined || major === nodeMajor) continue;
            const dir = path.posix.dirname(file);
            problems.push({
                file,
                what: `${field}.@types/node is "${types}", the types of Node ${major}, not ${nodeMajor}`,
                why: `Newer types offer APIs the runtime lacks, which compile and then fail when they run; older ones hide what it has. Run \`npm install${field === 'devDependencies' ? ' --save-dev' : ''} @types/node@${nodeMajor}${dir === '.' ? '' : ` -w ${dir}`}\`.`,
            });
        }
    }
    return problems;
}
