/**
 * The testing gate's coverage config (rule 4): the thresholds only rise, every exclude has a
 * reason, and the reporters write the summary the 0%-file check reads (rule 5). A Vite app
 * sets them in its Vitest config; an Angular app in angular.json, for its unit-test builder.
 */
import path from 'node:path';

import { listAt, recordAt } from './json.ts';
import { propertyValue } from './source.ts';
import { stripComments } from './strip-comments.ts';

export type CoverageThresholds = {
    statements: number;
    branches: number;
    functions: number;
    lines: number;
};

type CoverageRatchet = {
    /** The config holding the coverage settings. */
    config: string;
    /** The floors as they stand. */
    thresholds: CoverageThresholds;
    /** Every path the config may exclude, mapped to why it is not a coverage gap. */
    excludes: Record<string, string>;
};

type FileAccess = {
    read: (rel: string) => string;
    fail: (file: string, what: string, why: string) => void;
};

/** What rule 4 reads, from either config, with the name each setting has there. */
type CoverageSettings = {
    /** Each metric's floor as written, or null when the block is missing. */
    thresholds: Record<string, number> | null;
    excludes: string[] | null;
    /** The reporter names, or null when the list is missing. */
    reporters: string[] | null;
    names: { thresholds: string; exclude: string; reporter: string; example: string };
};

/**
 * Rule 4: the thresholds only rise, every exclude has a reason, and a reporter writes
 * `json-summary`. Read from a Vitest config's text, or from angular.json's `test` target.
 */
export function inspectCoverageConfig(ratchet: CoverageRatchet, io: FileAccess): void {
    const { config, thresholds, excludes } = ratchet;
    const { read, fail } = io;
    const settings =
        path.basename(config) === 'angular.json' ? angularCoverage(read(config)) : viteCoverage(read(config));
    const { names } = settings;

    if (settings.thresholds === null) {
        fail(
            config,
            `no \`${names.thresholds}\` block found in the coverage config`,
            'Either it was removed — in which case coverage no longer fails anything — or it was reshaped and this gate can no longer read it. Both need a human.',
        );
    } else {
        for (const [metric, floor] of Object.entries(thresholds)) {
            const found = settings.thresholds[metric];
            if (found === undefined) {
                fail(
                    config,
                    `no \`${metric}\` threshold`,
                    'All four metrics carry a floor; branches is the honest one.',
                );
            } else if (found < floor) {
                fail(
                    config,
                    `\`${metric}\` threshold lowered to ${found} (floor is ${floor})`,
                    'Coverage ratchets one way. Lowering the number does not fix the gap, it deletes the record of it — write the test, then raise `thresholds` in this gate to match.',
                );
            }
        }
    }

    const allowed = Object.keys(excludes);
    if (settings.excludes === null) {
        fail(
            config,
            `no coverage \`${names.exclude}\` list found`,
            'This gate can no longer tell whether the list has grown.',
        );
    } else {
        const found = settings.excludes;
        for (const entry of found.filter((listed) => !allowed.includes(listed))) {
            fail(
                config,
                `new coverage exclude \`${entry}\``,
                'A file at 0% is the signal to write the missing test, not to add another exclude. If this one genuinely has no testable runtime, add it to `excludes` in this gate with the reason — one sentence, written once, instead of a list nobody reviews.',
            );
        }
        for (const entry of allowed.filter((wanted) => !found.includes(wanted))) {
            fail(
                config,
                `\`${entry}\` is no longer excluded from coverage`,
                'Good news, probably — remove it from `excludes` in this gate so the two lists stay in step.',
            );
        }
    }

    if (settings.reporters?.includes('json-summary') !== true) {
        fail(
            config,
            settings.reporters === null
                ? `no coverage \`${names.reporter}\` list`
                : `the coverage \`${names.reporter}\` list has no \`'json-summary'\``,
            `The 0%-file check reads the summary the \`json-summary\` reporter writes, and Vitest's default reporters leave it out, so without it the check is skipped on every run. Add it: \`${names.example}\`.`,
        );
    }
}

/**
 * Where the `json-summary` reporter writes: `coverage/`, or `coverage/<project>/` under Angular's
 * builder, which names the folder after the angular.json project the `test` target belongs to.
 */
export function defaultCoverageSummary(config: string, read: (rel: string) => string): string {
    if (path.basename(config) !== 'angular.json') return 'coverage/coverage-summary.json';
    const projects = recordAt(JSON.parse(read(config)), 'projects');
    const project = Object.keys(projects).find((name) => 'test' in recordAt(recordAt(projects, name), 'architect'));
    return path.posix.join(path.posix.dirname(config), 'coverage', project ?? '', 'coverage-summary.json');
}

/** A Vitest config's coverage block, read from its text with comments blanked: a commented-out setting sets nothing. */
function viteCoverage(source: string): CoverageSettings {
    const configSrc = stripComments(source);
    const thresholdBlock = /thresholds:\s*\{([^}]*)\}/.exec(configSrc);
    const excludeBlock = /exclude:\s*\[([\s\S]*?)\]/.exec(configSrc);
    const reporter = propertyValue(configSrc, 'reporter');
    return {
        thresholds:
            thresholdBlock === null
                ? null
                : Object.fromEntries(
                      [...(thresholdBlock[1] ?? '').matchAll(/(\w+):\s*(\d+)/g)].map(([, metric = '', floor]) => [
                          metric,
                          Number(floor),
                      ]),
                  ),
        excludes:
            excludeBlock === null ? null : [...(excludeBlock[1] ?? '').matchAll(/'([^']+)'/g)].map((m) => m[1] ?? ''),
        // A name as a string, or as the first entry of a `[name, options]` pair.
        reporters: reporter === null ? null : [...reporter.matchAll(/['"`]([\w-]+)['"`]/g)].map((m) => m[1] ?? ''),
        names: {
            thresholds: 'thresholds',
            exclude: 'exclude',
            reporter: 'reporter',
            example: "reporter: ['text-summary', 'html', 'json-summary']",
        },
    };
}

/** The `test` target of angular.json, whose `@angular/build:unit-test` builder runs Vitest. */
function angularCoverage(source: string): CoverageSettings {
    const targets = Object.values(recordAt(JSON.parse(source), 'projects')).map((project) =>
        recordAt(recordAt(project, 'architect'), 'test'),
    );
    const options = recordAt(targets.find((target) => Object.keys(target).length > 0) ?? {}, 'options');
    const strings = (key: string): string[] | null =>
        key in options ? listAt(options, key).filter((entry) => typeof entry === 'string') : null;
    const floors = recordAt(options, 'coverageThresholds');
    return {
        thresholds:
            'coverageThresholds' in options
                ? Object.fromEntries(
                      Object.entries(floors).filter((entry): entry is [string, number] => typeof entry[1] === 'number'),
                  )
                : null,
        excludes: strings('coverageExclude'),
        // A name as a string, or as the first entry of a `[name, options]` pair.
        reporters:
            'coverageReporters' in options
                ? listAt(options, 'coverageReporters')
                      .map((entry: unknown) => (Array.isArray(entry) ? (entry[0] as unknown) : entry))
                      .filter((name) => typeof name === 'string')
                : null,
        names: {
            thresholds: 'coverageThresholds',
            exclude: 'coverageExclude',
            reporter: 'coverageReporters',
            example: '"coverageReporters": ["text-summary", "html", "json-summary"]',
        },
    };
}
