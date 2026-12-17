/**
 * Deletes each option larry.config.ts still sets that a release moved somewhere that already
 * knows what it said, which `larry check` stops on. Its comments go with it.
 */
import ts from 'typescript';

import { CONFIG_FILES } from '../../config.ts';
import { prettify } from '../format.ts';
import { MOVED_OPTIONS, type MovedOption } from '../renames.ts';
import { applyEdits, parseConfig, propertyName, valueOf, type Edit } from './config-source.ts';
import type { Tree } from './tree.ts';

/**
 * @param tree The project.
 * @param moves The moved options to look for; only those `upgradeDeletes` are deleted.
 * @returns Nothing is left for a person to do, so no notes.
 */
export async function deleteMovedOptions(tree: Tree, moves: readonly MovedOption[] = MOVED_OPTIONS): Promise<string[]> {
    const file = CONFIG_FILES.find((name) => tree.exists(name));
    const text = file === undefined ? undefined : tree.read(file);
    if (file === undefined || text === undefined) return [];
    const { gates } = parseConfig(file, text);
    if (gates === null) return [];

    const edits: Edit[] = [];
    for (const { gate, from } of moves.filter((move) => move.upgradeDeletes === true)) {
        const options = valueOf(gates, gate);
        if (options === undefined || !ts.isObjectLiteralExpression(options)) continue;
        const property = options.properties.find((candidate) => propertyName(candidate) === from);
        if (property !== undefined) edits.push(deletion(text, options, property));
    }
    if (edits.length > 0) tree.write(file, await prettify(file, applyEdits(text, edits)));
    return [];
}

/**
 * The property with the comments above it, its comma, and a comment after that on its line.
 * A comment ending the line before belongs to the property there, so it stays.
 */
function deletion(text: string, options: ts.ObjectLiteralExpression, property: ts.ObjectLiteralElementLike): Edit {
    const before = ts.getTrailingCommentRanges(text, property.getFullStart()) ?? [];
    const start = before.at(-1)?.end ?? property.getFullStart();
    const comma = options.properties.hasTrailingComma || property !== options.properties.at(-1);
    let end = property.end;
    if (comma && text[end] === ',') end += 1;
    const trailing = ts.getTrailingCommentRanges(text, end) ?? [];
    end = trailing.at(-1)?.end ?? end;
    return { start, end, text: '' };
}
