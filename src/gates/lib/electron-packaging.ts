/**
 * An Electron app's packaging, read from its root package.json: `main` names the file
 * electron-vite emits, `build.files` ships the build output, and `os` agrees with the
 * installers electron-builder makes. Each rule reads only a shape the project has.
 */
import fs from 'node:fs';
import path from 'node:path';

import { isRecord } from './json.ts';
import { collectFailures, type GateFailure } from './report.ts';

/** The root manifest's fields these rules read. */
type ElectronFields = { main?: unknown; os?: unknown; build?: { files?: unknown; [key: string]: unknown } };

/** An `os` entry and the electron-builder target block that would produce it. */
const OS_TO_TARGET: Record<string, string> = { darwin: 'mac', linux: 'linux', win32: 'win' };

/**
 * @param root The project's root.
 * @param rootPkg The root manifest.
 * @param electronViteConfig The electron-vite config, from `root`. Where there is none, `main` is not checked.
 * @returns A failure for each rule the manifest breaks.
 */
export function inspectElectronPackaging(
    root: string,
    rootPkg: ElectronFields,
    electronViteConfig: string,
): GateFailure[] {
    const { problems, fail } = collectFailures();

    // ── 4. The Electron entry point ─────────────────────────────────────────
    // `main` must name the file electron-vite emits; dev never shows the mismatch.
    const viteConfigPath = path.join(root, electronViteConfig);
    if (fs.existsSync(viteConfigPath)) {
        const viteConfig = fs.readFileSync(viteConfigPath, 'utf8');
        const mainInput = /main:\s*\{[\s\S]*?input:\s*\{\s*index:\s*resolve\(__dirname,\s*'([^']+)'/.exec(viteConfig);

        if (typeof rootPkg.main !== 'string') {
            fail(
                'package.json',
                '`main` is not a string',
                'Electron resolves the main process from it; without it the app has no entry point.',
            );
        } else {
            if (!rootPkg.main.startsWith('out/')) {
                fail(
                    'package.json',
                    `\`main\` is "${rootPkg.main}", which is not under \`out/\``,
                    'electron-vite builds into out/. Pointing main at src/ ships TypeScript to a runtime that cannot read it.',
                );
            }
            const expected =
                mainInput === null ? null : `out/${(mainInput[1] ?? '').replace(/^src\//, '').replace(/\.ts$/, '.js')}`;
            if (expected !== null && rootPkg.main !== expected) {
                fail(
                    'package.json',
                    `\`main\` is "${rootPkg.main}" but electron-vite emits "${expected}"`,
                    'A packaging-only failure: dev works because electron-vite launches the process itself, so this surfaces first as an installer that opens to nothing.',
                );
            }
        }
    }

    // ── 5. `build.files` ships the build output ─────────────────────────────
    // An allowlist that forgets `out` still packages, with no app inside.
    if (rootPkg.build !== undefined) {
        const buildFiles = rootPkg.build.files;
        if (!Array.isArray(buildFiles)) {
            fail(
                'package.json',
                '`build.files` is not an array',
                'Without an explicit allowlist electron-builder packages the whole tree, including node_modules and src.',
            );
        } else {
            const shipsOut = buildFiles.some((entry) =>
                typeof entry === 'string' ? /(^|\/)out/.test(entry) : isRecord(entry) && entry['from'] === 'out',
            );
            if (!shipsOut) {
                fail(
                    'package.json',
                    '`build.files` does not include the `out` directory',
                    'electron-builder would produce a bundle with no application in it, and it would package successfully.',
                );
            }
            if (!buildFiles.includes('package.json')) {
                fail(
                    'package.json',
                    '`build.files` does not include `package.json`',
                    'Electron reads `main` from the packaged manifest at launch; omit it and the app has no entry point.',
                );
            }
        }
    }

    // ── 6. `os` agrees with the build targets ───────────────────────────────
    // Only with a `build` block: `os` alone is just an install constraint.
    const declaredOs =
        rootPkg.build === undefined || !Array.isArray(rootPkg.os)
            ? []
            : rootPkg.os.filter((e): e is string => typeof e === 'string');

    for (const osName of declaredOs) {
        const target = OS_TO_TARGET[osName];
        if (target !== undefined && rootPkg.build?.[target] === undefined) {
            fail(
                'package.json',
                `\`os\` lists "${osName}" but \`build.${target}\` has no target`,
                'Advertising a platform CI cannot produce an installer for. The README support claim and the release assets come apart.',
            );
        }
    }
    for (const [osName, target] of Object.entries(OS_TO_TARGET)) {
        if (rootPkg.build?.[target] !== undefined && !declaredOs.includes(osName)) {
            fail(
                'package.json',
                `\`build.${target}\` builds an installer but \`os\` does not list "${osName}"`,
                'npm refuses to install on a platform absent from `os`, so the build target is for a platform contributors cannot set up.',
            );
        }
    }

    return problems;
}
