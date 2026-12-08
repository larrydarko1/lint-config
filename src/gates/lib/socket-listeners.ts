/**
 * `ws-standards` rule 10b: every socket listener the frontend adds is removed where the
 * framework tears down: `onScopeDispose` or `onUnmounted` in Vue, the cleanup a `useEffect`
 * returns in React. A listener left behind fires into dead state and doubles on every remount.
 */
import type { Frontend } from '../../eslint/frontend.ts';
import type { GateFailure } from './report.ts';
import { callSites } from './source.ts';

const LEAK =
    'A listener left behind keeps firing into dead state, and re-registers on every remount so it fires twice, then three times. ';

/** Where each framework removes what it added, as the findings tell it. */
const TEARDOWN: Record<Frontend, { hook: string; off: string }> = {
    vue: {
        hook: 'Clean up in `onScopeDispose` (or `onUnmounted` in a component).',
        off: 'Remove every listener the composable added — `socket.off(event, handler)` in the teardown hook, with the same handler reference it was added with.',
    },
    react: {
        hook: 'Add it inside `useEffect`, and remove it in the cleanup the effect returns: `return () => { socket.off(event, handler); };`.',
        off: 'Remove every listener the effect added — `socket.off(event, handler)` in the cleanup function it returns, with the same handler reference it was added with.',
    },
};

/**
 * @param frontend The app's framework, which decides where a teardown is.
 * @param files Each frontend file and its source, comments stripped.
 */
export function listenerTeardownProblems(frontend: Frontend, files: { rel: string; source: string }[]): GateFailure[] {
    return files.flatMap(({ rel, source }): GateFailure[] => {
        const listeners = [...source.matchAll(/socket\.on\(\s*'([^']+)'/g)].map((match) => match[1] ?? '');
        if (listeners.length === 0) return [];

        const teardowns = frontend === 'react' ? effectCleanups(source) : vueTeardown(source);
        if (teardowns.length === 0) {
            return [
                {
                    file: rel,
                    what: 'registers a socket listener with no teardown hook',
                    why: LEAK + TEARDOWN[frontend].hook,
                },
            ];
        }
        return listeners
            .filter((event) => {
                const removes = new RegExp(String.raw`\.off\(\s*'${RegExp.escape(event)}'`);
                return !teardowns.some((teardown) => removes.test(teardown));
            })
            .map((event) => ({
                file: rel,
                what: `listens for \`${event}\` but never removes it`,
                why: TEARDOWN[frontend].off,
            }));
    });
}

/** A Vue file's teardown: everything from its first `onScopeDispose(` or `onUnmounted(`, which also fires for a manual effectScope. */
function vueTeardown(source: string): string[] {
    const hooks = [source.indexOf('onScopeDispose('), source.indexOf('onUnmounted(')].filter((at) => at !== -1);
    return hooks.length === 0 ? [] : [source.slice(Math.min(...hooks))];
}

/** A React file's cleanups: what each `useEffect` or `useLayoutEffect` holds after its first `return`. */
function effectCleanups(source: string): string[] {
    return ['useEffect(', 'useLayoutEffect(']
        .flatMap((token) => callSites(source, token))
        .flatMap(({ args }) => {
            const at = args.search(/\breturn\b/);
            return at === -1 ? [] : [args.slice(at)];
        });
}
