/**
 * The error-handling gate's reading of AppError: its call sites' arguments, the class's
 * shape, and, on a hexagonal backend, the HTTP adapter's table of each code's status.
 */
import type { Architecture } from '../../eslint/architecture.ts';

type Problem = { what: string; why: string };

/** Where a `new AppError(...)` call carries each argument: a hexagonal AppError has no status. */
export const APP_ERROR_ARGS: Record<Architecture, { status: number | null; code: number; options: number }> = {
    layered: { status: 0, code: 1, options: 3 },
    hexagonal: { status: null, code: 0, options: 2 },
};

const PARAMETERS: Record<Architecture, string[]> = {
    layered: ['status', 'code', 'message', 'options'],
    hexagonal: ['code', 'message', 'options'],
};

/** Split the arguments of the call whose opening paren is at `open`. */
export function callArguments(src: string, open: number): string[] | null {
    let depth = 0;
    let start = open + 1;
    const args: string[] = [];
    for (let i = open; i < src.length; i += 1) {
        const ch = src[i];
        if (ch === '(' || ch === '[' || ch === '{') {
            depth += 1;
        } else if (ch === ')' || ch === ']' || ch === '}') {
            depth -= 1;
            if (depth === 0) {
                args.push(src.slice(start, i));
                return args;
            }
        } else if (ch === ',' && depth === 1) {
            args.push(src.slice(start, i));
            start = i + 1;
        } else if (ch === "'" || ch === '"' || ch === '`') {
            i += 1;
            while (i < src.length && src[i] !== ch) i += src[i] === '\\' ? 2 : 1;
        }
    }
    return null;
}

/** One named field out of the `options` argument of a `new AppError(...)` call. */
export function optionField(options: string | undefined, name: string): string | null {
    const object = options?.trim();
    if (object?.startsWith('{') !== true) return null;
    const fields = callArguments(object, 0);
    if (fields === null) return null;
    for (const field of fields) {
        const match = new RegExp(`^\\s*${RegExp.escape(name)}\\s*:([\\s\\S]*)$`).exec(field);
        if (match !== null) return (match[1] ?? '').trim();
    }
    return null;
}

