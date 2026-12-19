/**
 * Writes each choice its family has that larry.config.ts leaves out, which `larry check`
 * stops on. A config from before every choice was required left them to defaults, so the
 * upgrade writes what the project shows, or the old default, and names each line to check.
 */

import { CONFIG_FILES } from '../../config.ts';
import { isFamily } from '../../eslint/presets.ts';
import { CHOICES, findChoices, optionsFor } from '../choices.ts';
import { prettify } from '../format.ts';
import { applyEdits, parseConfig, propertyName } from './config-source.ts';
import type { Tree } from './tree.ts';

/**
 * @param tree The project.
 * @returns A note for each line written where the family had more than one value to pick from.
 */
export async function writeMissingChoices(tree: Tree): Promise<string[]> {
    const file = CONFIG_FILES.find((name) => tree.exists(name));
    const text = file === undefined ? undefined : tree.read(file);
    if (file === undefined || text === undefined) return [];
    const { config, settings } = parseConfig(file, text);
    const family = settings['family'];
    if (family === undefined || !isFamily(family) || config === null) return [];
    const named = config.properties.find((property) => propertyName(property) === 'family');
    if (named === undefined) return [];

    const found = findChoices(tree, family);
    const stated = new Set(config.properties.map(propertyName));
    const missing = CHOICES.flatMap((choice) => {
        const shown = found[choice];
        return shown === undefined || stated.has(choice) ? [] : [{ choice, ...shown }];
    });
    if (missing.length === 0) return [];

    const lines: string[] = [];
    const notes: string[] = [];
    for (const { choice, value, shownBy } of missing) {
        const line = `${choice}: '${value}'`;
        lines.push(`${line},`);
        if (optionsFor(family, choice).length < 2) continue;
        const why =
            shownBy === null ? 'nothing in the project shows it, so it is the old default' : `the project ${shownBy}`;
        notes.push(
            `${file}: wrote \`${line}\` (${why}). Check this line: the ${family} family takes ${optionsFor(family, choice).join(', ')}.`,
        );
    }
    // Right after `family`, where `larry init` writes them.
    const at = text[named.end] === ',' ? named.end + 1 : named.end;
    const comma = text[named.end] === ',' ? '' : ',';
    const edit = { start: at, end: at, text: `${comma}\n${lines.join('\n')}` };
    tree.write(file, await prettify(file, applyEdits(text, [edit])));
    return notes;
}
