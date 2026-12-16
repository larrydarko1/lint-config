/**
 * A backend's structure, the part a path ban can't express:
 * - `domain-entry`: a folder of domains (a layered `services/`, a hexagonal core's `domain/` and
 *   `application/`) is used from outside a domain only through that domain's `index.ts`, and
 *   from inside never through it. With `crossing: 'never'` (a hexagonal adapters folder) one
 *   folder never imports another at all.
 * - `import-within`: a part of a hexagonal backend imports by path only from the folders it
 *   may depend on: the core from itself, the domain from itself and utils, a process from its own `src/`.
 * - `reexport-only`: a domain's `index.ts` is its public list, so it holds nothing but `export … from`.
 * - `connections-in-lib`: a client that opens a connection is built where shutdown and the
 *   metrics can see it, matched by the import it was constructed from, not by its name.
 */
import path from 'node:path';

import { AST_NODE_TYPES, TSESLint, type TSESTree } from '@typescript-eslint/utils';

type DomainEntryOptions = {
    /** The folders holding one folder per domain, from the repository root: a core has two. */
    roots: string[];
    /** The workspace's `src/`, which `@/` stands for, from the repository root. */
    src: string;
    /**
     * `index`: another domain only through its `index.ts`. `never`: never another folder;
     * a file directly in a root (the package's entry) is the one that may import them all.
     */
    crossing: 'index' | 'never';
    /** What the folders are called in messages: `domain`, `adapter`. */
    noun: string;
    /** Folders under `root` that are not domains: a worker's `lib/` and `utils/`. */
    except?: string[];
};

type WithinOptions = {
    /** The folders the file may import from by a relative or `@/` path, from the repository root. */
    roots: string[];
    /** The workspace's `src/`, which `@/` stands for, from the repository root. */
    src: string;
    /** What the files are called in the message: `The domain`, `A driving adapter`. */
    part: string;
    /** Why the line is there, and what to do instead. */
    why: string;
};

type ConnectionOptions = {
    /** Each module, and the constructors of it that open a connection. */
    constructors: { module: string; names: string[] }[];
    /** Where they may be built, named in the message. */
    owner: string;
};

type DomainMessage = 'deep' | 'ownIndex' | 'crossing';

/** A domain folder, the root it sits in, and a module's path inside it. */
type Domain = { root: string; domain: string; file: string };

const { DefinitionType } = TSESLint.Scope;

const domainEntry: TSESLint.RuleModule<DomainMessage, [DomainEntryOptions]> = {
    meta: {
        defaultOptions: [{ roots: ['src/services'], src: 'src', crossing: 'index', noun: 'domain' }],
        type: 'problem',
        docs: { description: "Reach another domain through its index.ts, and your own domain's files directly." },
        schema: [
            {
                type: 'object',
                properties: {
                    roots: { type: 'array', items: { type: 'string' }, minItems: 1 },
                    src: { type: 'string' },
                    crossing: { type: 'string', enum: ['index', 'never'] },
                    noun: { type: 'string' },
                    except: { type: 'array', items: { type: 'string' } },
                },
                required: ['roots', 'src', 'crossing', 'noun'],
                additionalProperties: false,
            },
        ],
        messages: {
            deep: "Import the {{noun}} `{{domain}}` through its index.ts (`{{entry}}`), not its file `{{file}}`. The index is the {{noun}}'s public list; reaching past it ties this file to how `{{domain}}` happens to split its files, and it can no longer reorganise without editing its neighbours.",
            ownIndex:
                "Import the file itself (`{{file}}`), not your own {{noun}}'s index.ts: the index imports this file back, and a module in a cycle can be read before it has finished loading, as `undefined`.",
            crossing:
                'One {{noun}} never imports another (`{{domain}}`): two of them talking directly is a dependency the core cannot see and the composition root does not list. Give each what it needs from the composition root.',
        },
    },
    create(context): TSESLint.RuleListener {
        const [options] = context.options;
        const roots = options.roots.map((root) => path.resolve(context.cwd, root));
        const src = path.resolve(context.cwd, options.src);
        const except = new Set(options.except ?? []);
        const domainIn = (module: string): Domain | null => {
            for (const root of roots) {
                const found = domainOf(root, module);
                if (found !== null) return except.has(found.domain) ? null : found;
            }
            return null;
        };
        // A loose file beside the domains (`services/market.ts`) is the layout gate's to report.
        const ownPath = withoutExtension(context.filename);
        const own = roots.includes(path.dirname(ownPath)) ? null : domainIn(ownPath);
        const check = (source: TSESTree.Node | null): void => {
            if (source?.type !== AST_NODE_TYPES.Literal || typeof source.value !== 'string') return;
            const target = resolveSpecifier(source.value, context.filename, src);
            const imported = target === null ? null : domainIn(target);
            if (imported === null) return;
            const data = { noun: options.noun, domain: imported.domain, file: imported.file };
            if (own?.root === imported.root && own.domain === imported.domain) {
                if (imported.file === 'index') context.report({ node: source, messageId: 'ownIndex', data });
            } else if (options.crossing === 'never') {
                if (own !== null) context.report({ node: source, messageId: 'crossing', data });
            } else if (imported.file !== 'index') {
                const entry = `${source.value.slice(0, source.value.lastIndexOf(imported.file))}index.js`;
                context.report({ node: source, messageId: 'deep', data: { ...data, entry } });
            }
        };
        return sourceListeners(check);
    },
};

