/**
 * A layered backend's structure: `larry/domain-entry`, `larry/reexport-only` and
 * `larry/connections-in-lib` through ESLint's RuleTester, then the import bans each layer
 * gets, linted as a real project would be. Each refused import has a neighbour that passes:
 * a type across the same line, lib's request plumbing, a domain's own files.
 */
import { after, describe, it, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ESLint, Linter, RuleTester } from 'eslint';
import ts from 'typescript-eslint';

import { larry } from '../src/eslint/index.ts';
import { apiStandards } from '../src/eslint/api/index.ts';
import { fullstackStandards } from '../src/eslint/fullstack/index.ts';
import { architectureRules } from '../src/eslint/rules/architecture.ts';
import { larryPlugin } from '../src/eslint/rules/larry-plugin.ts';
import { statedConfig } from './presets/stated-root.js';

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const tester = new RuleTester({ languageOptions: { parser: ts.parser, sourceType: 'module' } });
const at = (file) => path.join(process.cwd(), file);
const LAYERED = [{ roots: ['src/services'], src: 'src', crossing: 'index', noun: 'domain' }];

tester.run('domain-entry', architectureRules['domain-entry'], {
    valid: [
        { code: "import { updateMedia } from '@/services/media/index.js';", filename: at('src/routes/videos.ts') },
        // A folder import is its index.
        { code: "import { updateMedia } from '../services/media';", filename: at('src/routes/videos.ts') },
        { code: "import { rank } from './media-rank.js';", filename: at('src/services/media/media-crud.ts') },
        { code: "import { getDb } from '@/lib/db.js';", filename: at('src/services/media/media-crud.ts') },
        { code: "export { updateMedia } from './media-crud.js';", filename: at('src/services/media/index.ts') },
        { code: "import express from 'express';", filename: at('src/routes/videos.ts') },
    ].map((entry) => ({ ...entry, options: LAYERED })),
    invalid: [
        {
            code: "import { toResponse } from '@/services/media/media-response.js';",
            filename: at('src/services/collection/collection-crud.ts'),
            errors: [{ messageId: 'deep' }],
        },
        {
            code: "import { toResponse } from '../media/media-response.js';",
            filename: at('src/services/collection/collection-crud.ts'),
            errors: [{ messageId: 'deep' }],
        },
        // A type past the index ties the importer to the file layout as much as a value does.
        {
            code: "import type { Media } from '@/services/media/media-types.js';",
            filename: at('src/routes/videos.ts'),
            errors: [{ messageId: 'deep' }],
        },
        {
            code: "export { toResponse } from '@/services/media/media-response.js';",
            filename: at('src/gateway/socket.ts'),
            errors: [{ messageId: 'deep' }],
        },
        {
            code: "const media = await import('@/services/media/media-crud.js');",
            filename: at('src/index.ts'),
            errors: [{ messageId: 'deep' }],
        },
        {
            code: "import { rank } from './index.js';",
            filename: at('src/services/media/media-crud.ts'),
            errors: [{ messageId: 'ownIndex' }],
        },
        {
            code: "import { rank } from '@/services/media/index.js';",
            filename: at('src/services/media/media-crud.ts'),
            errors: [{ messageId: 'ownIndex' }],
        },
    ].map((entry) => ({ ...entry, options: LAYERED })),
});

tester.run('domain-entry in a worker, and between adapters', architectureRules['domain-entry'], {
    valid: [
        {
            code: "import { getDb } from '@/lib/db.js'; import { sma } from '@/utils/indicators.js';",
            filename: at('worker/src/aggregate/aggregate-run.ts'),
            options: [
                { roots: ['worker/src'], src: 'worker/src', crossing: 'index', noun: 'job', except: ['lib', 'utils'] },
            ],
        },
        {
            code: "import { startAggregate } from './aggregate/index.js';",
            filename: at('worker/src/index.ts'),
            options: [
                { roots: ['worker/src'], src: 'worker/src', crossing: 'index', noun: 'job', except: ['lib', 'utils'] },
            ],
        },
        {
            code: "import { toRow } from './mongo-rows.js';",
            filename: at('packages/adapters/src/mongo/mongo-media.ts'),
            options: [
                { roots: ['packages/adapters/src'], src: 'packages/adapters/src', crossing: 'never', noun: 'adapter' },
            ],
        },
    ],
    invalid: [
        {
            code: "import { bucketOf } from './aggregate/aggregate-buckets.js';",
            filename: at('worker/src/index.ts'),
            options: [
                { roots: ['worker/src'], src: 'worker/src', crossing: 'index', noun: 'job', except: ['lib', 'utils'] },
            ],
            errors: [{ messageId: 'deep' }],
        },
        {
            code: "import { s3 } from '../s3/index.js';",
            filename: at('packages/adapters/src/mongo/mongo-media.ts'),
            options: [
                { roots: ['packages/adapters/src'], src: 'packages/adapters/src', crossing: 'never', noun: 'adapter' },
            ],
            errors: [{ messageId: 'crossing' }],
        },
    ],
});

