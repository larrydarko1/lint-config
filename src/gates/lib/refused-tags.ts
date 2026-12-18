/**
 * Exports carrying a knip tag the dead-code gate refuses. knip leaves an export tagged `@beta`
 * out of every run, as it does `@public`, and one tagged `@internal` out of the production run,
 * where it would be reported as used only by tests. Either is a comment any export can carry, so
 * the gate accepts one tag, `@public`, and names the files written for the tests by their folder.
 *
 * Read from the syntax tree: a tag counts on an exported statement and on the members knip tracks
 * (an enum's, a class's, an exported namespace's). The same word in a string, or a TSDoc tag on a
 * type's property, which knip never reads, is not one.
 */
import fs from 'node:fs';
import path from 'node:path';

import ts from 'typescript';

import { findProjects, parseProject, vueScript } from './programs.ts';
import { firstDifference } from './sequence.ts';

/** One tagged export or member. `name` leads with the tag: `@internal createClock`. */
type RefusedTag = { file: string; name: string; line: number };

/** The tags knip honours that the gate refuses. `@alias` names a duplicate export and stays allowed. */
export const REFUSED_TAGS = ['internal', 'beta'];

/**
 * @param root Repository root.
 * @param [projects] tsconfigs, relative to `root`. Defaults to `findProjects(root)`.
 * @returns Every refused tag on an export or a member knip tracks, in path order.
 */
export function findRefusedTags(root: string, projects: string[] = findProjects(root)): RefusedTag[] {
    const files = new Set(projects.flatMap((project) => parseProject(root, project).fileNames));
    const hits: RefusedTag[] = [];

    for (const file of files) {
        const rel = path.relative(root, file).split(path.sep).join('/');
        if (rel.startsWith('..') || rel.includes('node_modules/')) continue;
        const isVue = file.endsWith('.vue');
        const text = isVue ? vueScript(file) : fs.readFileSync(file, 'utf8');
        const source = ts.createSourceFile(
            file,
            text,
            ts.ScriptTarget.Latest,
            true,
            isVue ? ts.ScriptKind.TS : undefined,
        );

        const report = (node: ts.Node, name: string): void => {
            for (const tag of ts.getJSDocTags(node)) {
                if (!REFUSED_TAGS.includes(tag.tagName.text)) continue;
                const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
                hits.push({ file: rel, name: `@${tag.tagName.text} ${name}`, line });
            }
        };

        const visit = (statements: readonly ts.Statement[], prefix: string): void => {
            for (const statement of statements.filter(isExported)) {
                const name = prefix + nameOf(statement, source);
                report(statement, name);
                if (ts.isEnumDeclaration(statement) || ts.isClassDeclaration(statement)) {
                    for (const member of statement.members) {
                        report(member, `${name}.${member.name?.getText(source) ?? ''}`);
                    }
                }
                if (
                    ts.isModuleDeclaration(statement) &&
                    statement.body !== undefined &&
                    ts.isModuleBlock(statement.body)
                ) {
                    visit(statement.body.statements, `${name}.`);
                }
            }
        };
        visit(source.statements, '');
    }

    return hits.sort((a, b) => firstDifference(a.file.localeCompare(b.file), a.line - b.line));
}

const isExported = (statement: ts.Statement): boolean =>
    ts.isExportDeclaration(statement) ||
    ts.isExportAssignment(statement) ||
    (ts.canHaveModifiers(statement) &&
        (ts.getModifiers(statement)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) ?? false));

/** What the statement exports, as a reader would look for it. */
function nameOf(statement: ts.Statement, source: ts.SourceFile): string {
    if (ts.isVariableStatement(statement)) {
        return statement.declarationList.declarations.map((d) => d.name.getText(source)).join(', ');
    }
    if (ts.isExportDeclaration(statement)) {
        const clause = statement.exportClause;
        return clause !== undefined && ts.isNamedExports(clause)
            ? clause.elements.map((element) => element.name.text).join(', ')
            : '*';
    }
    if (
        ts.isFunctionDeclaration(statement) ||
        ts.isClassDeclaration(statement) ||
        ts.isInterfaceDeclaration(statement) ||
        ts.isTypeAliasDeclaration(statement) ||
        ts.isEnumDeclaration(statement) ||
        ts.isModuleDeclaration(statement)
    ) {
        return statement.name?.getText(source) ?? 'default';
    }
    return 'default';
}
