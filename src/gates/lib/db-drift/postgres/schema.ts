/**
 * The schema the migrations build, replayed statement by statement from Postgres's own parse
 * of each one (libpg-query): its tables, their columns, keys and foreign keys. Only what the
 * checks read is kept; any other statement leaves it as it was.
 */
import type {
    AlterTableCmd,
    AlterTableStmt,
    ColumnDef,
    Constraint,
    CreateStmt,
    DropStmt,
    IndexStmt,
    Node,
    RangeVar,
    RenameStmt,
    TypeName,
} from 'libpg-query';

/** A foreign key, with the migration that added it. */
type ForeignKey = { name: string; columns: string[]; references: string; deleteAction: string; file: string };

/** A column list some index leads with: a primary key, a UNIQUE or a CREATE INDEX. */
type Key = { name: string; columns: string[] };

type Table = {
    /** Column name → its type as Postgres names it (`timestamptz`, `int8`). */
    columns: Map<string, string>;
    primaryKey: Key | null;
    keys: Key[];
    foreignKeys: ForeignKey[];
    /** The migration that created it. */
    file: string;
};

export type Schema = Map<string, Table>;

/** A statement the replay reads, with the migration it came from. */
type Located = { node: Node; file: string };

/** `pg_catalog.timestamp` → `timestamp`: the type's own name, without its schema. */
export const typeOf = (typeName: TypeName | undefined): string => stringsOf(typeName?.names).at(-1) ?? '';

/** Every statement's effect on the schema, in order. */
export function replaySchema(statements: Located[]): Schema {
    const schema: Schema = new Map();
    for (const { node, file } of statements) {
        if ('CreateStmt' in node) createTable(schema, node.CreateStmt, file);
        else if ('IndexStmt' in node) createIndex(schema, node.IndexStmt);
        else if ('AlterTableStmt' in node) alterTables(schema, node.AlterTableStmt, file);
        else if ('RenameStmt' in node) rename(schema, node.RenameStmt);
        else if ('DropStmt' in node) drop(schema, node.DropStmt);
    }
    return schema;
}

const stringsOf = (nodes: Node[] | undefined): string[] =>
    (nodes ?? []).flatMap((node) => ('String' in node && node.String.sval !== undefined ? [node.String.sval] : []));

const relationOf = (relation: RangeVar | undefined): string => relation?.relname ?? '';

function createTable(schema: Schema, statement: CreateStmt, file: string): void {
    const name = relationOf(statement.relation);
    const table: Table = { columns: new Map(), primaryKey: null, keys: [], foreignKeys: [], file };
    schema.set(name, table);
    for (const element of statement.tableElts ?? []) {
        if ('ColumnDef' in element) addColumn(name, table, element.ColumnDef, file);
        else if ('Constraint' in element) addConstraint(name, table, element.Constraint, [], file);
    }
}

function addColumn(tableName: string, table: Table, column: ColumnDef, file: string): void {
    const name = column.colname ?? '';
    table.columns.set(name, typeOf(column.typeName));
    for (const constraint of column.constraints ?? []) {
        if ('Constraint' in constraint) addConstraint(tableName, table, constraint.Constraint, [name], file);
    }
}

/**
 * @param own The column a column constraint is written on, which it then applies to.
 */
function addConstraint(tableName: string, table: Table, constraint: Constraint, own: string[], file: string): void {
    const columns = (nodes: Node[] | undefined): string[] => (own.length > 0 ? own : stringsOf(nodes));
    // Postgres's own names, for a constraint written without one.
    const named = (suffix: string, cols: string[]): string =>
        constraint.conname ?? `${tableName}_${suffix === 'pkey' ? '' : `${cols.join('_')}_`}${suffix}`;

    if (constraint.contype === 'CONSTR_PRIMARY') {
        const cols = columns(constraint.keys);
        table.primaryKey = { name: named('pkey', cols), columns: cols };
        table.keys.push(table.primaryKey);
    } else if (constraint.contype === 'CONSTR_UNIQUE') {
        const cols = columns(constraint.keys);
        table.keys.push({ name: named('key', cols), columns: cols });
    } else if (constraint.contype === 'CONSTR_FOREIGN') {
        const cols = columns(constraint.fk_attrs);
        table.foreignKeys.push({
            name: named('fkey', cols),
            columns: cols,
            references: relationOf(constraint.pktable),
            deleteAction: constraint.fk_del_action ?? 'a',
            file,
        });
    }
}

