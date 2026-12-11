/**
 * The rules both styling gates hold the same way, whatever the stylesheets are written in:
 * every theme carries every token, every `var(--token)` resolves, and fonts are self-hosted.
 */
import { repoReader } from './files.ts';
import { dependencyNames } from './json.ts';
import { collectFailures, type GateFailure } from './report.ts';
import { cssCustomProps, describePalette, type ThemeSource } from './theme-palettes.ts';

/** Hosts that serve fonts or stylesheets over the network. */
const REMOTE_ASSET =
    /@import\s+url\(\s*['"]?https?:|fonts\.googleapis\.com|fonts\.gstatic\.com|use\.typekit\.net|fonts\.bunny\.net|cdn\.jsdelivr\.net|unpkg\.com/gi;

/** Every palette has the reference's tokens and no others, and the fallback layer has them all. */
export function themeParityProblems({
    themes,
    palettes,
    reference,
    fallback,
    themeFile,
}: {
    themes: ThemeSource;
    palettes: Map<string, Set<string>>;
    reference: Set<string> | undefined;
    fallback: Set<string> | undefined;
    themeFile: string;
}): GateFailure[] {
    const { problems, fail } = collectFailures();
    if (reference === undefined) return problems;
    for (const [name, keys] of palettes) {
        if (name === themes.reference) continue;
        const missing = [...reference].filter((k) => !keys.has(k));
        const extra = [...keys].filter((k) => !reference.has(k));
        if (missing.length > 0) {
            fail(
                themeFile,
                `${describePalette(themes, name)} is missing ${missing.length} token(s): ${missing.join(', ')}`,
                `Each one falls back to the layer underneath, so those elements are off-palette in this theme only — visible solely to whoever selected it.`,
            );
        }
        if (extra.length > 0) {
            fail(
                themeFile,
                `${describePalette(themes, name)} defines ${extra.length} token(s) no other theme has: ${extra.join(', ')}`,
                'Either every palette needs the token, or nothing reads it and it is dead weight somebody will try to edit.',
            );
        }
    }

    if (fallback !== undefined) {
        const missingFallback = [...reference].filter((k) => !fallback.has(k));
        const orphanFallback = [...fallback].filter((k) => !reference.has(k));
        if (missingFallback.length > 0) {
            fail(
                themeFile,
                `the fallback layer has no value for ${missingFallback.join(', ')}`,
                'It is what paints before a theme is applied, and what a theme that fails to load falls back to. A token missing here renders as nothing.',
            );
        }
        if (orphanFallback.length > 0) {
            fail(
                themeFile,
                `the fallback layer defines ${orphanFallback.join(', ')}, which no palette overrides`,
                'The token is permanently stuck at its fallback — a theme switch cannot change it, which is exactly the bug that is hardest to see.',
            );
        }
    }
    return problems;
}

/**
 * Every `var(--token)` in the swept files names a declared property. A property a component
 * declares in its own styles resolves too: custom properties inherit, so whatever sets `--x`
 * on an element reaches every `var(--x)` below it.
 * @param declared The properties the palettes and the gate's options declare, without `--`.
 * @param swept The style files, their comments already stripped.
 */
export function unresolvedVarProblems(declared: Set<string>, swept: { rel: string; source: string }[]): GateFailure[] {
    const { problems, fail } = collectFailures();
    const known = new Set([...declared, ...swept.flatMap(({ source }) => cssCustomProps(source))]);
    const unresolved = new Map<string, string>();
    for (const { rel, source } of known.size > 0 ? swept : []) {
        for (const [, token = ''] of source.matchAll(/var\(\s*--([a-z0-9-]+)/gi)) {
            if (!known.has(token) && !unresolved.has(token)) unresolved.set(token, rel);
        }
    }
    for (const [token, rel] of unresolved) {
        fail(
            rel,
            `uses \`var(--${token})\`, which nothing declares`,
            'Not in the fallback layer, not in any palette, and not listed as component-local in this gate. It resolves to nothing — the property is simply dropped.',
        );
    }
    return problems;
}

/**
 * Self-hosted fonts: no CDN, no `@fontsource`, bundled `@font-face`, LICENSE beside the
 * woff2. Silent on a system font stack.
 * @param input.sweep Every file searched for a remote stylesheet or font, repo-relative.
 */
export function fontProblems({
    root,
    sweep,
    packageJson,
    fontDir,
    fontFaceFile,
}: {
    root: string;
    sweep: string[];
    packageJson: string | undefined;
    fontDir: string | undefined;
    fontFaceFile: string | undefined;
}): GateFailure[] {
    const { problems, fail } = collectFailures();
    const { exists, read } = repoReader(root);
    for (const rel of sweep.filter((r) => exists(r))) {
        for (const [hit] of read(rel).matchAll(REMOTE_ASSET)) {
            fail(
                rel,
                `pulls a remote stylesheet or font (\`${hit.slice(0, 40)}…\`)`,
                'Fonts are self-hosted: zero third-party requests, deterministic builds, offline-safe. Download the woff2 into the assets tree instead.',
            );
        }
    }

    if (packageJson !== undefined && exists(packageJson)) {
        const fontPkgs = dependencyNames(JSON.parse(read(packageJson))).filter((d) => d.startsWith('@fontsource'));
        if (fontPkgs.length > 0) {
            fail(
                packageJson,
                `depends on ${fontPkgs.join(', ')}`,
                'The standard is explicit: do not depend on font packages to ship glyphs. Vendor the woff2 files instead, so the build fingerprints them and the version cannot move under you.',
            );
        }
    }

    const fontFaceSrc = fontFaceFile !== undefined && exists(fontFaceFile) ? read(fontFaceFile) : '';
    if (fontFaceFile !== undefined && fontFaceSrc.includes('@font-face')) {
        for (const [, url = ''] of fontFaceSrc.matchAll(/src:\s*url\(['"]?([^'")]+)['"]?\)/g)) {
            if (/^https?:\/\//.test(url)) {
                fail(
                    fontFaceFile,
                    `@font-face loads a remote URL (${url})`,
                    'A font must resolve to a bundled asset so the build fingerprints it and no request leaves the origin.',
                );
            }
        }
        if (fontDir !== undefined && !exists(`${fontDir}/LICENSE`)) {
            fail(
                fontDir,
                'no LICENSE alongside the vendored fonts',
                'Self-hosting a font means shipping its licence with it — the upstream terms travel with the files.',
            );
        }
    }
    return problems;
}