const CORE = [
    {
        roots: ['packages/core/src/domain', 'packages/core/src/application'],
        src: 'packages/core/src',
        crossing: 'index',
        noun: 'domain',
    },
];
const ADAPTERS = [
    { roots: ['packages/adapters/src'], src: 'packages/adapters/src', crossing: 'never', noun: 'adapter' },
];

tester.run('domain-entry over two roots, and an adapters package entry', architectureRules['domain-entry'], {
    valid: [
        // The domain folder of the same name sits in the other root, so it is reached through its index.
        {
            code: "import { canEdit } from '../../domain/media/index.js';",
            filename: at('packages/core/src/application/media/edit-video.ts'),
            options: CORE,
        },
        {
            code: "import type { VideoStore } from './ports.js';",
            filename: at('packages/core/src/application/media/edit-video.ts'),
            options: CORE,
        },
        {
            code: "export { createMongoVideoStore } from './mongo/video-store.js';",
            filename: at('packages/adapters/src/index.ts'),
            options: ADAPTERS,
        },
        // Which way the core's halves may depend on each other is import-within's to say.
        {
            code: "import { makeEditVideo } from '../../application/media/index.js';",
            filename: at('packages/core/src/domain/media/media-video.ts'),
            options: CORE,
        },
    ],
    invalid: [
        {
            code: "import { canEdit } from '../../domain/media/media-video.js';",
            filename: at('packages/core/src/application/media/edit-video.ts'),
            options: CORE,
            errors: [{ messageId: 'deep' }],
        },
    ],
});

const within = (roots, src) => [{ roots, src, part: 'The domain', why: 'Why.' }];

tester.run('import-within', architectureRules['import-within'], {
    valid: [
        {
            code: "import { slug } from '../../utils/slug.js'; import { ERROR_CODES } from '@app/shared';",
            filename: at('packages/core/src/domain/media/media-video.ts'),
            options: within(['packages/core/src/domain', 'packages/core/src/utils'], 'packages/core/src'),
        },
        {
            code: "import { AppError } from '../errors.js'; import { slug } from '@/utils/slug.js';",
            filename: at('packages/core/src/domain/media/media-video.ts'),
            options: within(['packages/core/src/domain', 'packages/core/src/utils'], 'packages/core/src'),
        },
        // A folder import is the folder itself.
        {
            code: "import { slug } from '../../utils';",
            filename: at('packages/core/src/domain/media/media-video.ts'),
            options: within(['packages/core/src/domain', 'packages/core/src/utils'], 'packages/core/src'),
        },
    ],
    invalid: [
        {
            code: "import type { VideoStore } from '../../application/media/ports.js';",
            filename: at('packages/core/src/domain/media/media-video.ts'),
            options: within(['packages/core/src/domain', 'packages/core/src/utils'], 'packages/core/src'),
            errors: [{ messageId: 'outside' }],
        },
        {
            code: "export * from '@/application/media/index.js';",
            filename: at('packages/core/src/domain/media/index.ts'),
            options: within(['packages/core/src/domain', 'packages/core/src/utils'], 'packages/core/src'),
            errors: [{ messageId: 'outside' }],
        },
        // A sibling whose name starts with an allowed root's is still outside it.
        {
            code: "const store = await import('../../domain-old/store.js');",
            filename: at('packages/core/src/domain/media/media-video.ts'),
            options: within(['packages/core/src/domain'], 'packages/core/src'),
            errors: [{ messageId: 'outside' }],
        },
    ],
});

tester.run('reexport-only', architectureRules['reexport-only'], {
    valid: [
        "export { updateMedia, deleteMedia } from './media-crud.js';\nexport type { Media } from './media-types.js';",
        "export * from './media-crud.js';",
    ],
    invalid: [
        {
            code: "import { updateMedia } from './media-crud.js';\nexport { updateMedia };",
            errors: [{ messageId: 'logic' }, { messageId: 'logic' }],
        },
        { code: 'export const LIMIT = 20;', errors: [{ messageId: 'logic' }] },
        { code: "export { a } from './a.js';\nexport function b() {}", errors: [{ messageId: 'logic' }] },
    ],
});

