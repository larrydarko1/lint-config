/**
 * `ws-standards` rule 10b: every socket listener the frontend adds is removed where the
 * framework tears down: `onScopeDispose` or `onUnmounted` in Vue, the cleanup a `useEffect`
 * returns in React, `DestroyRef.onDestroy` or `ngOnDestroy` in Angular. A listener left behind
 * fires into dead state and doubles on every remount.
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
    angular: {
        hook: 'Clean up when the injector is destroyed: `inject(DestroyRef).onDestroy(() => socket.off(event, handler))`, or `ngOnDestroy` in a component.',
        off: 'Remove every listener the service or component added — `socket.off(event, handler)` in its `onDestroy` callback, with the same handler reference it was added with.',
    },
};

/** Where each framework's teardown is, in a file's source. */
const TEARDOWNS: Record<Frontend, (source: string) => string[]> = {
    vue: (source): string[] => from(source, ['onScopeDispose(', 'onUnmounted(']),
    react: effectCleanups,
    angular: (source): string[] => from(source, ['.onDestroy(', 'ngOnDestroy(']),
};

/**
 * @param frontend The app's framework, which decides where a teardown is.
 * @param files Each frontend file and its source, comments stripped.
 */
export function listenerTeardownProblems(frontend: Frontend, files: { rel: string; source: string }[]): GateFailure[] {
    return files.flatMap(({ rel, source }): GateFailure[] => {
        const listeners = [...source.matchAll(/socket\.on\(\s*'([^']+)'/g)].map((match) => match[1] ?? '');
        if (listeners.length === 0) return [];

        const teardowns = TEARDOWNS[frontend](source);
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

/**
 * A file's teardown: everything from the first of its hooks. In Vue, `onScopeDispose(` also
 * fires for a manual effectScope; in Angular, `.onDestroy(` is a `DestroyRef`'s.
 */
function from(source: string, hooks: string[]): string[] {
    const found = hooks.map((hook) => source.indexOf(hook)).filter((at) => at !== -1);
    return found.length === 0 ? [] : [source.slice(Math.min(...found))];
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
