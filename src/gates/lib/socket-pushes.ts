/**
 * `ws-standards` rules 7 and 8: a service pushes to a socket through one call, never awaited,
 * and each push names its event, which the header and the event table are read against. The
 * call is lib/push.ts's `pushToUser` by default; a hexagonal core pushes through its port
 * (`notifier.push`).
 */
import type { GateFailure } from './report.ts';
import { callSites, splitTopLevel } from './source.ts';

/** The function lib/push.ts exports, which the gateway's send function sits behind. */
export const PUSH_FN = 'pushToUser';

/** What a push call may follow: not a longer name, a declaration, or, for a bare name, a method of something else. */
const NOT_A_PUSH = { bare: /(?:[\w$.]|\bfunction\s+)$/, dotted: /(?:[\w$]|\bfunction\s+)$/ };

/**
 * Every call to the push function in a file, its declaration aside: whether it is awaited,
 * and its event when the second argument is a string with nothing interpolated.
 */
export function pushCalls(source: string, pushFn: string): { awaited: boolean; event: string | null }[] {
    // A port reached through a longer chain (`deps.notifier.push(`) is still the same call.
    const notAPush = pushFn.includes('.') ? NOT_A_PUSH.dotted : NOT_A_PUSH.bare;
    return callSites(source, `${pushFn}(`)
        .filter(({ index }) => !notAPush.test(source.slice(0, index)))
        .map(({ index, args }) => {
            const literal = /^\s*(['"`])([^'"`$]+)\1\s*$/.exec(splitTopLevel(args, ',')[1] ?? '');
            // The receiver chain (`deps.`) sits between an `await` and the call.
            const before = source.slice(0, index).replace(/[\w$.]*$/, '');
            return { awaited: /\bawait\s+$/.test(before), event: literal?.[2] ?? null };
        });
}

/** A push awaited, or one whose event name is built at runtime. */
export function pushFailures(
    pushes: { rel: string; awaited: boolean; event: string | null }[],
    pushFn: string,
): GateFailure[] {
    return pushes.flatMap(({ rel, awaited, event }) => [
        ...(awaited
            ? [
                  {
                      file: rel,
                      what: `awaits ${pushFn}()`,
                      why: "Socket emits are fire-and-forget. Awaiting one couples the request to the socket layer's latency and failures — persist first, then emit, and never wait for it.",
                  },
              ]
            : []),
        ...(event === null
            ? [
                  {
                      file: rel,
                      what: `calls ${pushFn}() with an event name that is not written out`,
                      why: 'The event contract is read from the call sites, so a name built at runtime is one nothing checks against the header or the event table. Pass the name as a string literal.',
                  },
              ]
            : []),
    ]);
}