const CONNECTIONS = [
    {
        constructors: [
            { module: 'ioredis', names: ['default', 'Redis'] },
            { module: 'bullmq', names: ['Queue', 'Worker'] },
            { module: '@aws-sdk/client-s3', names: ['S3Client'] },
        ],
        owner: 'src/lib/',
    },
];

tester.run('connections-in-lib', architectureRules['connections-in-lib'], {
    valid: [
        // Its own class, whatever it is called.
        'class Redis {}\nconst client = new Redis();',
        "import { Redis } from '@/lib/redis.js';\nconst client = new Redis();",
        // A command is not a connection.
        "import { PutObjectCommand } from '@aws-sdk/client-s3';\nconst put = new PutObjectCommand({ Bucket: 'b', Key: 'k' });",
        "import { Job } from 'bullmq';\nconst job = new Job(queue, 'x');",
        "const { Job } = await import('bullmq');\nconst job = new Job(queue, 'x');",
        "const { Redis } = await import('@/lib/redis.js');\nconst client = new Redis();",
    ].map((code) => ({ code, options: CONNECTIONS })),
    invalid: [
        "import Redis from 'ioredis';\nconst client = new Redis(url);",
        "import { Redis as Client } from 'ioredis';\nconst client = new Client(url);",
        "import * as bull from 'bullmq';\nconst queue = new bull.Queue('media');",
        "import { Worker } from 'bullmq';\nconst worker = new Worker('media', run);",
        "import { S3Client } from '@aws-sdk/client-s3';\nconst s3 = new S3Client({});",
        // Loaded on demand is still opened here.
        "const { Redis } = await import('ioredis');\nconst pub = new Redis(url);",
        "const { Redis: Client } = await import('ioredis');\nconst pub = new Client(url);",
        "const bull = await import('bullmq');\nconst queue = new bull.Queue('media');",
    ].map((code) => ({ code, options: CONNECTIONS, errors: [{ messageId: 'connection' }] })),
});

const roots = [];
after(() => roots.forEach((root) => rmSync(root, { recursive: true, force: true })));

const rootWith = (config) => {
    const root = mkdtempSync(path.join(tmpdir(), 'lint-config-architecture-'));
    roots.push(root);
    writeFileSync(path.join(root, 'larry.config.ts'), config);
    return root;
};

const IMPORT_RULES = new Set(['no-restricted-imports', '@typescript-eslint/no-restricted-imports']);

/**
 * The import bans and architecture rules `code` trips at `file`, by line: the rules ESLint
 * resolves for that file, run alone, since the rest are typed and want the file on disk.
 */
const lint = async (config, root, file, code) => {
    const eslint = new ESLint({ overrideConfigFile: true, baseConfig: config, cwd: root });
    const resolved = await eslint.calculateConfigForFile(`${root}/${file}`);
    const rules = Object.fromEntries(
        Object.entries(resolved.rules).filter(([id]) => IMPORT_RULES.has(id) || id.startsWith('larry/')),
    );
    const linter = new Linter({ cwd: root });
    const messages = linter.verify(
        code,
        {
            files: ['**/*.ts'],
            plugins: { 'larry': larryPlugin, '@typescript-eslint': ts.plugin },
            languageOptions: { parser: ts.parser, sourceType: 'module' },
            rules,
        },
        `${root}/${file}`,
    );
    assert.equal(
        messages.find(({ fatal }) => fatal === true),
        undefined,
    );
    return messages.map(({ line, ruleId }) => `${line} ${ruleId}`);
};

const apiRoot = rootWith(statedConfig('api'));
const api = larry({ preset: 'api', rootDir: apiRoot, standards: apiStandards() });
const TS_IMPORTS = '@typescript-eslint/no-restricted-imports';

test('transport takes lib’s request plumbing and nothing else, and never a driver’s value', async () => {
    const code = [
        "import { config } from '@/lib/config.js';",
        "import { send } from '@/lib/send.js';",
        "import { AppError } from '@/lib/app-error.js';",
        "import { getObjectStream } from '@/lib/storage.js';",
        "import { getRedis } from '../lib/redis.js';",
        "import type { StoredObject } from '@/lib/storage.js';",
        "import { ObjectId } from 'mongodb';",
        "import type { Filter } from 'mongodb';",
        "import { updateMedia } from '@/services/media/index.js';",
    ].join('\n');
    assert.deepEqual(await lint(api, apiRoot, 'src/routes/videos.ts', code), [
        `4 ${TS_IMPORTS}`,
        `5 ${TS_IMPORTS}`,
        `7 ${TS_IMPORTS}`,
    ]);
    assert.deepEqual(await lint(api, apiRoot, 'src/middleware/auth.ts', code), [
        `4 ${TS_IMPORTS}`,
        `5 ${TS_IMPORTS}`,
        `7 ${TS_IMPORTS}`,
    ]);
    // The gateway keeps its own ban: AppError is HTTP's.
    assert.deepEqual(await lint(api, apiRoot, 'src/gateway/socket.ts', code), [
        `3 ${TS_IMPORTS}`,
        `4 ${TS_IMPORTS}`,
        `5 ${TS_IMPORTS}`,
        `7 ${TS_IMPORTS}`,
    ]);
});

