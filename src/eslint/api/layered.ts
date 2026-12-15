/**
 * A layered backend's import rules: which layer may load which, and how a domain is reached.
 * Entry (`src/index.ts`) → transport (routes, middleware, gateway) → services → lib → utils.
 * Each block names the whole list of bans its files get, so it is appended after the blocks
 * it replaces: `no-restricted-imports` is last-match-wins.
 */
import type { ApiLayout } from '../presets.ts';
import { layeredImports, type RestrictedPath } from '../rules/layering.ts';
import { NOT_TESTS } from './areas.ts';
import { wsGatewayBannedImports } from './ws.ts';

type Pattern = { regex: string; message: string };

/** What any layer may take from lib: the modules about handling a request, not about the data. */
const PLUMBING = ['config', 'logger', 'metrics', 'app-error', 'send', 'rate-limiters', 'token-bucket', 'push'];

const TRANSPORT = ['routes', 'middleware', 'gateway'];

const transportDrivers: Pattern = {
    regex: '^(?:mongodb|ioredis|bullmq|@aws-sdk/.+)$',
    message:
        'Transport never talks to a database, a cache, the queue or storage: its service does, through lib/. A route that builds an ObjectId changes when the database does; pass the id on as a string and let the service parse it. A type may cross with `import type`.',
};

/** The constructors that open a connection. MongoClient and pg are refused outside lib/db.ts already. */
const CONNECTIONS = [
    { module: 'ioredis', names: ['default', 'Redis', 'Cluster'] },
    { module: 'bullmq', names: ['Queue', 'Worker', 'QueueEvents', 'FlowProducer'] },
    { module: '@aws-sdk/client-s3', names: ['S3Client'] },
];

const transportLib: Pattern = {
    regex: `^(?:@/|(?:\\.{1,2}/)+)lib/(?!(?:${PLUMBING.join('|')})(?:\\.[cm]?[jt]s)?$)`,
    message: `Transport takes only lib's request plumbing (${PLUMBING.join(', ')}). The database, storage, the queue, a cache and outside APIs are about the data, so a service reaches them: a route that streams a file asks the service for the stream. A type may cross with \`import type\`.`,
};

/** A service never sees Express or a socket, its types included: it must run from a worker or a test as a plain function. */
const servicesFrameworks: RestrictedPath[] = ['express', 'socket.io'].map((name) => ({
    name,
    message: `A service never sees \`${name}\`, not even a type: it takes plain values and returns plain values, so a worker or a test can call it. Read what it needs off the request in the route, and pass that in.`,
}));

/** @param paths The modules every file of the service is banned, drivers included. */
export const layeredApiAreas = (
    layout: Pick<ApiLayout, 'src' | 'routes' | 'gateway'>,
    paths: RestrictedPath[],
): object[] => {
    const services = `${layout.src}/services`;
    const middleware = `${layout.src}/middleware`;
    return [
        ...processBlocks(layout.src, paths),
        domainEntry(layout.src, services, 'domain'),
        { files: [`${services}/*/index.ts`], rules: { 'larry/reexport-only': 'error' } },
        {
            files: [`${services}/**/*.ts`],
            ignores: NOT_TESTS,
            rules: layeredImports([...paths, ...servicesFrameworks], [], [servicesUpward]),
        },
        {
            files: [`${layout.routes}/**/*.ts`, `${middleware}/**/*.ts`],
            ignores: NOT_TESTS,
            rules: layeredImports(paths, [], [transportLib, transportDrivers]),
        },
        {
            files: [`${layout.gateway}/**/*.ts`],
            ignores: NOT_TESTS,
            rules: layeredImports([...paths, ...wsGatewayBannedImports], [], [transportLib, transportDrivers]),
        },
    ];
};

/** A worker or an ingestor: each folder of its `src/` but lib and utils is a job, reached through its index. */
export const layeredProcessAreas = (dir: string, paths: RestrictedPath[]): object[] => [
    ...processBlocks(`${dir}/src`, paths),
    domainEntry(`${dir}/src`, `${dir}/src`, 'job', ['lib', 'utils', '__tests__']),
];

/** `@/<folder>/…` or a relative path into `<folder>/`. */
const into = (folders: string[]): string => `^(?:@/|(?:\\.{1,2}/)+)(?:${folders.join('|')})(?:/|$)`;

const upward = (layer: string, folders: string[], instead: string): Pattern => ({
    regex: into(folders),
    message: `${layer} never imports ${folders.map((folder) => `${folder}/`).join(', ')}: a layer calls only the layers below it, and an upward import is how an import cycle starts, where a module can be read before it has finished loading, as \`undefined\`. ${instead} A type may cross with \`import type\`.`,
});

const servicesUpward = upward(
    'A service',
    TRANSPORT,
    'To push to a socket, call lib/push.ts, which the gateway registers its send function with at startup.',
);
const utilsUpward = upward(
    'utils/',
    ['lib', 'services', ...TRANSPORT],
    'utils/ is pure functions: input in, output out. Move a function that needs a client to lib/, or one with a business rule to its service.',
);

/** A process's `src/`: its `lib/` and its entry file open connections, and its `utils/` stays pure. */
const processBlocks = (src: string, paths: RestrictedPath[]): object[] => [
    {
        files: [`${src}/**/*.ts`],
        ignores: [...NOT_TESTS, `${src}/lib/**`, `${src}/index.ts`],
        rules: { 'larry/connections-in-lib': ['error', { constructors: CONNECTIONS, owner: `${src}/lib/` }] },
    },
    { files: [`${src}/utils/**/*.ts`], ignores: NOT_TESTS, rules: layeredImports(paths, [], [utilsUpward]) },
];

const domainEntry = (src: string, root: string, noun: string, except: string[] = []): object => ({
    files: [`${src}/**/*.ts`],
    ignores: NOT_TESTS,
    rules: {
        'larry/domain-entry': ['error', { roots: [root], src, crossing: 'index', noun, except }],
    },
});
