/**
 * Rule 3 of error-handling/fullstack: one error handler, found the way Express finds it, by
 * what the app mounts and how many parameters it takes. A handler is mounted as itself
 * (`app.use(errorHandler)`) or built by a factory that receives its dependencies
 * (`app.use(createErrorHandler(logger))`), and then the function the factory returns is the
 * one Express sees.
 */
import type { GateFailure } from './report.ts';
import { declaredFunction, functionParts, type FunctionParts } from './source.ts';

type HandlerFiles = {
    /** The handler module's path and its source, comments stripped. */
    handler: string;
    handlerSrc: string;
    /** Where the app is assembled, and its source. */
    entry: string;
    entrySrc: string;
};

type HandlerMount = {
    /** The name the entry mounts, declared in the handler module. */
    name: string;
    /** True when the entry calls it and mounts what it returns. */
    factory: boolean;
    /** Offset of the `app.use(` in the entry. */
    index: number;
};

/** A 500 sent with the generic code in one statement: `res.status(500).json({ error: 'INTERNAL' })`, or through a typed helper. */
const INTERNAL_FALLBACK = /[(,]\s*500\s*[),][^;]*?\berror:\s*'INTERNAL'\s*\}/;

/** Four arguments, the typed branches in order before a 500 INTERNAL, no stack sent, mounted last. */
export function errorHandlerProblems(files: HandlerFiles, branches: string[]): GateFailure[] {
    const { handler, handlerSrc: src, entry, entrySrc } = files;
    const problems: GateFailure[] = [];
    const fail = (file: string, what: string, why: string): void => void problems.push({ file, what, why });

    const mount = handlerMount(entrySrc, src);
    // An unmounted handler is reported below; its arity cannot be read without knowing what is mounted.
    const arity = mount === null ? 4 : (mountedFunction(src, mount)?.params.length ?? 0);
    if (arity !== 4) {
        fail(
            handler,
            `${mount?.factory === true ? `the handler ${mount.name} returns` : mount?.name} takes ${arity} argument(s)`,
            'Express identifies an error handler ONLY by its 4-argument (err, req, res, next) signature. With any other arity it is registered as ordinary middleware and never sees an error.',
        );
    }
    const order = branches.map((name) => src.search(instanceofBranch(name)));
    if (order.some((i) => i === -1)) {
        fail(
            handler,
            'a documented branch is missing',
            `The handler must map ${branches.join(', ')} before falling through to 500 INTERNAL.`,
        );
    } else if (order.some((v, i) => i > 0 && (order[i - 1] ?? -1) > v)) {
        fail(
            handler,
            'branches are out of order',
            `${branches.join(' → ')} → generic. AppError is the intentional path and the most frequent; the generic branch is the safety net and must stay last.`,
        );
    }
    if (!INTERNAL_FALLBACK.test(src)) {
        fail(
            handler,
            'the fallback branch does not answer 500 INTERNAL',
            'Anything unrecognised is a bug: log it in full and return the generic code, never the error itself.',
        );
    }
    if (/res\.[\s\S]{0,40}\berr\.stack\b/.test(src)) {
        fail(handler, 'a stack trace reaches the response', 'Stacks are logged, never sent.');
    }

    const later =
        mount === null ? undefined : [...entrySrc.matchAll(/app\.use\(/g)].find((use) => use.index > mount.index);
    if (mount === null) {
        fail(
            entry,
            'the error handler is never mounted',
            `Register what ${handler} exports with app.use() after all routes.`,
        );
    } else if (later !== undefined) {
        fail(
            entry,
            `app.use() at line ${entrySrc.slice(0, later.index).split('\n').length} runs after ${mount.name}`,
            'The error handler must be the LAST app.use(). Anything mounted after it is unreachable from an error, and the routes it registers throw into nothing.',
        );
    }
    return problems;
}

/** The first `app.use()` mounting a function the handler module declares, itself or called. */
function handlerMount(entry: string, handlerModule: string): HandlerMount | null {
    for (const use of entry.matchAll(/\bapp\.use\(\s*([A-Za-z_$][\w$]*)\s*([()])/g)) {
        const [, name = '', next] = use;
        if (declaredFunction(handlerModule, name) === null) continue;
        return { name, factory: next === '(', index: use.index };
    }
    return null;
}

/** The function Express receives from a mount: the declared one, or the one its factory returns. */
function mountedFunction(handlerModule: string, mount: HandlerMount): FunctionParts | null {
    const declared = declaredFunction(handlerModule, mount.name);
    if (declared === null || !mount.factory) return declared;
    // An arrow factory's expression body is the handler; a block body returns it.
    const direct = functionParts(declared.body);
    if (direct !== null) return direct;
    for (const returned of declared.body.matchAll(/\breturn\s+/g)) {
        const parts = functionParts(declared.body.slice(returned.index + returned[0].length));
        if (parts !== null) return parts;
    }
    return null;
}

/** `err instanceof Name`, the class written bare or through its namespace (`z.ZodError`). */
function instanceofBranch(name: string): RegExp {
    return new RegExp(String.raw`\berr\s+instanceof\s+(?:[A-Za-z_$][\w$]*\.)?${RegExp.escape(name)}\b`);
}
