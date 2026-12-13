/** kysely-codegen's output, held to the schema the migrations build: a table per `DB` key, a field per column. */
import ts from 'typescript';

import type { DriftContext } from '../group.ts';
import type { PostgresState } from './options.ts';
import type { Schema } from './schema.ts';

export function checkGeneratedTypes(schema: Schema, { typesFile }: PostgresState, { read, fail }: DriftContext): void {
    // ── 14. The generated types describe the schema ──────────────────────────
    const source = ts.createSourceFile(typesFile, read(typesFile), ts.ScriptTarget.Latest, true);
    const interfaces = new Map(
        source.statements.filter(ts.isInterfaceDeclaration).map((node) => [node.name.text, fieldsOf(node)]),
    );
    const tables = interfaces.get('DB');
    if (tables === undefined) {
        fail(
            typesFile,
            'declares no `DB` interface',
            'It is the type Kysely is built over, and the one this rule reads. Regenerate it with kysely-codegen against a database migrated to head.',
        );
        return;
    }

    const regenerate =
        'The types were generated from a database at another migration, or edited by hand. Migrate an empty database to head and regenerate them (kysely-codegen --camel-case), in the commit that adds the migration.';
    // --camel-case names the tables in camelCase too.
    const named = new Set([...schema.keys()].map(camel));
    for (const table of tables.keys()) {
        if (named.has(table)) continue;
        fail(typesFile, `types table \`${table}\`, which no migration creates`, regenerate);
    }
    for (const [name, table] of schema) {
        const typeName = tables.get(camel(name));
        if (typeName === undefined) {
            fail(typesFile, `has no type for table \`${name}\``, regenerate);
            continue;
        }
        const fields = interfaces.get(typeName);
        if (fields === undefined) continue;
        const columns = [...table.columns.keys()].map(camel);
        const missing = columns.filter((column) => !fields.has(column));
        const extra = [...fields.keys()].filter((field) => !columns.includes(field));
        if (missing.length === 0 && extra.length === 0) continue;
        fail(
            typesFile,
            `\`${typeName}\` ${[
                missing.length > 0 ? `lacks ${missing.map((field) => `\`${field}\``).join(', ')}` : '',
                extra.length > 0
                    ? `has ${extra.map((field) => `\`${field}\``).join(', ')}, which \`${name}\` does not`
                    : '',
            ]
                .filter((part) => part !== '')
                .join(' and ')}`,
            regenerate,
        );
    }
}

/** `price_cents` → `priceCents`, as CamelCasePlugin and `kysely-codegen --camel-case` map it. */
const camel = (name: string): string => name.replace(/_([a-z0-9])/g, (_match, char: string) => char.toUpperCase());

/** An interface's property names, each mapped to the type it names when it names one. */
function fieldsOf(node: ts.InterfaceDeclaration): Map<string, string> {
    return new Map(
        node.members.filter(ts.isPropertySignature).map((member) => {
            const type = member.type;
            const named = type !== undefined && ts.isTypeReferenceNode(type) ? type.typeName.getText() : '';
            return [member.name.getText().replace(/^['"]|['"]$/g, ''), named];
        }),
    );
}
