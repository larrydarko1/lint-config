/**
 * What each icon component draws, so the duplication gate can find two that draw one picture.
 */
import fs from 'node:fs';
import path from 'node:path';

import { walkFiles } from './files.ts';

/** Where the standard keeps icons: one component per icon, in `components/icons/`, or Angular's `shared/icons/`. */
const ICON_FILE = /(^|\/)(components\/icons\/[^/]+\.(vue|tsx)|shared\/icons\/[^/.]+\.ts)$/;

/** Every icon component under the scan roots, grouped by what it draws. */
export function iconDrawings(root: string, scan: string[]): Map<string, string[]> {
    const groups = new Map<string, string[]>();
    for (const rel of walkFiles(root, scan, { match: ICON_FILE })) {
        const drawing = iconDrawing(fs.readFileSync(path.join(root, rel), 'utf8'));
        if (drawing === null) continue;
        groups.set(drawing, [...(groups.get(drawing) ?? []), rel]);
    }
    return groups;
}

/**
 * What an icon draws, as a string two copies of one drawing share. The viewBox and the
 * root's `fill`/`stroke` are part of the picture — the same star filled and outlined
 * is two icons. The stroke's width and its caps and joins are not: those are what a
 * caller overrides (`<IconImage stroke-width="1.5" />`), so two files differing only
 * there are one icon at two weights. Attribute order, whitespace and `<x></x>` vs
 * `<x />` are spelling, and so is JSX's `x={2}` for `x="2"`. Null when the file holds no `<svg>`.
 */
function iconDrawing(source: string): string | null {
    const markup = (angularIconMarkup(source) ?? source)
        .replace(/\{\s*\/\*[\s\S]*?\*\/\s*\}/g, '')
        .replace(/=\{\s*(?:"([^"]*)"|'([^']*)'|`([^`$]*)`|(-?[\d.]+))\s*\}/g, '="$1$2$3$4"');
    const svg = /<svg\b([^>]*)>([\s\S]*)<\/svg>/.exec(markup);
    if (svg === null) return null;

    const attrs = (raw: string): string[] =>
        [...raw.matchAll(/([:@\w.-]+)(?:\s*=\s*"([^"]*)")?/g)].map(([, name = '', value]) =>
            value === undefined ? name : `${name}="${value}"`,
        );
    const root = attrs(svg[1] ?? '')
        .filter((a) => /^(viewBox|fill|stroke)=/.test(a))
        .sort();
    const body = (svg[2] ?? '')
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/<([\w:-]+)([^>]*?)>\s*<\/\1>/g, '<$1$2/>')
        .replace(
            /<([\w:-]+)([^>]*?)\s*(\/?)>/g,
            (_, tag: string, raw: string, close: string) => `${[`<${tag}`, ...attrs(raw).sort()].join(' ')}${close}>`,
        )
        .replace(/\s+/g, ' ')
        .replace(/>\s+</g, '><')
        .trim();
    return `${root.join(' ')}|${body}`;
}

/**
 * An Angular icon as the `<svg>` it renders: the host element, whose attributes are its `host`
 * entries, around its template, with the `svg:` namespace prefix dropped. Null for any other file.
 */
function angularIconMarkup(source: string): string | null {
    if (!/selector:\s*['"`]svg\[/.test(source)) return null;
    const template = /template:\s*(?:'([^']*)'|"([^"]*)"|`([^`]*)`)/.exec(source);
    if (template === null) return null;
    const host = /host:\s*\{([^}]*)\}/.exec(source)?.[1] ?? '';
    const attrs = [...host.matchAll(/['"]?([\w-]+)['"]?\s*:\s*['"]([^'"]*)['"]/g)].map(
        ([, name, value]) => `${name}="${value}"`,
    );
    const body = (template[1] ?? template[2] ?? template[3] ?? '').replace(/<(\/?)svg:/g, '<$1');
    return `<svg ${attrs.join(' ')}>${body}</svg>`;
}