function createIndex(schema: Schema, statement: IndexStmt): void {
    const table = schema.get(relationOf(statement.relation));
    if (table === undefined) return;
    // An expression ends the run of columns the index can be searched by.
    const columns: string[] = [];
    for (const param of statement.indexParams ?? []) {
        if (!('IndexElem' in param) || param.IndexElem.name === undefined) break;
        columns.push(param.IndexElem.name);
    }
    table.keys.push({ name: statement.idxname ?? '', columns });
}

function alterTable(tableName: string, table: Table, cmd: AlterTableCmd, file: string): void {
    const def = cmd.def;
    if (cmd.subtype === 'AT_AddColumn' && def !== undefined && 'ColumnDef' in def) {
        addColumn(tableName, table, def.ColumnDef, file);
    } else if (cmd.subtype === 'AT_AlterColumnType' && def !== undefined && 'ColumnDef' in def) {
        table.columns.set(cmd.name ?? '', typeOf(def.ColumnDef.typeName));
    } else if (cmd.subtype === 'AT_AddConstraint' && def !== undefined && 'Constraint' in def) {
        addConstraint(tableName, table, def.Constraint, [], file);
    } else if (cmd.subtype === 'AT_DropConstraint') {
        dropKeys(table, (key) => key.name === cmd.name);
    } else if (cmd.subtype === 'AT_DropColumn') {
        // Postgres drops every index and constraint the column is part of.
        table.columns.delete(cmd.name ?? '');
        dropKeys(table, (key) => key.columns.includes(cmd.name ?? ''));
    }
}

function dropKeys(table: Table, matches: (key: Key) => boolean): void {
    table.keys = table.keys.filter((key) => !matches(key));
    table.foreignKeys = table.foreignKeys.filter((key) => !matches(key));
    if (table.primaryKey !== null && matches(table.primaryKey)) table.primaryKey = null;
}

function alterTables(schema: Schema, statement: AlterTableStmt, file: string): void {
    const name = relationOf(statement.relation);
    const table = schema.get(name);
    if (table === undefined) return;
    for (const cmd of statement.cmds ?? []) {
        if ('AlterTableCmd' in cmd) alterTable(name, table, cmd.AlterTableCmd, file);
    }
}

function drop(schema: Schema, statement: DropStmt): void {
    const names = (statement.objects ?? []).map((object) =>
        'List' in object ? (stringsOf(object.List.items).at(-1) ?? '') : '',
    );
    if (statement.removeType === 'OBJECT_TABLE') {
        for (const name of names) schema.delete(name);
    }
    if (statement.removeType === 'OBJECT_INDEX') {
        for (const table of schema.values()) table.keys = table.keys.filter((key) => !names.includes(key.name));
    }
}

function rename(schema: Schema, statement: RenameStmt): void {
    const from = relationOf(statement.relation);
    const to = statement.newname ?? '';
    if (statement.renameType === 'OBJECT_TABLE') {
        const table = schema.get(from);
        if (table === undefined) return;
        schema.delete(from);
        schema.set(to, table);
        for (const key of [...schema.values()].flatMap((other) => other.foreignKeys)) {
            if (key.references === from) key.references = to;
        }
    } else if (statement.renameType === 'OBJECT_COLUMN') {
        const table = schema.get(from);
        const old = statement.subname ?? '';
        const type = table?.columns.get(old);
        if (table === undefined || type === undefined) return;
        table.columns = new Map([...table.columns].map(([name, value]) => [name === old ? to : name, value]));
        for (const key of [...table.keys, ...table.foreignKeys]) {
            key.columns = key.columns.map((name) => (name === old ? to : name));
        }
    } else if (statement.renameType === 'OBJECT_INDEX') {
        for (const key of [...schema.values()].flatMap((table) => table.keys)) {
            if (key.name === from) key.name = to;
        }
    }
}
