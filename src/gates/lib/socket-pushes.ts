/**
 * `ws-standards` rules 7 and 8: a service pushes to a socket through lib/push.ts, never
 * awaited, and each push names its event, which the header and the event table are read against.
 */
import { callSites, splitTopLevel } from './source.ts';

/** The function lib/push.ts exports, which the gateway's send function sits behind. */
export const PUSH_FN = 'pushToUser';

/**
 * Every call to the push function in a file, its declaration aside: whether it is awaited,
 * and its event when the second argument is a string with nothing interpolated.
 */
export function pushCalls(source: string): { awaited: boolean; event: string | null }[] {
    return callSites(source, `${PUSH_FN}(`)
        .filter(({ index }) => !/(?:[\w$.]|\bfunction\s+)$/.test(source.slice(0, index)))
        .map(({ index, args }) => {
            const literal = /^\s*(['"`])([^'"`$]+)\1\s*$/.exec(splitTopLevel(args, ',')[1] ?? '');
            return { awaited: /\bawait\s+$/.test(source.slice(0, index)), event: literal?.[2] ?? null };
        });
}