/** What the AppError class in `src` lacks; a hexagonal one is the core's and carries no status. */
export function appErrorClassProblems(src: string, architecture: Architecture): Problem[] {
    const problems: Problem[] = [];
    if (!src.includes('class AppError extends Error')) {
        problems.push({
            what: 'AppError does not extend Error',
            why: 'A thrown plain object has no stack trace and no `instanceof` narrowing, and loggers will not serialise it.',
        });
    }
    const fields = ['status', 'code', 'params', 'logContext', 'securityEvent'];
    for (const field of architecture === 'layered' ? fields : fields.slice(1)) {
        if (!new RegExp(`readonly ${RegExp.escape(field)}[?]?:`).test(src)) {
            problems.push({
                what: `no readonly \`${field}\` field`,
                why: 'These fields are the contract with the error handler; a missing one silently stops being logged or sent.',
            });
        }
    }
    if (architecture === 'hexagonal' && /readonly status[?]?:/.test(src)) {
        problems.push({
            what: 'the core’s AppError carries a status',
            why: 'A status is HTTP’s, and a queue or a command driving the same use case has none. The HTTP adapter maps each code to its status in its `Record<ErrorCode, number>` table.',
        });
    }
    if (!/code:\s*ErrorCode/.test(src)) {
        problems.push({
            what: '`code` is not typed as ErrorCode',
            why: 'Typing it as the shared union is what makes a typo a compile error and guarantees every code that compiles has a translation.',
        });
    }
    const ctor = /constructor\(([\s\S]*?)\)\s*\{/.exec(src)?.[1] ?? '';
    const names = (callArguments(`(${ctor})`, 0) ?? [])
        .map((param) => /^\s*(\w+)/.exec(param)?.[1])
        .filter((name) => name !== undefined);
    const expected = PARAMETERS[architecture];
    if (names.join(',') !== expected.join(',')) {
        problems.push({
            what: `constructor parameters are (${names.join(', ')})`,
            why: `Must be (${expected.join(', ')}). The required values are positional; everything optional is named inside \`options\`, so no call site ever passes \`undefined\` to reach the argument it wants.`,
        });
    }
    for (const field of ['params', 'logContext', 'securityEvent']) {
        if (!new RegExp(`\\b${RegExp.escape(field)}\\?:`).test(src)) {
            problems.push({
                what: `\`AppErrorOptions\` has no \`${field}\` field`,
                why: 'The three optional fields are the contract with the error handler; a missing one silently stops being logged or sent.',
            });
        }
    }
    return problems;
}

/**
 * The `Record<ErrorCode, number>` table in `src`: each code's status, the problems with it,
 * and `src` with the table's body blanked, so a key there is not taken for a code in use.
 */
export function readStatusTable(
    src: string,
    policy: { allowed: Set<number>; parseLevel: Set<string> },
): { statuses: Map<string, number>; problems: (Problem & { line: number })[]; rest: string } {
    const statuses = new Map<string, number>();
    const problems: (Problem & { line: number })[] = [];
    const head = /\bconst\s+\w+\s*:\s*Record<ErrorCode,\s*number>\s*=\s*\{/.exec(src);
    const entries = head === null ? null : callArguments(src, head.index + head[0].length - 1);
    if (head === null || entries === null) {
        problems.push({
            line: 1,
            what: 'no `const …: Record<ErrorCode, number> = { … }` table',
            why: 'The HTTP adapter maps each code to its status in one table, typed so a code without a status does not compile: one code, one status, held by the compiler. A status computed anywhere else is one this gate cannot check against the policy.',
        });
        return { statuses, problems, rest: src };
    }
    const bodyStart = head.index + head[0].length;
    let offset = bodyStart;
    for (const entry of entries) {
        const line = src.slice(0, offset + entry.length - entry.trimStart().length).split('\n').length;
        offset += entry.length + 1;
        const match = /^\s*'?([A-Z0-9_]+)'?\s*:\s*([\s\S]*?)\s*$/.exec(entry);
        if (match === null) continue;
        const [, errorCode = '', value = ''] = match;
        const status = /^\d+$/.test(value) ? Number(value) : Number.NaN;
        statuses.set(errorCode, status);
        const nonLiteral = `\`${errorCode}\`'s status is not a literal`;
        problems.push(...statusProblems(errorCode, status, policy, nonLiteral).map((p) => ({ ...p, line })));
    }
    const bodyEnd = bodyStart + entries.reduce((sum, entry) => sum + entry.length + 1, -1);
    const rest = src.slice(0, bodyStart) + src.slice(bodyStart, bodyEnd).replace(/[^\n]/g, ' ') + src.slice(bodyEnd);
    return { statuses, problems, rest };
}

/**
 * What is wrong with answering `errorCode` with `status`, under the status policy.
 * @param nonLiteral What a status that is no number literal is reported as.
 */
export function statusProblems(
    errorCode: string | null,
    status: number,
    policy: { allowed: Set<number>; parseLevel: Set<string> },
    nonLiteral = 'AppError status is not a literal',
): Problem[] {
    if (!Number.isInteger(status)) {
        return [
            {
                what: nonLiteral,
                why: 'Write the status as a number literal: a computed status cannot be checked against the policy table, and this is the one place the table is enforced.',
            },
        ];
    }
    const problems: Problem[] = [];
    if (!policy.allowed.has(status)) {
        problems.push({
            what: `status ${status} is not in the policy table`,
            why: `Use one of ${[...policy.allowed].join(', ')} — see the status code policy. 502/503 are infrastructure responses, not client-facing throws.`,
        });
    }
    if (status === 400 && errorCode !== null && !policy.parseLevel.has(errorCode)) {
        problems.push({
            what: `400 for \`${errorCode}\``,
            why: '400 is for a request that never parsed; a well-formed request carrying invalid data is 422. If this really is a parse-level failure, add the code to `parseLevel400` in this gate with a note.',
        });
    }
    if (status === 422 && errorCode !== null && policy.parseLevel.has(errorCode)) {
        problems.push({
            what: `422 for parse-level \`${errorCode}\``,
            why: 'This code is listed as parse-level, which is a 400. Either throw 400 or drop it from `parseLevel400` in this gate.',
        });
    }
    return problems;
}