const importWithin: TSESLint.RuleModule<'outside', [WithinOptions]> = {
    meta: {
        defaultOptions: [{ roots: ['src'], src: 'src', part: 'This file', why: '' }],
        type: 'problem',
        docs: { description: 'Import by path only from the folders this part of the backend may depend on.' },
        schema: [
            {
                type: 'object',
                properties: {
                    roots: { type: 'array', items: { type: 'string' }, minItems: 1 },
                    src: { type: 'string' },
                    part: { type: 'string' },
                    why: { type: 'string' },
                },
                required: ['roots', 'src', 'part', 'why'],
                additionalProperties: false,
            },
        ],
        messages: {
            outside: '{{part}} imports by path only from {{allowed}}, and `{{specifier}}` is outside them. {{why}}',
        },
    },
    create(context): TSESLint.RuleListener {
        const [options] = context.options;
        const roots = options.roots.map((root) => path.resolve(context.cwd, root));
        const src = path.resolve(context.cwd, options.src);
        const allowed = options.roots.map((root) => `\`${root}/\``).join(', ');
        const check = (source: TSESTree.Node | null): void => {
            if (source?.type !== AST_NODE_TYPES.Literal || typeof source.value !== 'string') return;
            const target = resolveSpecifier(source.value, context.filename, src);
            if (target === null || roots.some((root) => target === root || target.startsWith(root + path.sep))) return;
            const data = { part: options.part, allowed, specifier: source.value, why: options.why };
            context.report({ node: source, messageId: 'outside', data });
        };
        return sourceListeners(check);
    },
};

const reexportOnly: TSESLint.RuleModule<'logic'> = {
    meta: {
        defaultOptions: [],
        type: 'problem',
        docs: { description: "A domain's index.ts only re-exports." },
        schema: [],
        messages: {
            logic: "A domain's index.ts only re-exports (`export { … } from './<file>.js'`): it is the list of what other domains may use, and code here is code every importer loads and nobody looks for. Move this into one of the domain's files and re-export it.",
        },
    },
    create(context): TSESLint.RuleListener {
        return {
            Program(program): void {
                for (const statement of program.body) {
                    const reexport =
                        (statement.type === AST_NODE_TYPES.ExportNamedDeclaration && statement.source !== null) ||
                        statement.type === AST_NODE_TYPES.ExportAllDeclaration;
                    if (!reexport) context.report({ node: statement, messageId: 'logic' });
                }
            },
        };
    },
};

const connectionsInLib: TSESLint.RuleModule<'connection', [ConnectionOptions]> = {
    meta: {
        defaultOptions: [{ constructors: [], owner: 'lib/' }],
        type: 'problem',
        docs: { description: 'Open connections only where the process can close and count them.' },
        schema: [
            {
                type: 'object',
                properties: {
                    constructors: {
                        type: 'array',
                        items: {
                            type: 'object',
                            properties: {
                                module: { type: 'string' },
                                names: { type: 'array', items: { type: 'string' } },
                            },
                            required: ['module', 'names'],
                            additionalProperties: false,
                        },
                    },
                    owner: { type: 'string' },
                },
                required: ['constructors', 'owner'],
                additionalProperties: false,
            },
        ],
        messages: {
            connection:
                '`new {{name}}` from `{{module}}` opens a connection. Build it in {{owner}} and hand it out from there: opened anywhere else, it is a connection that shutdown never closes and the metrics never see.',
        },
    },
    create(context): TSESLint.RuleListener {
        const [{ constructors, owner }] = context.options;
        return {
            NewExpression(node): void {
                const found = importOf(context, node.callee);
                if (found === null) return;
                const opens = constructors.some(
                    (entry) => entry.module === found.module && entry.names.includes(found.name),
                );
                if (opens) context.report({ node, messageId: 'connection', data: { ...found, owner } });
            },
        };
    },
};

