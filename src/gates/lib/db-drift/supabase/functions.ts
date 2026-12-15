/**
 * The Edge Functions: Deno's config, and how each function lets a request in. The gateway
 * checks a JWT only when `verify_jwt` is on, so each function says in its own code who may
 * call it (`withSupabase({ auth })`) and which origin (`cors`), and the config says what the
 * gateway does before that.
 */
import fs from 'node:fs';
import path from 'node:path';

import ts from 'typescript';

import { BASE_FLAGS } from '../../../tsconfigs.ts';
import { recordAt, stringAt } from '../../json.ts';
import type { DriftContext } from '../group.ts';
import { CONFIG, FUNCTIONS, type SupabaseState } from './state.ts';

/** The base's checking flags that Deno reads. The rest describe a bundler or Node, which Deno is neither. */
const DENO_FLAGS = [
    'strict',
    'exactOptionalPropertyTypes',
    'noImplicitOverride',
    'noImplicitReturns',
    'noPropertyAccessFromIndexSignature',
    'noUncheckedIndexedAccess',
    'allowUnreachableCode',
    'allowUnusedLabels',
    'noFallthroughCasesInSwitch',
    'noUnusedLocals',
    'noUnusedParameters',
];

/** A `jsr:` or `npm:` specifier pinned to one version, with an optional subpath. */
const EXACT_PIN = /^(?:jsr|npm):@?[^@\s]+@\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\/\S*)?$/;

const ORIGIN_HEADER = 'access-control-allow-origin';

/** How many functions were checked. */
export function checkFunctions({ config }: SupabaseState, { root, read, exists, fail }: DriftContext): number {
    if (!exists(FUNCTIONS)) return 0;
    const denoJson = `${FUNCTIONS}/deno.json`;
    if (!exists(denoJson)) {
        fail(
            denoJson,
            'is missing',
            "It is the functions' one import map and compiler config. Without it each function resolves its imports on its own, and `deno check` runs without the strict flags the app is held to.",
        );
    } else {
        checkDenoJson(denoJson, read(denoJson), fail);
        // ── 11. The lock is committed ────────────────────────────────────────
        if (!exists(`${FUNCTIONS}/deno.lock`)) {
            fail(
                `${FUNCTIONS}/deno.lock`,
                'is missing',
                "It records each package's integrity hash. Without it, a package republished under the same version loads into the next deploy unnoticed. `deno install` in supabase/functions writes it; commit it.",
            );
        }
    }

    const declared = recordAt(config, 'functions');
    const names = fs
        .readdirSync(path.join(root, FUNCTIONS), { withFileTypes: true })
        // The CLI deploys every folder but the ones starting with `_` or `.`: shared code and tests.
        .filter((entry) => entry.isDirectory() && !/^[_.]/.test(entry.name))
        .map((entry) => entry.name)
        .sort();
    for (const name of names) {
        const settings = recordAt(declared, name);
        const verifyJwt = settings['verify_jwt'];

        // ── 12. The config says what the gateway checks ──────────────────────
        if (typeof verifyJwt !== 'boolean') {
            fail(
                CONFIG,
                `does not set functions.${name}.verify_jwt`,
                'Left out, the gateway checks a JWT, and a hosted project can be switched another way from the dashboard. Written out, whether the gateway lets a request without a signed-in user through is part of the reviewed config.',
            );
        }
        const entrypoint = stringAt(settings, 'entrypoint');
        const entry =
            entrypoint === undefined ? `${FUNCTIONS}/${name}/index.ts` : path.posix.join('supabase', entrypoint);
        if (!exists(entry)) {
            fail(entry, 'is missing', `It is the function \`${name}\`'s entry, which the CLI deploys.`);
            continue;
        }
        for (const what of entryProblems(entry, read(entry), verifyJwt === true)) fail(entry, what.what, what.why);
    }
    return names.length;
}

/** What is wrong with deno.json: an import that floats, or a checking flag looser than the base's. */
function checkDenoJson(file: string, source: string, fail: DriftContext['fail']): void {
    let parsed: unknown;
    try {
        parsed = JSON.parse(source);
    } catch (err) {
        fail(file, `does not parse: ${err instanceof Error ? err.message : String(err)}`, 'Deno refuses it too.');
        return;
    }

    // ── 10. Every import is pinned ───────────────────────────────────────────
    for (const [name, specifier] of Object.entries(recordAt(parsed, 'imports'))) {
        if (typeof specifier === 'string' && EXACT_PIN.test(specifier)) continue;
        fail(
            file,
            `imports ${name} from ${JSON.stringify(specifier)}, not one exact jsr: or npm: version`,
            'A range resolves to whatever is newest on the next deploy, which nobody ran the tests against. Pin the version (`npm:zod@4.6.7`) and move it on purpose.',
        );
    }

    // ── 11. The functions are checked as strictly as the app ────────────────
    const options = recordAt(parsed, 'compilerOptions');
    for (const flag of DENO_FLAGS) {
        if (options[flag] === BASE_FLAGS[flag]) continue;
        fail(
            file,
            `does not set compilerOptions.${flag} to ${String(BASE_FLAGS[flag])}`,
            "`deno check` reads only deno.json, not the app's tsconfig, so the functions are held to the base's checking flags only when it repeats them.",
        );
    }
}

