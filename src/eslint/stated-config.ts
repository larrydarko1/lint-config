/**
 * What larry.config.ts says about the project, for `larry()`: the one place a project names
 * its framework, and the family its preset must match. ESLint builds its config synchronously, and a TypeScript file can only be
 * imported asynchronously, so the file is parsed rather than run, and the values `larry()`
 * reads must be written as literals, as `larry init` writes them.
 */
import fs from 'node:fs';
import path from 'node:path';

import ts from 'typescript';

import { CONFIG_FILES } from '../config.ts';

/** The framework as the file states it: `undefined` when it leaves it out. */
type StatedConfig = { file: string; frontend: unknown };

/**
 * @param rootDir The project root, where larry.config.ts sits.
 * @param preset The preset `larry()` was given, which must be the family whose gates `larry check` runs.
 * @returns What the config states, or null when the project has none.
 * @throws When the config names another family, or a value it reads is not written as a literal, so it cannot be known without running the file.
 */
export function readStatedConfig(rootDir: string, preset: string): StatedConfig | null {
    const file = CONFIG_FILES.find((name) => fs.existsSync(path.join(rootDir, name)));
    if (file === undefined) return null;

    const source = ts.createSourceFile(file, fs.readFileSync(path.join(rootDir, file), 'utf8'), ts.ScriptTarget.Latest);
    const config = configObject(source);
    if (config === null) {
        throw new Error(
            `${file} must default-export defineConfig({ … }) with the object written inside, so ESLint can read its \`family\` and \`frontend\` without running it.`,
        );
    }
    const frontend = statedValue(config, 'frontend', file);
    const family = statedValue(config, 'family', file);
    if (family !== undefined && family !== preset) {
        throw new Error(
            `larry({ preset: '${preset}' }) lints as one family, and ${file} runs the gates of another, ${JSON.stringify(family)}. Name the same family in both.`,
        );
    }
    return { file, frontend };
}

/** The object literal the file default-exports, through `defineConfig(…)`, `satisfies`, `as` and a `const` in the same file. */
function configObject(source: ts.SourceFile): ts.ObjectLiteralExpression | null {
    const exported = source.statements.find(
        (statement): statement is ts.ExportAssignment =>
            ts.isExportAssignment(statement) && statement.isExportEquals !== true,
    );
    let node: ts.Expression | undefined = exported?.expression;
    while (node !== undefined && !ts.isObjectLiteralExpression(node)) {
        if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node)) {
            node = node.expression;
        } else if (ts.isCallExpression(node) && node.arguments.length === 1) {
            node = node.arguments[0];
        } else if (ts.isIdentifier(node)) {
            node = constInitializer(source, node.text);
        } else {
            node = undefined;
        }
    }
    return node ?? null;
}

/** The initializer of a top-level `const name = …`. */
function constInitializer(source: ts.SourceFile, name: string): ts.Expression | undefined {
    for (const statement of source.statements) {
        if (!ts.isVariableStatement(statement) || (statement.declarationList.flags & ts.NodeFlags.Const) === 0) {
            continue;
        }
        const declaration = statement.declarationList.declarations.find(
            (candidate) => ts.isIdentifier(candidate.name) && candidate.name.text === name,
        );
        if (declaration !== undefined) return declaration.initializer;
    }
    return undefined;
}

/** A top-level property's string value, or `undefined` when the object leaves it out. */
function statedValue(config: ts.ObjectLiteralExpression, name: string, file: string): unknown {
    const property = config.properties.find(
        (candidate) =>
            (ts.isPropertyAssignment(candidate) || ts.isShorthandPropertyAssignment(candidate)) &&
            (ts.isIdentifier(candidate.name) || ts.isStringLiteral(candidate.name)) &&
            candidate.name.text === name,
    );
    const literal = property !== undefined && ts.isPropertyAssignment(property) ? property.initializer : undefined;
    if (literal !== undefined && ts.isStringLiteralLike(literal)) return literal.text;
    if (property === undefined && !config.properties.some(ts.isSpreadAssignment)) return undefined;
    throw new Error(
        `${file}: write \`${name}\` as a string in the object itself (\`${name}: '…'\`), so ESLint can read it without running the file.`,
    );
}