export const architectureRules = {
    'domain-entry': domainEntry,
    'import-within': importWithin,
    'reexport-only': reexportOnly,
    'connections-in-lib': connectionsInLib,
};

/** Every place a module is named: imports, `import()`, and re-exports. */
const sourceListeners = (check: (source: TSESTree.Node | null) => void): TSESLint.RuleListener => ({
    ImportDeclaration: (node): void => check(node.source),
    ImportExpression: (node): void => check(node.source),
    ExportNamedDeclaration: (node): void => check(node.source),
    ExportAllDeclaration: (node): void => check(node.source),
});

/** The file a relative or `@/` specifier names, without its extension, or null for a package. */
function resolveSpecifier(specifier: string, importer: string, src: string): string | null {
    let target: string;
    if (specifier.startsWith('.')) target = path.resolve(path.dirname(importer), specifier);
    else if (specifier.startsWith('@/')) target = path.resolve(src, specifier.slice(2));
    else return null;
    return withoutExtension(target);
}

/**
 * Which domain folder under `root` a module is in, and its path inside it; null outside one.
 * `module` has no extension, so `services/market` is the folder itself, which resolves to its index.
 */
function domainOf(root: string, module: string): Domain | null {
    const [domain, ...rest] = path.relative(root, module).split(path.sep);
    if (domain === undefined || domain === '' || domain === '..' || path.isAbsolute(domain)) return null;
    return { root, domain, file: rest.length === 0 ? 'index' : rest.join('/') };
}

const withoutExtension = (file: string): string => file.replace(/\.(?:[cm]?[jt]s|tsx)$/, '');

/**
 * The module and exported name a constructor was imported as: `new Redis`, `new bullmq.Queue`,
 * and from `const { Redis } = await import('ioredis')` or `const bull = await import('bullmq')`.
 */
function importOf(
    context: Readonly<TSESLint.RuleContext<'connection', [ConnectionOptions]>>,
    callee: TSESTree.Expression,
): { module: string; name: string } | null {
    const member = callee.type === AST_NODE_TYPES.MemberExpression ? callee : null;
    const local = member === null ? callee : member.object;
    if (local.type !== AST_NODE_TYPES.Identifier) return null;
    const variable = context.sourceCode.getScope(callee).references.find((ref) => ref.identifier === local)?.resolved;
    const definition = variable?.defs[0];
    // `bull.Queue`: the namespace object, read by property.
    const property =
        member !== null && !member.computed && member.property.type === AST_NODE_TYPES.Identifier
            ? member.property.name
            : null;
    if (member !== null && property === null) return null;

    if (definition?.type === DefinitionType.ImportBinding) {
        const declaration = definition.parent;
        if (declaration.type !== AST_NODE_TYPES.ImportDeclaration) return null;
        const module = declaration.source.value;
        const specifier = definition.node;
        if (property !== null) {
            return specifier.type === AST_NODE_TYPES.ImportNamespaceSpecifier ? { module, name: property } : null;
        }
        if (specifier.type === AST_NODE_TYPES.ImportDefaultSpecifier) return { module, name: 'default' };
        if (specifier.type !== AST_NODE_TYPES.ImportSpecifier) return null;
        return { module, name: keyName(specifier.imported) };
    }
    if (definition?.type !== DefinitionType.Variable) return null;
    const declarator = definition.node;
    const init = declarator.init?.type === AST_NODE_TYPES.AwaitExpression ? declarator.init.argument : declarator.init;
    if (init?.type !== AST_NODE_TYPES.ImportExpression || init.source.type !== AST_NODE_TYPES.Literal) return null;
    const module = init.source.value;
    if (typeof module !== 'string') return null;
    if (declarator.id.type === AST_NODE_TYPES.Identifier) return property === null ? null : { module, name: property };
    if (declarator.id.type !== AST_NODE_TYPES.ObjectPattern || property !== null) return null;
    for (const entry of declarator.id.properties) {
        if (entry.type !== AST_NODE_TYPES.Property || entry.computed) continue;
        const bound = entry.value.type === AST_NODE_TYPES.AssignmentPattern ? entry.value.left : entry.value;
        if (bound === definition.name) return { module, name: keyName(entry.key) };
    }
    return null;
}

const keyName = (key: TSESTree.Node): string =>
    key.type === AST_NODE_TYPES.Identifier ? key.name : key.type === AST_NODE_TYPES.Literal ? String(key.value) : '';