/** What is wrong with how a function's entry lets a request in. */
function entryProblems(file: string, source: string, verifyJwt: boolean): { what: string; why: string }[] {
    const config = withSupabaseConfig(ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true));
    if (config === null) {
        return [
            {
                what: 'does not pass an object literal to withSupabase()',
                why: "withSupabase checks the caller's credential and answers CORS before the handler runs. Written as a literal, who may call the function is readable here and in review.",
            },
        ];
    }
    const problems: { what: string; why: string }[] = [];
    const auth = property(config, 'auth');
    const modes = auth === undefined ? [] : stringsOf(auth);

    // ── 13. Each function names who may call it ─────────────────────────────
    if (modes.length === 0) {
        problems.push({
            what: 'does not name its auth mode as a string, or a list of them',
            why: "Left out, withSupabase lets in a signed-in user. Write it (`auth: 'user'`, `'publishable'`, `'secret'` or `'none'`), so who may call the function is part of its code.",
        });
    }
    // ── 14. The gateway lets those callers through ──────────────────────────
    const keyed = modes.filter((mode) => mode !== 'user');
    if (verifyJwt && keyed.length > 0) {
        problems.push({
            what: `accepts ${keyed.join(', ')} while the config sets verify_jwt`,
            why: 'With verify_jwt on, the gateway refuses any request without a JWT, and an API key is not one: those callers never reach the function. Set verify_jwt to false; withSupabase checks the key itself.',
        });
    }

    // ── 15. CORS names the app's origin ─────────────────────────────────────
    const cors = property(config, 'cors');
    const disabled = cors !== undefined && ts.isStringLiteral(cors) && cors.text === 'disabled';
    const headers = cors !== undefined && ts.isObjectLiteralExpression(cors) ? property(cors, 'headers') : undefined;
    const origin =
        headers !== undefined && ts.isObjectLiteralExpression(headers)
            ? headers.properties.find(
                  (prop) => ts.isPropertyAssignment(prop) && nameOf(prop.name)?.toLowerCase() === ORIGIN_HEADER,
              )
            : undefined;
    const wildcard =
        origin !== undefined &&
        ts.isPropertyAssignment(origin) &&
        ts.isStringLiteralLike(origin.initializer) &&
        origin.initializer.text === '*';
    if (!disabled && (origin === undefined || wildcard)) {
        problems.push({
            what: "does not give withSupabase's cors an Access-Control-Allow-Origin other than *",
            why: "withSupabase answers CORS for every origin unless told otherwise, so any site a signed-in user visits can call the function with their session. Write `cors: { headers: { 'Access-Control-Allow-Origin': <the app's origin, from env>, … } }`, or `cors: 'disabled'` for a function no browser calls.",
        });
    }
    return problems;
}

/** The object literal passed to the file's withSupabase() call, or null. */
function withSupabaseConfig(source: ts.SourceFile): ts.ObjectLiteralExpression | null {
    let found: ts.ObjectLiteralExpression | null = null;
    const visit = (node: ts.Node): void => {
        if (
            ts.isCallExpression(node) &&
            ts.isIdentifier(node.expression) &&
            node.expression.text === 'withSupabase' &&
            node.arguments[0] !== undefined &&
            ts.isObjectLiteralExpression(node.arguments[0])
        ) {
            found = node.arguments[0];
        }
        ts.forEachChild(node, visit);
    };
    visit(source);
    return found;
}

/** The value of `name` in an object literal, when it is written as `name: value`. */
function property(object: ts.ObjectLiteralExpression, name: string): ts.Expression | undefined {
    for (const prop of object.properties) {
        if (ts.isPropertyAssignment(prop) && nameOf(prop.name) === name) return prop.initializer;
    }
    return undefined;
}

/** A property's name, when it is written out. */
const nameOf = (name: ts.PropertyName): string | undefined =>
    ts.isIdentifier(name) || ts.isStringLiteral(name) ? name.text : undefined;

/** The strings in `'user'` or `['user', 'publishable']`; none when any part is not a literal. */
function stringsOf(value: ts.Expression): string[] {
    if (ts.isStringLiteralLike(value)) return [value.text];
    if (!ts.isArrayLiteralExpression(value)) return [];
    const strings = value.elements.flatMap((element) => (ts.isStringLiteralLike(element) ? [element.text] : []));
    return strings.length === value.elements.length ? strings : [];
}