test('nothing imports upwards, and a service never sees Express, not even a type', async () => {
    const service = [
        "import { emitNotification } from '@/gateway/socket.js';",
        "import type { AuthRequest } from '@/middleware/auth.js';",
        "import type { Request } from 'express';",
        "import { getDb } from '@/lib/db.js';",
    ].join('\n');
    assert.deepEqual(await lint(api, apiRoot, 'src/services/social/notification.ts', service), [
        `1 ${TS_IMPORTS}`,
        `3 ${TS_IMPORTS}`,
    ]);
    const lib = [
        "import { requireAuth } from '@/middleware/auth.js';",
        "import type { AuthRequest } from '@/middleware/auth.js';",
    ];
    assert.deepEqual(await lint(api, apiRoot, 'src/lib/rate-limiters.ts', lib.join('\n')), [`1 ${TS_IMPORTS}`]);
    const utils = [
        "import { getDb } from '@/lib/db.js';",
        "import type { Db } from '@/lib/db.js';",
        "import { rank } from '@/services/media/index.js';",
        "import { sortTrades } from '@/utils/portfolio-replay.js';",
    ];
    assert.deepEqual(await lint(api, apiRoot, 'src/utils/dividends.ts', utils.join('\n')), [
        `1 ${TS_IMPORTS}`,
        `3 ${TS_IMPORTS}`,
    ]);
});

test('a domain is reached through its index, its index only re-exports, and connections open in lib', async () => {
    const route = "import { toResponse } from '@/services/media/media-response.js';";
    assert.deepEqual(await lint(api, apiRoot, 'src/routes/videos.ts', route), ['1 larry/domain-entry']);
    const index = "import { a } from './media-crud.js';\nexport const b = a;";
    assert.deepEqual(await lint(api, apiRoot, 'src/services/media/index.ts', index), [
        '1 larry/reexport-only',
        '2 larry/reexport-only',
    ]);
    const open = "import { Redis } from 'ioredis';\nexport const sub = new Redis('redis://x');";
    assert.deepEqual(await lint(api, apiRoot, 'src/gateway/market-feed.ts', open), [
        `1 ${TS_IMPORTS}`,
        '2 larry/connections-in-lib',
    ]);
    assert.deepEqual(await lint(api, apiRoot, 'src/lib/redis.ts', open), []);
    assert.deepEqual(await lint(api, apiRoot, 'src/index.ts', open), []);
    // A suite builds what it needs.
    assert.deepEqual(await lint(api, apiRoot, 'src/services/__tests__/feed.test.ts', open), []);
});

test('a full-stack project gets the layers in its api and the jobs in its worker, unless it is hexagonal', async () => {
    const root = rootWith(statedConfig('fullstack'));
    const config = larry({ preset: 'fullstack', rootDir: root, standards: fullstackStandards() });
    const service = "import { emitNotification } from '@/gateway/socket.js';";
    assert.deepEqual(await lint(config, root, 'api/src/services/social/notification.ts', service), [`1 ${TS_IMPORTS}`]);
    const job = "import { bucketOf } from './aggregate/aggregate-buckets.js';";
    assert.deepEqual(await lint(config, root, 'worker/src/index.ts', job), ['1 larry/domain-entry']);
    assert.deepEqual(
        await lint(config, root, 'worker/src/organize/organize-run.ts', "import { getDb } from '@/lib/db.js';"),
        [],
    );
    const open = "import { Queue } from 'bullmq';\nexport const queue = new Queue('media');";
    assert.deepEqual(await lint(config, root, 'worker/src/organize/organize-run.ts', open), [
        '2 larry/connections-in-lib',
    ]);
    const pure = "import { getDb } from '@/lib/db.js';";
    assert.deepEqual(await lint(config, root, 'worker/src/utils/buckets.ts', pure), [`1 ${TS_IMPORTS}`]);

    const hexRoot = rootWith(statedConfig('fullstack', { architecture: 'hexagonal' }));
    const hex = larry({ preset: 'fullstack', rootDir: hexRoot, standards: fullstackStandards() });
    assert.deepEqual(await lint(hex, hexRoot, 'worker/src/index.ts', job), []);
});
