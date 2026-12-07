/**
 * The testing gate's mock-server rules: every request a suite makes reaches the mock server
 * (rule 7), and one no handler answers fails its test (rule 11). MSW failing the request is not
 * enough on its own: an app that catches the failure carries on, and the test passes.
 */
import { callSites, splitTopLevel } from './source.ts';
import { stripComments } from './strip-comments.ts';

type FileAccess = {
    read: (rel: string) => string;
    fail: (file: string, what: string, why: string) => void;
};

/** The files an MSW server can be made in. */
const SCRIPT = /\.(?:[cm]?[jt]s|[jt]sx)$/;

/** `onUnhandledFrame: 'error'`, or `onUnhandledRequest`, its name before MSW 3: TypeScript holds the name to the version. */
const FAILS_UNHANDLED = /\bonUnhandled(?:Frame|Request)\s*:\s*['"`]error['"`]/;

const UNHANDLED_EVENT = /^\s*['"`]request:unhandled['"`]/;

/** The list a listener keeps its requests in: `unanswered.push(…)`, `seen.add(…)`. */
const KEPT_IN = /([\w$]+)\.(?:push|add)\(/;

/**
 * Where a suite replaces one of `client.exports`: a `vi.mock`/`vi.doMock` of the
 * module with no factory (which replaces every export) or with one that hands
 * back a property of that name, or a `vi.spyOn` on it. Replacing the module's
 * other exports, around the real request path, is fine.
 */
export function replacedClient(
    source: string,
    client: { module: string; exports: string[] },
): { line: number; name: string }[] {
    const module = RegExp.escape(client.module);
    const found: { line: number; name: string }[] = [];
    const mocks = [...callSites(source, 'vi.mock('), ...callSites(source, 'vi.doMock(')];
    for (const site of mocks) {
        const [target = '', factory = ''] = splitTopLevel(site.args, ',').map((arg) => arg.trim());
        if (!new RegExp(`^['"\`]${module}['"\`]$`).test(target)) continue;
        for (const name of client.exports) {
            // No factory automocks every export; otherwise `name: …`, or the shorthand `{ name }` / `{ …, name }`.
            const own = new RegExp(`(?:^|[^\\w$.])${RegExp.escape(name)}\\s*(?::|,|\\})`);
            if (factory === '' || own.test(factory)) found.push({ line: lineOf(source, site.index), name });
        }
    }
    for (const site of callSites(source, 'vi.spyOn(')) {
        const [, method = ''] = splitTopLevel(site.args, ',').map((arg) => arg.trim());
        const name = client.exports.find((candidate) =>
            new RegExp(`^['"\`]${RegExp.escape(candidate)}['"\`]$`).test(method),
        );
        if (name !== undefined) found.push({ line: lineOf(source, site.index), name });
    }
    return found.sort((a, b) => a.line - b.line);
}

/**
 * Rule 11, in each file that makes an MSW server: it starts the server with `'error'` for a
 * request no handler answers, collects each one from `request:unhandled`, and an `afterEach`
 * throws on what it collected. All three in the file that makes the server, so that one file
 * shows it.
 *
 * @param files Every file in the repo.
 * @returns How many servers it checked.
 */
export function inspectMockServers(files: readonly string[], io: FileAccess): number {
    const { read, fail } = io;
    let servers = 0;

    for (const rel of files.filter((file) => SCRIPT.test(file))) {
        const raw = read(rel);
        if (!raw.includes('msw/node')) continue;
        const source = stripComments(raw);
        const made = source.indexOf('setupServer(');
        if (made === -1 || !/from\s*['"]msw\/node['"]/.test(source)) continue;
        servers++;
        const at = `${rel}:${lineOf(source, made)}`;

        if (!callSites(source, '.listen(').some((site) => FAILS_UNHANDLED.test(site.args))) {
            fail(
                at,
                "starts its MSW server without `onUnhandledFrame: 'error'`",
                "With MSW's default, `warn`, a request no handler answers goes out to the real network, and the test carries on with whatever comes back. Start the server with `server.listen({ onUnhandledFrame: 'error' })` (`onUnhandledRequest` before MSW 3), so the request fails instead.",
            );
        }

        const listener = callSites(source, '.events.on(').find((site) => UNHANDLED_EVENT.test(site.args));
        if (listener === undefined) {
            fail(
                at,
                'collects no `request:unhandled` events from its MSW server',
                "`onUnhandledFrame: 'error'` fails the request, not the test. An app that catches the failure (a `try` that shows a toast, a query that turns it into an error state) carries on, and the test passes without its request ever being answered. Push each `request:unhandled` event's method and path into a list, and throw from `afterEach` when the list is not empty.",
            );
            continue;
        }
        const list = KEPT_IN.exec(listener.args)?.[1];
        const named = list === undefined ? null : new RegExp(`(?<![\\w$])${RegExp.escape(list)}(?![\\w$])`);
        const thrown = callSites(source, 'afterEach(').some(
            (site) => named !== null && named.test(site.args) && /\bthrow\b/.test(site.args),
        );
        if (!thrown) {
            fail(
                `${rel}:${lineOf(source, listener.index)}`,
                list === undefined
                    ? 'its `request:unhandled` listener keeps no list for `afterEach` to throw on'
                    : `no \`afterEach\` throws on \`${list}\`, where its \`request:unhandled\` listener keeps each request`,
                'Collecting the requests no handler answered fails nothing on its own: the test fails only when something throws on them once it has run. Push each one into a list, and in `afterEach` empty the list and throw when it held anything.',
            );
        }
    }

    return servers;
}

/** The 1-based line `index` falls on. */
function lineOf(source: string, index: number): number {
    return source.slice(0, index).split('\n').length;
}
