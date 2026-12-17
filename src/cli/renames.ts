/**
 * Gate options renamed or moved in a release. Either takes effect in the release that
 * makes it, with no grace version: the options type drops the old name and `larry check`
 * stops on a config that still uses it. `larry upgrade` makes a rename, and deletes a moved
 * option that nothing needs carried over; any other move goes to a file it cannot edit, so
 * the message says where. Entries stay for good, so a project that
 * skips releases still hears about every change it missed.
 */
import type { GateName } from '../gates/registry.ts';

export type RenamedOption = {
    gate: GateName;
    from: string;
    to: string;
    /** The release that renamed it. */
    since: string;
};

/** A gate option that left its place: for another file, or another spot in larry.config.ts. */
export type MovedOption = {
    gate: GateName;
    from: string;
    /** Where it is set now, as the end of a sentence. */
    to: string;
    /** What it said is known elsewhere already, so `larry upgrade` deletes the line. */
    upgradeDeletes?: true;
};

/** Every rename ever made, oldest first. */
export const RENAMED_OPTIONS: readonly RenamedOption[] = [
    // As `skip`, larry.config.ts took it for skipping the gate, so it could not be set there.
    { gate: 'refactoring', from: 'skip', to: 'skipFiles', since: '0.3.0' },
    // A Tailwind app's base stylesheet is `base.css`, which the old name misdescribed.
    { gate: 'html-standards', from: 'baseScss', to: 'baseStylesheet', since: '0.5.0' },
];

/** Every option ever moved out, oldest first. */
export const MOVED_OPTIONS: readonly MovedOption[] = [
    {
        gate: 'electron-security',
        from: 'sanitizers',
        to: 'ESLint, which checks the renderer’s HTML sinks now: pass the same list to electronStandards() as `security.sanitizers` in eslint.config.js',
    },
    {
        gate: 'security-drift',
        from: 'frontendDirs',
        to: 'ESLint, which checks the frontend’s HTML sinks now, on the paths fullstackStandards() already has',
        upgradeDeletes: true,
    },
    {
        gate: 'db-drift',
        from: 'drainOrder',
        to: 'each process in `services`, as `drain`: move its `stages` into the service whose `entry` is its `file`, and give every other service its own',
    },
    {
        gate: 'ws-standards',
        from: 'emitHelpers',
        to: 'the gate itself, which reads every `pushToUser(…)` call a service makes through lib/push.ts and refuses an awaited one, with no option to set',
        upgradeDeletes: true,
    },
    // `frontend: false` said the repository held no client; the family says so now.
    ...(['error-handling/fullstack', 'ws-standards'] as const).map((gate) => ({
        gate,
        from: 'frontend',
        to: 'the family, which says whether the frontend is in the repository: a fullstack project’s is, an api project’s is not',
        upgradeDeletes: true as const,
    })),
];

/**
 * @param gate The gate the options are for.
 * @param options Its options, as larry.config.ts gives them.
 * @param renames The renames to look for.
 * @returns A problem for each option still set under its old name.
 */
export function renamedOptionProblems(
    gate: string,
    options: Record<string, unknown>,
    renames: readonly RenamedOption[] = RENAMED_OPTIONS,
): string[] {
    return renames
        .filter((rename) => rename.gate === gate && Object.hasOwn(options, rename.from))
        .map(({ from, to, since }) =>
            Object.hasOwn(options, to)
                ? `"${gate}" sets both \`${from}\` and \`${to}\`. \`${from}\` is its name from before ${since}: remove it.`
                : `"${gate}".${from} is called \`${to}\` since ${since}. \`npx larry upgrade\` renames it.`,
        );
}
