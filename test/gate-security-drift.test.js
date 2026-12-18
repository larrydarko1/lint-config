import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { inspectSecurityDrift } from '../src/gates/security-drift.ts';

/** A temp repo holding exactly the files a case needs. */
const tree = (t, files) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-gate-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    for (const [rel, body] of Object.entries(files)) {
        fs.mkdirSync(path.join(root, path.dirname(rel)), { recursive: true });
        fs.writeFileSync(path.join(root, rel), body);
    }
    return root;
};

// ─── Fixtures: a repo that passes every rule ─────────────────────────────────

const ENTRY = `import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { config } from '@/lib/config.js';

const app = express();

app.set('trust proxy', config.trustProxyHops);

app.use(
    helmet({
        contentSecurityPolicy: {
            directives: {
                defaultSrc: ["'self'"],
                scriptSrc: ["'self'"],
                styleSrc: ["'self'", "'unsafe-inline'"],
                objectSrc: ["'none'"],
                frameAncestors: ["'none'"],
            },
        },
        frameguard: { action: 'deny' },
        referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
        noSniff: true,
        strictTransportSecurity: {
            maxAge: 31536000,
            includeSubDomains: true,
            preload: false,
        },
    }),
);
app.use((req, res, next) => {
    res.setHeader('Permissions-Policy', 'camera=(), microphone=()');
    next();
});
app.use(cors({ origin: config.corsOrigin, credentials: true }));
app.use(express.json({ limit: '10mb' }));

app.use('/api/auth', authRouter);
app.use('/api/media', requireAuth, mediaRouter);

const server = app.listen(config.port);
server.headersTimeout = 60_000;
server.requestTimeout = 5 * 60_000;
`;

const CONFIG = `import argon2 from 'argon2';
import { z } from 'zod';

const Env = z.object({
    TRUST_PROXY_HOPS: z.coerce.number().int().nonnegative().default(1),
});

export const config = {
    trustProxyHops: parsed.TRUST_PROXY_HOPS,
    passwordResetTokenExpiry: 60 * 60 * 1000,
    argon2: {
        type: argon2.argon2id,
        memoryCost: 64 * 1024,
        timeCost: 3,
        parallelism: 4,
    },
} as const;
`;

const ENV = `export const DEV_PLACEHOLDERS = ['dev_secret', 'change', 'replace-me', 'your-'];

export const requiredSecret = (min: number) =>
    z.string().min(min).refine((v) => !isProd() || !DEV_PLACEHOLDERS.some((p) => v.includes(p)));
`;

const COOKIE = `const REFRESH_COOKIE_PATH = '/api/auth';

function setRefreshCookie(res: Response, token: string): void {
    res.cookie('refresh', token, {
        httpOnly: true,
        secure: config.isProd,
        sameSite: 'strict',
        path: REFRESH_COOKIE_PATH,
    });
}
`;

const TOKENS = `import crypto from 'node:crypto';
import argon2 from 'argon2';

const DUMMY_HASH = '$argon2id$v=19$m=65536,t=3,p=4$c29tZXNhbHQ$aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

export async function issueRefreshToken(userId: string, opts: { expiresAt: Date }): Promise<string> {
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    await tokens.insertOne({ userId, tokenHash, expiresAt: opts.expiresAt });
    return rawToken;
}

export async function loginUser(email: string, password: string): Promise<Session> {
    const emailIndex = emailBlindIndex(email);
    await assertLoginAllowed(emailIndex);

    const user = await users.findOne({ emailIndex });
    const ok = await argon2.verify(user?.passwordHash ?? DUMMY_HASH, password);
    if (user === null || !ok) {
        await recordLoginFailure(emailIndex);
        throw new AppError(401, 'INVALID_CREDENTIALS');
    }
    await clearLoginFailures(emailIndex);
    return session(user);
}

export async function rotateRefreshToken(rawToken: string): Promise<Session> {
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const record = await tokens.findOneAndUpdate(
        { tokenHash, usedAt: { $exists: false } },
        { $set: { usedAt: new Date() } },
    );
    if (record === null) {
        const used = await tokens.findOne({ tokenHash });
        await tokens.deleteMany({ familyId: used?.familyId });
        throw new AppError(401, 'TOKEN_REUSE');
    }
    return issueRefreshToken(record.userId, { expiresAt: record.expiresAt });
}
`;

const THROTTLE = `export async function assertLoginAllowed(key: string): Promise<void> {
    try {
        const count = await redis.get(\`login:\${key}\`);
        if (Number(count) > 10) throw new AppError(429, 'TOO_MANY_ATTEMPTS');
    } catch (error) {
        logger.warn({ error }, 'login throttle unavailable — allowing');
    }
}

export async function recordLoginFailure(key: string): Promise<number> {
    try {
        return await redis.incr(\`login:\${key}\`);
    } catch (error) {
        logger.warn({ error }, 'login throttle unavailable');
        return 0;
    }
}

export async function clearLoginFailures(key: string): Promise<void> {
    try {
        await redis.del(\`login:\${key}\`);
    } catch (error) {
        logger.warn({ error }, 'login throttle unavailable');
    }
}
`;

const SCHEMAS = `export const passwordSchema = z.string().superRefine((value, ctx) => {
    if (value.length < 8) ctx.addIssue({ message: 'too short' });
    if (value.length > 128) ctx.addIssue({ message: 'too long' });
    if (!/[A-Z]/.test(value)) ctx.addIssue({ message: 'needs an uppercase letter' });
    if (!/[a-z]/.test(value)) ctx.addIssue({ message: 'needs a lowercase letter' });
    if (!/[0-9]/.test(value)) ctx.addIssue({ message: 'needs a digit' });
    if (!/[^A-Za-z0-9]/.test(value)) ctx.addIssue({ message: 'needs a symbol' });
});
`;

const SANITIZER = `const POLLUTION_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function sanitizeRequest(req: Request, _res: Response, next: NextFunction): void {
    const sent = req.body;
    req.body = stripUnsafeKeys(req.body);
    stripUnsafeKeysInPlace(req.query);
    if (droppedKeys(sent, req.body).length > 0) {
        next(new AppError(422, 'VALIDATION_FAILED', 'Request carried an operator key', { securityEvent: true }));
        return;
    }
    next();
}

function isUnsafeKey(key: string): boolean {
    return key.startsWith('$') || key.includes('.') || POLLUTION_KEYS.has(key);
}
`;

const SERVICE = `import { assertLoginAllowed } from '@/services/auth/login-throttle.js';

export async function startTotp(userId: string): Promise<void> {
    const throttleKey = \`2fa:\${userId}\`;
    await assertLoginAllowed(throttleKey);
}
`;

const HELPERS = `export function escapeHtml(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#x27;');
}

export function escapeRegex(value: string): string {
    return value.replace(/[.*+?^\${}()|[\\]\\\\]/g, '\\\\$&');
}
`;

const RESET = `export async function forgotPassword(email: string): Promise<void> {
    const rawToken = crypto.randomBytes(32).toString('hex');
    await resets.insertOne({ tokenHash: crypto.createHash('sha256').update(rawToken).digest('hex') });
}

export async function resetPassword(token: string, password: string): Promise<void> {
    await resets.deleteOne({ tokenHash: sha256(token) });
    await revokeAllUserTokens(userId);
}
`;

const NGINX = `server {
    location / {
        add_header X-Frame-Options DENY;
        add_header X-Content-Type-Options nosniff;
        add_header Referrer-Policy strict-origin-when-cross-origin;
        add_header Permissions-Policy "camera=()";
        add_header Content-Security-Policy "default-src 'self'; script-src 'self'";
        add_header Strict-Transport-Security "max-age=31536000; includeSubDomains";
    }

    location /api/ {
        add_header X-Frame-Options DENY;
        add_header X-Content-Type-Options nosniff;
        add_header Referrer-Policy strict-origin-when-cross-origin;
        add_header Permissions-Policy "camera=()";
        add_header Content-Security-Policy "default-src 'self'; script-src 'self'";
        add_header Strict-Transport-Security "max-age=31536000; includeSubDomains";
        proxy_pass http://api:3001;
    }
}
`;

const TLS_OPTION = `apiVersion: traefik.io/v1alpha1
kind: TLSOption
metadata:
  name: app-tls
spec:
  minVersion: VersionTLS12
`;

const INGRESS = `apiVersion: traefik.io/v1alpha1
kind: IngressRoute
spec:
  tls:
    options:
      name: app-tls
`;

const LOGOS = `const SVG_SANDBOX = "default-src 'none'; sandbox";

const params = z.object({
    exchange: z.string().regex(/^[a-z]{2,10}$/),
    file: z.string().regex(/^[a-z0-9-]+\\.svg$/),
});

router.get('/:exchange/:file', (req, res) => {
    if (!isSameOrigin(req)) return res.status(403).end();
    res.setHeader('Content-Security-Policy', SVG_SANDBOX);
    res.sendFile(name, { root: config.logos.dir, dotfiles: 'deny' });
});
`;

const FILES = {
    'api/src/index.ts': ENTRY,
    'api/src/lib/config.ts': CONFIG,
    'api/src/lib/schemas.ts': SCHEMAS,
    'api/src/lib/helpers.ts': HELPERS,
    'api/src/middleware/sanitizer.ts': SANITIZER,
    'api/src/routes/identity/auth.ts': COOKIE,
    'api/src/services/auth/auth-tokens.ts': TOKENS,
    'api/src/services/auth/auth-totp.ts': SERVICE,
    'api/src/services/auth/auth-verification.ts': RESET,
    'api/src/services/auth/login-throttle.ts': THROTTLE,
    'packages/shared/src/config/env.ts': ENV,
    'docker/nginx.conf': NGINX,
    'k8s/traefik/tls-option.yaml': TLS_OPTION,
    'k8s/traefik/ingress.yaml': INGRESS,
};

const good = (overrides = {}) => ({ ...FILES, ...overrides });

const OPTIONS = {
    database: 'mongo',
    entry: 'api/src/index.ts',
    config: 'api/src/lib/config.ts',
    envModule: 'packages/shared/src/config/env.ts',
    backendDirs: ['api/src'],
    auth: {
        cookieFile: 'api/src/routes/identity/auth.ts',
        tokensFile: 'api/src/services/auth/auth-tokens.ts',
        throttleFile: 'api/src/services/auth/login-throttle.ts',
        schemasFile: 'api/src/lib/schemas.ts',
        sanitizer: { file: 'api/src/middleware/sanitizer.ts', fn: 'sanitizeRequest' },
        escapeHtmlFile: 'api/src/lib/helpers.ts',
        passwordReset: { file: 'api/src/services/auth/auth-verification.ts', ttlKey: 'passwordResetTokenExpiry' },
    },
    nginx: 'docker/nginx.conf',
    traefik: { tlsOption: 'k8s/traefik/tls-option.yaml', ingress: 'k8s/traefik/ingress.yaml', optionName: 'app-tls' },
};

const run = (root, overrides = {}) => inspectSecurityDrift({ root, ...OPTIONS, ...overrides });
const whats = (root, overrides) => run(root, overrides).problems.map((p) => p.what);

// ─── The baseline ────────────────────────────────────────────────────────────

test('a repo that satisfies every rule reports nothing', (t) => {
    const root = tree(t, good());
    assert.deepEqual(whats(root), []);
});

test('the counts say how much was looked at', (t) => {
    const root = tree(t, good());
    const { counts } = run(root);
    assert.equal(counts.locations, 2);
    assert.equal(counts.throttleCalls, 4);
    assert.ok(counts.backend > 5);
});

// ─── Anchors ─────────────────────────────────────────────────────────────────

test('a missing anchor file stops the gate rather than passing its rules', (t) => {
    const files = good();
    delete files['api/src/services/auth/login-throttle.ts'];
    const root = tree(t, files);
    const problems = run(root).problems;
    assert.equal(problems.length, 1);
    assert.match(problems[0].what, /not found/);
});

test('an anchor whose landmark was renamed stops the gate', (t) => {
    const root = tree(
        t,
        good({ 'api/src/services/auth/auth-tokens.ts': TOKENS.replaceAll('DUMMY_HASH', 'PLACEHOLDER_HASH') }),
    );
    const problems = run(root).problems;
    assert.ok(problems.every((p) => /missing landmark/.test(p.what)));
    assert.match(problems[0].what, /DUMMY_HASH/);
});

test('an anchor stop reports once, not once per rule that would have failed', (t) => {
    const files = good();
    delete files['api/src/index.ts'];
    const root = tree(t, files);
    assert.equal(run(root).problems.length, 1);
});

test('optional groups add no anchors when they are not configured', (t) => {
    const files = good();
    delete files['docker/nginx.conf'];
    delete files['k8s/traefik/tls-option.yaml'];
    delete files['k8s/traefik/ingress.yaml'];
    delete files['api/src/lib/helpers.ts'];
    delete files['api/src/services/auth/auth-verification.ts'];
    const root = tree(t, files);
    const problems = inspectSecurityDrift({
        root,
        ...OPTIONS,
        nginx: undefined,
        traefik: undefined,
        auth: { ...OPTIONS.auth, escapeHtmlFile: undefined, passwordReset: undefined },
    }).problems;
    assert.deepEqual(
        problems.map((p) => p.what),
        [],
    );
});

// ─── 1. JWT ──────────────────────────────────────────────────────────────────

test('jwt.verify without algorithms is reported', (t) => {
    const root = tree(t, good({ 'api/src/lib/jwt.ts': 'jwt.verify(token, secret);' }));
    assert.deepEqual(whats(root), ['calls jwt.verify() without pinning `algorithms`']);
});

test('jwt.verify with algorithms passes, nested objects and all', (t) => {
    const root = tree(
        t,
        good({ 'api/src/lib/jwt.ts': "jwt.verify(token, secret, { algorithms: ['HS256'], audience: { a: 1 } });" }),
    );
    assert.deepEqual(whats(root), []);
});

test('jwt.sign without expiresIn is reported', (t) => {
    const root = tree(t, good({ 'api/src/lib/jwt.ts': 'jwt.sign(payload, secret);' }));
    assert.deepEqual(whats(root), ['calls jwt.sign() without `expiresIn`']);
});

test('a jwt.verify inside a comment is not a call', (t) => {
    const root = tree(
        t,
        good({
            'api/src/lib/jwt.ts':
                '// jwt.verify(token, secret) would be unpinned\njwt.verify(t, s, { algorithms: ["HS256"] });',
        }),
    );
    assert.deepEqual(whats(root), []);
});

test('a jwt call in a test file is not scanned', (t) => {
    const root = tree(t, good({ 'api/src/__tests__/jwt.test.ts': 'jwt.verify(token, secret);' }));
    assert.deepEqual(whats(root), []);
});

// ─── 2. CORS ─────────────────────────────────────────────────────────────────

test('a wildcard CORS origin is reported', (t) => {
    const root = tree(t, good({ 'api/src/index.ts': ENTRY.replace('origin: config.corsOrigin', "origin: '*'") }));
    assert.deepEqual(whats(root), ['does not set the CORS origin from config']);
});

test('a hardcoded CORS origin is reported', (t) => {
    const root = tree(
        t,
        good({ 'api/src/index.ts': ENTRY.replace('origin: config.corsOrigin', "origin: 'https://app.example.com'") }),
    );
    assert.deepEqual(whats(root), ['does not set the CORS origin from config']);
});

// ─── 3. CSP ──────────────────────────────────────────────────────────────────

test('an unlocked objectSrc is reported by name', (t) => {
    const root = tree(t, good({ 'api/src/index.ts': ENTRY.replace('objectSrc: ["\'none\'"],', '') }));
    assert.deepEqual(whats(root), ['helmet CSP does not lock objectSrc']);
});

test('unsafe-inline on script-src is reported', (t) => {
    const root = tree(
        t,
        good({
            'api/src/index.ts': ENTRY.replace(
                'scriptSrc: ["\'self\'"]',
                'scriptSrc: ["\'self\'", "\'unsafe-inline\'"]',
            ),
        }),
    );
    assert.deepEqual(whats(root), ['helmet CSP `script-src` allows unsafe-inline or unsafe-eval']);
});

test('unsafe-inline on style-src is the documented exception and passes', (t) => {
    const root = tree(t, good());
    assert.deepEqual(whats(root), []);
});

// ─── 4. HSTS ─────────────────────────────────────────────────────────────────

test('an HSTS max-age under a year is reported', (t) => {
    const root = tree(t, good({ 'api/src/index.ts': ENTRY.replace('maxAge: 31536000', 'maxAge: 86400') }));
    assert.match(whats(root)[0], /max-age=86400/);
});

test('a max-age written with numeric separators is read correctly', (t) => {
    const root = tree(t, good({ 'api/src/index.ts': ENTRY.replace('maxAge: 31536000', 'maxAge: 31_536_000') }));
    assert.deepEqual(whats(root), []);
});

test('a cookie max-age earlier in the file does not become the HSTS answer', (t) => {
    const withCookie = ENTRY.replace(
        'const app = express();',
        'const app = express();\napp.use(session({ cookie: { maxAge: 900 } }));',
    );
    const root = tree(t, good({ 'api/src/index.ts': withCookie }));
    assert.deepEqual(whats(root), []);
});

test('a lowered HSTS max-age is still caught with a cookie max-age above it', (t) => {
    const withCookie = ENTRY.replace(
        'const app = express();',
        'const app = express();\napp.use(session({ cookie: { maxAge: 31536000 } }));',
    ).replace('maxAge: 31536000,\n            includeSubDomains', 'maxAge: 600,\n            includeSubDomains');
    const root = tree(t, good({ 'api/src/index.ts': withCookie }));
    assert.match(whats(root)[0], /max-age=600/);
});

test('HSTS without includeSubDomains is reported', (t) => {
    const root = tree(t, good({ 'api/src/index.ts': ENTRY.replace('includeSubDomains: true,', '') }));
    assert.match(whats(root)[0], /includeSubDomains/);
});

test('an omitted preload key is reported', (t) => {
    const root = tree(t, good({ 'api/src/index.ts': ENTRY.replace('preload: false,', '') }));
    assert.deepEqual(whats(root), ['helmet HSTS leaves `preload` to the library default']);
});

test('preload: true is a recorded decision and passes', (t) => {
    const root = tree(t, good({ 'api/src/index.ts': ENTRY.replace('preload: false,', 'preload: true,') }));
    assert.deepEqual(whats(root), []);
});

test('a nested object inside the HSTS block does not truncate the read', (t) => {
    const nested = ENTRY.replace('preload: false,', 'preload: false,\n            reportTo: { group: "hsts" },');
    const root = tree(t, good({ 'api/src/index.ts': nested }));
    assert.deepEqual(whats(root), []);
});

test('a missing Permissions-Policy is reported', (t) => {
    const root = tree(t, good({ 'api/src/index.ts': ENTRY.replace(/'Permissions-Policy'[^)]*\)/, "'X-Other', '1')") }));
    assert.deepEqual(whats(root), ['sends no Permissions-Policy header']);
});

// ─── 5. The three fixed headers ──────────────────────────────────────────────

test('a missing frameguard is reported', (t) => {
    const root = tree(t, good({ 'api/src/index.ts': ENTRY.replace("frameguard: { action: 'deny' },", '') }));
    assert.match(whats(root)[0], /frameguard/);
});

test('a permissive referrer policy is reported', (t) => {
    const root = tree(t, good({ 'api/src/index.ts': ENTRY.replace('strict-origin-when-cross-origin', 'unsafe-url') }));
    assert.match(whats(root)[0], /referrerPolicy/);
});

// ─── 6. trust proxy ──────────────────────────────────────────────────────────

test('trust proxy set to true is reported', (t) => {
    const root = tree(t, good({ 'api/src/index.ts': ENTRY.replace('config.trustProxyHops', 'true') }));
    assert.match(whats(root)[0], /sets `trust proxy` to `true`/);
});

test('trust proxy set to a bare number is reported — it must come from config', (t) => {
    const root = tree(t, good({ 'api/src/index.ts': ENTRY.replace('config.trustProxyHops', '1') }));
    assert.match(whats(root)[0], /sets `trust proxy` to `1`/);
});

test('an unvalidated TRUST_PROXY_HOPS is reported', (t) => {
    const root = tree(
        t,
        good({ 'api/src/lib/config.ts': CONFIG.replace('z.coerce.number().int().nonnegative()', 'z.string()') }),
    );
    assert.deepEqual(whats(root), ['does not validate TRUST_PROXY_HOPS as a non-negative integer']);
});

// ─── 7. Body size ────────────────────────────────────────────────────────────

test('an uncapped express.json() is reported', (t) => {
    const root = tree(
        t,
        good({ 'api/src/index.ts': ENTRY.replace("express.json({ limit: '10mb' })", 'express.json()') }),
    );
    assert.match(whats(root)[0], /passes no `limit`/);
});

test('a body cap above 10 MB is reported', (t) => {
    const root = tree(t, good({ 'api/src/index.ts': ENTRY.replace("'10mb'", "'50mb'") }));
    assert.match(whats(root)[0], /50mb/);
});

test('a cap written in kb is understood', (t) => {
    const root = tree(t, good({ 'api/src/index.ts': ENTRY.replace("'10mb'", "'512kb'") }));
    assert.deepEqual(whats(root), []);
});

// ─── 8. Timeouts ─────────────────────────────────────────────────────────────

test('an unset headersTimeout is reported', (t) => {
    const root = tree(t, good({ 'api/src/index.ts': ENTRY.replace('server.headersTimeout = 60_000;', '') }));
    assert.match(whats(root)[0], /does not set server.headersTimeout/);
});

test('a headersTimeout over a minute is reported', (t) => {
    const root = tree(
        t,
        good({
            'api/src/index.ts': ENTRY.replace('server.headersTimeout = 60_000;', 'server.headersTimeout = 300_000;'),
        }),
    );
    assert.match(whats(root)[0], /300000 ms/);
});

test('a requestTimeout of zero is reported', (t) => {
    const root = tree(
        t,
        good({
            'api/src/index.ts': ENTRY.replace('server.requestTimeout = 5 * 60_000;', 'server.requestTimeout = 0;'),
        }),
    );
    assert.deepEqual(whats(root), ['sets server.requestTimeout to 0']);
});

test('a requestTimeout written as a product is evaluated, not read as its first number', (t) => {
    const root = tree(t, good());
    assert.deepEqual(whats(root), []);
});

// ─── 9. Argon2 ───────────────────────────────────────────────────────────────

test('a dummy hash computed with other parameters is reported', (t) => {
    const root = tree(
        t,
        good({ 'api/src/services/auth/auth-tokens.ts': TOKENS.replace('m=65536,t=3,p=4', 'm=19456,t=2,p=1') }),
    );
    assert.match(whats(root)[0], /DUMMY_HASH is m=19456,t=2,p=1 but config is m=65536,t=3,p=4/);
});

test('the same parameters written in another order still match', (t) => {
    const root = tree(
        t,
        good({ 'api/src/services/auth/auth-tokens.ts': TOKENS.replace('m=65536,t=3,p=4', 'p=4,m=65536,t=3') }),
    );
    assert.deepEqual(whats(root), []);
});

test('parameters lowered in BOTH places are reported against the OWASP floor', (t) => {
    const root = tree(
        t,
        good({
            'api/src/lib/config.ts': CONFIG.replace('memoryCost: 64 * 1024', 'memoryCost: 4 * 1024').replace(
                'timeCost: 3',
                'timeCost: 1',
            ),
            'api/src/services/auth/auth-tokens.ts': TOKENS.replace('m=65536,t=3,p=4', 'm=4096,t=1,p=4'),
        }),
    );
    assert.deepEqual(whats(root), ['Argon2 is configured below the OWASP floor (memoryCost 4096, timeCost 1)']);
});

test('parameters raised above the floor pass', (t) => {
    const root = tree(
        t,
        good({
            'api/src/lib/config.ts': CONFIG.replace('memoryCost: 64 * 1024', 'memoryCost: 128 * 1024'),
            'api/src/services/auth/auth-tokens.ts': TOKENS.replace('m=65536,', 'm=131072,'),
        }),
    );
    assert.deepEqual(whats(root), []);
});

// ─── 10. Password schema ─────────────────────────────────────────────────────

test('a password schema missing a character class is reported by name', (t) => {
    const root = tree(
        t,
        good({
            'api/src/lib/schemas.ts': SCHEMAS.replace(
                "if (!/[^A-Za-z0-9]/.test(value)) ctx.addIssue({ message: 'needs a symbol' });",
                '',
            ),
        }),
    );
    assert.match(whats(root)[0], /a special character/);
});

test('a password schema with no maximum is reported', (t) => {
    const root = tree(
        t,
        good({ 'api/src/lib/schemas.ts': SCHEMAS.replace('value.length > 128', 'value.length > 100000') }),
    );
    assert.match(whats(root)[0], /a maximum length of 128/);
});

// ─── 11. The refresh cookie ──────────────────────────────────────────────────

test('a refresh cookie without httpOnly is reported', (t) => {
    const root = tree(t, good({ 'api/src/routes/identity/auth.ts': COOKIE.replace('httpOnly: true,', '') }));
    assert.match(whats(root)[0], /httpOnly/);
});

test('a refresh cookie with sameSite lax is reported', (t) => {
    const root = tree(
        t,
        good({ 'api/src/routes/identity/auth.ts': COOKIE.replace("sameSite: 'strict'", "sameSite: 'lax'") }),
    );
    assert.match(whats(root)[0], /sameSite/);
});

test('an unscoped refresh cookie path is reported', (t) => {
    const root = tree(
        t,
        good({ 'api/src/routes/identity/auth.ts': COOKIE.replace('path: REFRESH_COOKIE_PATH', "path: '/'") }),
    );
    assert.match(whats(root)[0], /path/);
});

test('a literal cookie path is accepted as well as a named constant', (t) => {
    const root = tree(
        t,
        good({ 'api/src/routes/identity/auth.ts': COOKIE.replace('path: REFRESH_COOKIE_PATH', "path: '/api/auth'") }),
    );
    assert.deepEqual(whats(root), []);
});

// ─── 12. The sanitizer ───────────────────────────────────────────────────────

test('a sanitizer that skips req.query is reported', (t) => {
    const root = tree(
        t,
        good({ 'api/src/middleware/sanitizer.ts': SANITIZER.replace('stripUnsafeKeysInPlace(req.query);', '') }),
    );
    assert.match(whats(root)[0], /req\.query/);
});

test('a sanitizer that skips req.body is reported', (t) => {
    const root = tree(
        t,
        good({ 'api/src/middleware/sanitizer.ts': SANITIZER.replace('req.body = stripUnsafeKeys(req.body);', '') }),
    );
    assert.match(whats(root)[0], /req\.body/);
});

test('dropping the dollar-prefix test is reported', (t) => {
    const root = tree(t, good({ 'api/src/middleware/sanitizer.ts': SANITIZER.replace("key.startsWith('$') || ", '') }));
    assert.deepEqual(whats(root), ['no longer strips keys by a leading `$`']);
});

test('dropping the dotted-key test is reported', (t) => {
    const root = tree(t, good({ 'api/src/middleware/sanitizer.ts': SANITIZER.replace("key.includes('.') || ", '') }));
    assert.deepEqual(whats(root), ['no longer strips keys by a dot']);
});

test('dropping the prototype keys is reported', (t) => {
    const root = tree(t, good({ 'api/src/middleware/sanitizer.ts': SANITIZER.replace("'__proto__', ", '') }));
    assert.deepEqual(whats(root), ['never names the prototype key `__proto__`']);
});

test('a sanitizer refusing __proto__ alone is reported: constructor.prototype reaches the same object', (t) => {
    const root = tree(
        t,
        good({
            'api/src/middleware/sanitizer.ts': SANITIZER.replace(
                "new Set(['__proto__', 'constructor', 'prototype'])",
                "new Set(['__proto__'])",
            ),
        }),
    );
    assert.deepEqual(whats(root), ['never names the prototype keys `constructor`, `prototype`']);
});

test('a comment naming __proto__ does not satisfy the prototype rule', (t) => {
    const root = tree(
        t,
        good({
            'api/src/middleware/sanitizer.ts': SANITIZER.replace("'__proto__', ", '/* __proto__ is handled below */ '),
        }),
    );
    assert.deepEqual(whats(root), ['never names the prototype key `__proto__`']);
});

test('a sanitizer that strips but never refuses is reported', (t) => {
    const stripsOnly = SANITIZER.replace(
        "next(new AppError(422, 'VALIDATION_FAILED', 'Request carried an operator key', { securityEvent: true }));",
        'next();',
    );
    const root = tree(t, good({ 'api/src/middleware/sanitizer.ts': stripsOnly }));
    assert.deepEqual(whats(root), ['sanitizeRequest() never refuses a request that carried one of those keys']);
});

// ─── 13. The dev-placeholder denylist ────────────────────────────────────────

test('a placeholder dropped from the denylist is named', (t) => {
    const root = tree(t, good({ 'packages/shared/src/config/env.ts': ENV.replace("'replace-me', ", '') }));
    assert.match(whats(root)[0], /replace-me/);
});

test('a denylist applied outside a production guard is reported', (t) => {
    const root = tree(t, good({ 'packages/shared/src/config/env.ts': ENV.replace('!isProd() || ', '') }));
    assert.deepEqual(whats(root), ['the denylist is no longer applied behind a production guard']);
});

// ─── 14. The throttle fails open ─────────────────────────────────────────────

test('a throttle that rethrows from its catch is reported', (t) => {
    const root = tree(
        t,
        good({
            'api/src/services/auth/login-throttle.ts': THROTTLE.replace(
                "logger.warn({ error }, 'login throttle unavailable — allowing');",
                'throw error;',
            ),
        }),
    );
    assert.match(whats(root)[0], /rethrows from its catch/);
});

test('a throttle that swallows without logging is reported', (t) => {
    const root = tree(
        t,
        good({
            'api/src/services/auth/login-throttle.ts': THROTTLE.replace(
                "logger.warn({ error }, 'login throttle unavailable — allowing');",
                '',
            ),
        }),
    );
    assert.match(whats(root)[0], /swallows its Redis error/);
});

test('a throttle with no catch at all is reported', (t) => {
    const noCatch = `export async function assertLoginAllowed(key: string): Promise<void> {
    await redis.get(key);
}
${THROTTLE.slice(THROTTLE.indexOf('export async function recordLoginFailure'))}`;
    const root = tree(t, good({ 'api/src/services/auth/login-throttle.ts': noCatch }));
    assert.match(whats(root)[0], /no catch around its Redis call/);
});

test('the 429 thrown after the catch is not mistaken for failing closed', (t) => {
    const root = tree(t, good());
    assert.deepEqual(whats(root), []);
});

test('a throttle function that disappeared is reported', (t) => {
    const root = tree(
        t,
        good({
            'api/src/services/auth/login-throttle.ts': THROTTLE.replace(
                'export async function clearLoginFailures',
                'async function clearLoginFailures',
            ),
        }),
    );
    assert.match(whats(root)[0], /clearLoginFailures\(\) is gone/);
});

// ─── 15. The throttle key ────────────────────────────────────────────────────

test('a throttle keyed by the raw email is reported', (t) => {
    const root = tree(
        t,
        good({
            'api/src/services/auth/auth-tokens.ts': TOKENS.replace(
                'await assertLoginAllowed(emailIndex);',
                'await assertLoginAllowed(email);',
            ),
        }),
    );
    assert.match(whats(root)[0], /keyed by `email`/);
});

test('a name that LOOKS derived but is bound to the raw email is reported', (t) => {
    const root = tree(
        t,
        good({
            'api/src/services/auth/auth-tokens.ts': TOKENS.replace(
                'const emailIndex = emailBlindIndex(email);',
                'const emailIndex = email.toLowerCase();',
            ),
        }),
    );
    assert.match(whats(root)[0], /keyed by `email.toLowerCase\(\)`/);
});

test('a credential that reaches the key through a hash passes', (t) => {
    const hashed = TOKENS.replace(
        'const emailIndex = emailBlindIndex(email);',
        "const emailIndex = crypto.createHash('sha256').update(email).digest('hex');",
    );
    const root = tree(t, good({ 'api/src/services/auth/auth-tokens.ts': hashed }));
    assert.deepEqual(whats(root), []);
});

test('a key built from something that is not a credential passes', (t) => {
    const root = tree(t, good());
    assert.deepEqual(whats(root), []);
});

test('a key with no visible binding is reported rather than assumed safe', (t) => {
    const root = tree(
        t,
        good({ 'api/src/services/auth/auth-totp.ts': SERVICE.replace('const throttleKey = `2fa:${userId}`;', '') }),
    );
    assert.match(whats(root)[0], /nothing in this file binds/);
});

test('the throttle module itself is exempt — its key is a parameter', (t) => {
    const root = tree(t, good());
    assert.deepEqual(whats(root), []);
});

test('the nearest preceding binding is the one graded', (t) => {
    const twice = `${SERVICE}
export async function verifyTotp(email: string): Promise<void> {
    const throttleKey = email;
    await assertLoginAllowed(throttleKey);
}
`;
    const root = tree(t, good({ 'api/src/services/auth/auth-totp.ts': twice }));
    assert.equal(whats(root).length, 1);
    assert.match(whats(root)[0], /keyed by `email`/);
});

// ─── 16. Login ───────────────────────────────────────────────────────────────

test('branching on the user before the hash verify is reported', (t) => {
    const early = TOKENS.replace(
        'const ok = await argon2.verify(user?.passwordHash ?? DUMMY_HASH, password);\n    if (user === null || !ok) {',
        "if (user === null) throw new AppError(401, 'INVALID_CREDENTIALS');\n    const ok = await argon2.verify(user.passwordHash ?? DUMMY_HASH, password);\n    if (!ok) {",
    );
    const root = tree(t, good({ 'api/src/services/auth/auth-tokens.ts': early }));
    assert.match(whats(root)[0], /branches on user existence before running a hash verify/);
});

test('two different 401 codes from login are reported', (t) => {
    const twoCodes = TOKENS.replace(
        "await recordLoginFailure(emailIndex);\n        throw new AppError(401, 'INVALID_CREDENTIALS');",
        "await recordLoginFailure(emailIndex);\n        if (user === null) throw new AppError(401, 'NO_SUCH_USER');\n        throw new AppError(401, 'BAD_PASSWORD');",
    );
    const root = tree(t, good({ 'api/src/services/auth/auth-tokens.ts': twoCodes }));
    assert.match(whats(root).join(' '), /2 different 401 codes/);
});

// ─── 17. Refresh rotation ────────────────────────────────────────────────────

test('a non-atomic claim is reported', (t) => {
    const root = tree(
        t,
        good({ 'api/src/services/auth/auth-tokens.ts': TOKENS.replace('usedAt: { $exists: false } },', '},') }),
    );
    assert.match(whats(root)[0], /does not claim the old token atomically/);
});

test('a reuse branch that revokes only one token is reported', (t) => {
    const root = tree(
        t,
        good({
            'api/src/services/auth/auth-tokens.ts': TOKENS.replace(
                'await tokens.deleteMany({ familyId: used?.familyId });',
                'await tokens.deleteOne({ tokenHash });',
            ),
        }),
    );
    assert.match(whats(root)[0], /does not revoke the whole token family/);
});

test('a reuse branch that deletes by another key, handed the family id, is reported', (t) => {
    for (const filter of ['{ tokenHash: used?.familyId }', '{ userId, tokenHash: used?.familyId }']) {
        const root = tree(
            t,
            good({
                'api/src/services/auth/auth-tokens.ts': TOKENS.replace('{ familyId: used?.familyId }', filter),
            }),
        );
        assert.match(whats(root)[0], /does not revoke the whole token family/, filter);
    }
});

test('a rotation that mints a fresh expiry is reported', (t) => {
    const sliding = TOKENS.replace(
        '{ expiresAt: record.expiresAt }',
        '{ expiresAt: new Date(Date.now() + 7 * 86400000) }',
    );
    const root = tree(t, good({ 'api/src/services/auth/auth-tokens.ts': sliding }));
    assert.match(whats(root)[0], /does not carry `record.expiresAt` forward/);
});

test('a refresh token stored raw is reported', (t) => {
    const raw = TOKENS.replace(
        "const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');\n    await tokens.insertOne({ userId, tokenHash, expiresAt: opts.expiresAt });",
        'await tokens.insertOne({ userId, rawToken, expiresAt: opts.expiresAt });',
    );
    const root = tree(t, good({ 'api/src/services/auth/auth-tokens.ts': raw }));
    assert.match(whats(root).join(' '), /not stored hashed/);
});

test('the raw token named inside the hash call is not read as storing it', (t) => {
    const root = tree(t, good());
    assert.deepEqual(whats(root), []);
});

// ─── 18. $regex built from input ─────────────────────────────────────────────

test('a $regex handed a raw value is reported', (t) => {
    const root = tree(t, good({ 'api/src/lib/search.ts': 'await media.find({ title: { $regex: term } });' }));
    assert.match(whats(root)[0], /\$regex: term/);
});

test('a $regex handed a value bound through escapeRegex passes', (t) => {
    const root = tree(
        t,
        good({
            'api/src/lib/search.ts': 'const safe = escapeRegex(term);\nawait media.find({ title: { $regex: safe } });',
        }),
    );
    assert.deepEqual(whats(root), []);
});

test('a $regex handed RegExp.escape, inline or through a binding, passes', (t) => {
    const root = tree(
        t,
        good({
            'api/src/lib/search.ts':
                'const safe = RegExp.escape(term);\nawait media.find({ title: { $regex: safe } });\nawait media.find({ name: { $regex: RegExp.escape(name) } });',
        }),
    );
    assert.deepEqual(whats(root), []);
});

test('a $regex in a commented-out line is not scanned', (t) => {
    const root = tree(
        t,
        good({
            'api/src/lib/search.ts':
                '// await media.find({ title: { $regex: term } });\nawait media.find({ title: { $regex: escapeRegex(term) } });',
        }),
    );
    assert.deepEqual(whats(root), []);
});

// ─── 19. escapeHtml ──────────────────────────────────────────────────────────

test('an escapeHtml missing one entity is reported', (t) => {
    const root = tree(t, good({ 'api/src/lib/helpers.ts': HELPERS.replace(".replace(/'/g, '&#x27;')", '') }));
    assert.match(whats(root)[0], /&#x27;/);
});

test('escapeHtml is not checked when the repo renders no HTML', (t) => {
    const files = good();
    delete files['api/src/lib/helpers.ts'];
    const root = tree(t, files);
    assert.deepEqual(whats(root, { auth: { ...OPTIONS.auth, escapeHtmlFile: undefined } }), []);
});

// ─── 20. Password reset ──────────────────────────────────────────────────────

test('a reset token stored unhashed is reported', (t) => {
    const root = tree(
        t,
        good({
            'api/src/services/auth/auth-verification.ts': RESET.replace(
                "await resets.insertOne({ tokenHash: crypto.createHash('sha256').update(rawToken).digest('hex') });",
                'await resets.insertOne({ token: rawToken });',
            ),
        }),
    );
    assert.match(whats(root)[0], /not hashed at rest/);
});

test('a reset TTL longer than an hour is reported', (t) => {
    const root = tree(
        t,
        good({
            'api/src/lib/config.ts': CONFIG.replace(
                'passwordResetTokenExpiry: 60 * 60 * 1000',
                'passwordResetTokenExpiry: 24 * 60 * 60 * 1000',
            ),
        }),
    );
    assert.match(whats(root)[0], /reset tokens live for 86400000 ms/);
});

test('a reset that does not revoke the sessions is reported', (t) => {
    const root = tree(
        t,
        good({ 'api/src/services/auth/auth-verification.ts': RESET.replace('await revokeAllUserTokens(userId);', '') }),
    );
    assert.match(whats(root)[0], /does not revoke the sessions/);
});

// ─── 21. The reverse proxy ───────────────────────────────────────────────────

test('a location block missing one header is named', (t) => {
    const root = tree(
        t,
        good({
            'docker/nginx.conf': NGINX.replace(
                '        add_header X-Content-Type-Options nosniff;\n        add_header Referrer-Policy strict-origin-when-cross-origin;\n        add_header Permissions-Policy "camera=()";\n        add_header Content-Security-Policy "default-src \'self\'; script-src \'self\'";\n        add_header Strict-Transport-Security "max-age=31536000; includeSubDomains";\n        proxy_pass http://api:3001;',
                '        proxy_pass http://api:3001;',
            ),
        }),
    );
    assert.equal(whats(root).length, 1);
    assert.match(whats(root)[0], /location \/api\/` is missing X-Content-Type-Options/);
});

test('a commented-out header does not count as present', (t) => {
    const root = tree(
        t,
        good({
            'docker/nginx.conf': NGINX.replace(
                '        add_header Permissions-Policy "camera=()";\n        add_header Content-Security-Policy "default-src \'self\'; script-src \'self\'";\n        add_header Strict-Transport-Security "max-age=31536000; includeSubDomains";\n        proxy_pass',
                '        # add_header Permissions-Policy "camera=()";\n        add_header Content-Security-Policy "default-src \'self\'; script-src \'self\'";\n        add_header Strict-Transport-Security "max-age=31536000; includeSubDomains";\n        proxy_pass',
            ),
        }),
    );
    assert.match(whats(root)[0], /Permissions-Policy/);
});

test('unsafe-inline in the proxy CSP is reported', (t) => {
    const root = tree(
        t,
        good({ 'docker/nginx.conf': NGINX.replaceAll("script-src 'self'", "script-src 'self' 'unsafe-inline'") }),
    );
    assert.deepEqual(whats(root), ['the proxy CSP `script-src` allows unsafe-inline or unsafe-eval']);
});

test('a nested block inside a location does not truncate the header scan', (t) => {
    const nested = NGINX.replace(
        '        proxy_pass http://api:3001;',
        '        if ($request_method = OPTIONS) {\n            return 204;\n        }\n        proxy_pass http://api:3001;',
    );
    const root = tree(t, good({ 'docker/nginx.conf': nested }));
    assert.deepEqual(whats(root), []);
});

// ─── 22. The TLS floor ───────────────────────────────────────────────────────

test('an unpinned TLS floor is reported', (t) => {
    const root = tree(
        t,
        good({ 'k8s/traefik/tls-option.yaml': TLS_OPTION.replace('minVersion: VersionTLS12', 'sniStrict: true') }),
    );
    assert.deepEqual(whats(root), ['does not pin a TLS 1.2 floor']);
});

test('a TLS 1.3 floor is accepted', (t) => {
    const root = tree(t, good({ 'k8s/traefik/tls-option.yaml': TLS_OPTION.replace('VersionTLS12', 'VersionTLS13') }));
    assert.deepEqual(whats(root), []);
});

test('an IngressRoute that never references the TLSOption is reported', (t) => {
    const root = tree(
        t,
        good({ 'k8s/traefik/ingress.yaml': INGRESS.replace('  tls:\n    options:\n      name: app-tls\n', '') }),
    );
    assert.match(whats(root)[0], /does not reference the `app-tls` TLSOption/);
});

// ─── 23. Unauthenticated mounts ──────────────────────────────────────────────

test('a mount outside the open-by-design list is reported', (t) => {
    const root = tree(
        t,
        good({
            'api/src/index.ts': ENTRY.replace(
                "app.use('/api/media', requireAuth, mediaRouter);",
                "app.use('/api/media', mediaRouter);",
            ),
        }),
    );
    assert.match(whats(root, { unauthenticatedMounts: ['/api/auth'] })[0], /mounts \/api\/media without requireAuth/);
});

test('an open-by-design mount that vanished is reported', (t) => {
    const root = tree(t, good());
    assert.match(
        whats(root, { unauthenticatedMounts: ['/api/auth', '/api/logos'] })[0],
        /no longer mounts \/api\/logos/,
    );
});

test('the mount rule is skipped where auth is applied inside each router', (t) => {
    const root = tree(t, good());
    assert.deepEqual(whats(root), []);
});

// ─── 24. Unauthenticated file routes ─────────────────────────────────────────

const FILE_ROUTE = { file: 'api/src/routes/asset/logos.ts', why: 'Logos load through <img>, which carries no token.' };

test('a file route with every control passes', (t) => {
    const root = tree(t, good({ 'api/src/routes/asset/logos.ts': LOGOS }));
    assert.deepEqual(whats(root, { fileRoutes: [FILE_ROUTE] }), []);
});

test('a file route that stopped denying dotfiles is reported', (t) => {
    const root = tree(t, good({ 'api/src/routes/asset/logos.ts': LOGOS.replace(", dotfiles: 'deny'", '') }));
    assert.deepEqual(whats(root, { fileRoutes: [FILE_ROUTE] }), ['no longer denies dotfiles']);
});

test('a file route that stopped checking the origin is reported', (t) => {
    const root = tree(
        t,
        good({
            'api/src/routes/asset/logos.ts': LOGOS.replace('if (!isSameOrigin(req)) return res.status(403).end();', ''),
        }),
    );
    assert.deepEqual(whats(root, { fileRoutes: [FILE_ROUTE] }), ['no longer checks the request origin']);
});

test('a file route whose CSP lost its sandbox is reported', (t) => {
    const root = tree(t, good({ 'api/src/routes/asset/logos.ts': LOGOS.replace('; sandbox', '') }));
    assert.deepEqual(whats(root, { fileRoutes: [FILE_ROUTE] }), ['no longer sandboxes that policy']);
});

test('a sandbox named far from the setHeader call still counts', (t) => {
    const root = tree(t, good({ 'api/src/routes/asset/logos.ts': LOGOS }));
    assert.deepEqual(whats(root, { fileRoutes: [FILE_ROUTE] }), []);
});

test('a file route that lost its segment validation is reported', (t) => {
    const root = tree(
        t,
        good({ 'api/src/routes/asset/logos.ts': LOGOS.replaceAll('z.string().regex(', 'z.string().min(') }),
    );
    assert.deepEqual(whats(root, { fileRoutes: [FILE_ROUTE] }), [
        'no longer validates every path segment against a regex (:exchange, :file)',
    ]);
});

test('a file route that validates one segment and not the other names the other', (t) => {
    const root = tree(
        t,
        good({ 'api/src/routes/asset/logos.ts': LOGOS.replace('file: z.string().regex(', 'file: z.string().min(') }),
    );
    assert.deepEqual(whats(root, { fileRoutes: [FILE_ROUTE] }), [
        'no longer validates every path segment against a regex (:file)',
    ]);
});

// A contract that keeps every request schema in a shared package forbids one in the route file
const SHARED_LOGOS = LOGOS.replace(/const params = z\.object\(\{[^}]*\}\);\n\n/, '').replace(
    "router.get('/:exchange/:file', (req, res) => {",
    "router.get('/:exchange/:file', ...validated({ params: logoParams }, (req, res) => {",
);

const PARAMS = `export const idParam = z.object({ id: mongoId('id') });

export const logoParams = z.object({
    exchange: z.string().regex(/^[A-Z]{2,10}$/),
    file: z.string().regex(/^[A-Z0-9][A-Z0-9.:-]{0,14}\\.svg$/),
});

export const nameParam = z.object({ name: z.string().min(1) });
`;

const SHARED_ROUTE = {
    ...FILE_ROUTE,
    params: { file: 'packages/shared/src/requests/params.ts', schema: 'logoParams' },
};

const sharedTree = (t, params = PARAMS, route = SHARED_LOGOS) =>
    tree(t, good({ 'api/src/routes/asset/logos.ts': route, 'packages/shared/src/requests/params.ts': params }));

test('a file route whose segment schema lives in the shared package passes', (t) => {
    assert.deepEqual(whats(sharedTree(t), { fileRoutes: [SHARED_ROUTE] }), []);
});

test('a shared segment schema that lost a regex is reported', (t) => {
    const loose = PARAMS.replace('exchange: z.string().regex(', 'exchange: z.string().min(');
    assert.deepEqual(whats(sharedTree(t, loose), { fileRoutes: [SHARED_ROUTE] }), [
        'no longer validates every path segment against a regex (:exchange)',
    ]);
});

test('a regex in a neighbouring shared schema does not stand in for the named one', (t) => {
    const loose = PARAMS.replace('file: z.string().regex(', 'file: z.string().min(').replace(
        'z.object({ name: z.string().min(1) })',
        'z.object({ file: z.string().regex(/^x$/) })',
    );
    assert.deepEqual(whats(sharedTree(t, loose), { fileRoutes: [SHARED_ROUTE] }), [
        'no longer validates every path segment against a regex (:file)',
    ]);
});

test('a route that no longer hands the validator the named schema is reported', (t) => {
    const unvalidated = SHARED_LOGOS.replace('params: logoParams', 'params: idParam');
    assert.deepEqual(whats(sharedTree(t, PARAMS, unvalidated), { fileRoutes: [SHARED_ROUTE] }), [
        'no longer validates every path segment against a regex (params: logoParams)',
    ]);
});

test('a named segment schema that is gone is a broken anchor', (t) => {
    const gone = PARAMS.replace('export const logoParams', 'export const logoParamz');
    assert.deepEqual(whats(sharedTree(t, gone), { fileRoutes: [SHARED_ROUTE] }), [
        'missing landmark `export const logoParams =`',
    ]);
});

// ─── Bounded reads: a rule must not be satisfied by the code BELOW its subject ─

test('a second cookie function below does not satisfy the refresh cookie flags', (t) => {
    const withClear = `${COOKIE.replace("sameSite: 'strict'", "sameSite: 'lax'")}
function clearRefreshCookie(res: Response): void {
    res.clearCookie('refresh', { httpOnly: true, secure: true, sameSite: 'strict', path: REFRESH_COOKIE_PATH });
}
`;
    const root = tree(t, good({ 'api/src/routes/identity/auth.ts': withClear }));
    assert.match(whats(root)[0], /sameSite/);
});

test('a schema below the password schema does not supply its character classes', (t) => {
    const withOther = `${SCHEMAS.replace(
        "if (!/[A-Z]/.test(value)) ctx.addIssue({ message: 'needs an uppercase letter' });",
        '',
    )}
export const usernameSchema = z.string().regex(/^[A-Za-z0-9]+$/);
`;
    const root = tree(t, good({ 'api/src/lib/schemas.ts': withOther }));
    assert.match(whats(root)[0], /an uppercase letter/);
});

test('a function below escapeHtml does not supply its entities', (t) => {
    const withOther = `${HELPERS.replace(".replace(/</g, '&lt;')", '')}
export function escapeAttr(value: string): string {
    return value.replace(/</g, '&lt;');
}
`;
    const root = tree(t, good({ 'api/src/lib/helpers.ts': withOther }));
    assert.match(whats(root)[0], /&lt;/);
});

test('a file route that DEFINES isSameOrigin but never calls it is reported', (t) => {
    const declaredOnly = `${LOGOS.replace('if (!isSameOrigin(req)) return res.status(403).end();', '')}
function isSameOrigin(req: Request): boolean {
    return req.headers.origin === config.corsOrigin;
}
`;
    const root = tree(t, good({ 'api/src/routes/asset/logos.ts': declaredOnly }));
    assert.deepEqual(whats(root, { fileRoutes: [FILE_ROUTE] }), ['no longer checks the request origin']);
});

test('a function DECLARATION does not count as a throttle call site', (t) => {
    const declares = `export async function assertLoginAllowed(email: string): Promise<void> {
    await redis.get(email);
}
`;
    const root = tree(t, good({ 'api/src/services/auth/other-throttle.ts': declares }));
    assert.deepEqual(whats(root), []);
});

// ─── Cases the mutation sweep found nothing pinning ──────────────────────────

test('a wildcard origin elsewhere is reported even when cors() reads config', (t) => {
    const both = ENTRY.replace(
        'app.use(cors({ origin: config.corsOrigin, credentials: true }));',
        "app.use(cors({ origin: config.corsOrigin, credentials: true }));\nio.engine.opts.cors = { origin: '*' };",
    );
    const root = tree(t, good({ 'api/src/index.ts': both }));
    assert.deepEqual(whats(root), ['does not set the CORS origin from config']);
});

test('an underscored max-age that is too short is still too short', (t) => {
    const root = tree(t, good({ 'api/src/index.ts': ENTRY.replace('maxAge: 31536000', 'maxAge: 86_400') }));
    assert.match(whats(root)[0], /max-age=86400/);
});

test('a dummy hash differing in memoryCost alone is reported', (t) => {
    const root = tree(t, good({ 'api/src/services/auth/auth-tokens.ts': TOKENS.replace('m=65536,', 'm=131072,') }));
    assert.match(whats(root)[0], /DUMMY_HASH is m=131072/);
});

test('an expiry taken from a variable instead of the record is reported', (t) => {
    const sliding = TOKENS.replace(
        'return issueRefreshToken(record.userId, { expiresAt: record.expiresAt });',
        'const sevenDays = addDays(7);\n    return issueRefreshToken(record.userId, { expiresAt: sevenDays });',
    );
    const root = tree(t, good({ 'api/src/services/auth/auth-tokens.ts': sliding }));
    assert.match(whats(root)[0], /does not carry `record.expiresAt` forward/);
});

test('an IngressRoute naming a different TLSOption is reported', (t) => {
    const root = tree(t, good({ 'k8s/traefik/ingress.yaml': INGRESS.replace('name: app-tls', 'name: default-tls') }));
    assert.match(whats(root)[0], /does not reference the `app-tls` TLSOption/);
});

// ─── Databases: the groups a database stacks ─────────────────────────────────

const PG_TOKENS = `import crypto from 'node:crypto';
import argon2 from 'argon2';

const DUMMY_HASH = '$argon2id$v=19$m=65536,t=3,p=4$c29tZXNhbHQ$aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

export async function issueRefreshToken(userId: string, opts: { expiresAt: Date }): Promise<string> {
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    await db.insertInto('refreshTokens').values({ userId, tokenHash, expiresAt: opts.expiresAt }).execute();
    return rawToken;
}

export async function loginUser(email: string, password: string): Promise<Session> {
    const emailIndex = emailBlindIndex(email);
    await assertLoginAllowed(emailIndex);

    const user = await db.selectFrom('users').selectAll().where('emailIndex', '=', emailIndex).executeTakeFirst();
    const ok = await argon2.verify(user?.passwordHash ?? DUMMY_HASH, password);
    if (user === undefined || !ok) {
        await recordLoginFailure(emailIndex);
        throw new AppError(401, 'INVALID_CREDENTIALS');
    }
    await clearLoginFailures(emailIndex);
    return session(user);
}

export async function rotateRefreshToken(rawToken: string): Promise<Session> {
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const record = await db
        .updateTable('refreshTokens')
        .set({ used: true })
        .where('tokenHash', '=', tokenHash)
        .where('used', '=', false)
        .returning(['userId', 'familyId', 'expiresAt'])
        .executeTakeFirst();
    if (record === undefined) {
        const used = await db.selectFrom('refreshTokens').select('familyId').where('tokenHash', '=', tokenHash).executeTakeFirst();
        await db.deleteFrom('refreshTokens').where('familyId', '=', used?.familyId ?? '').execute();
        throw new AppError(401, 'TOKEN_REUSE');
    }
    return issueRefreshToken(record.userId, { expiresAt: record.expiresAt });
}
`;

const PG_RESET = `export async function forgotPassword(email: string): Promise<void> {
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    await db.insertInto('passwordResets').values({ tokenHash, userId, expiresAt }).execute();
}

export async function resetPassword(token: string, password: string): Promise<void> {
    await db.transaction().execute(async (trx) => {
        const record = await trx.deleteFrom('passwordResets').where('tokenHash', '=', sha256(token)).returning('userId').executeTakeFirst();
        await revokeAllUserTokens(record.userId, trx);
    });
}
`;

/** A sanitizer for a backend no key can steer the queries of: it refuses the prototype keys only. */
const PG_SANITIZER = SANITIZER.replace("key.startsWith('$') || key.includes('.') || ", '');

const pgFiles = (overrides = {}) =>
    good({
        'api/src/services/auth/auth-tokens.ts': PG_TOKENS,
        'api/src/services/auth/auth-verification.ts': PG_RESET,
        'api/src/middleware/sanitizer.ts': PG_SANITIZER,
        ...overrides,
    });

const PG_OPTIONS = { ...OPTIONS, database: 'postgres' };
const pgWhats = (root, overrides = {}) =>
    inspectSecurityDrift({ root, ...PG_OPTIONS, ...overrides }).problems.map((p) => p.what);

test('a Postgres backend that satisfies every rule reports nothing, its sanitizer refusing prototype keys only', (t) => {
    const root = tree(t, pgFiles());
    assert.deepEqual(pgWhats(root), []);
});

test('a Postgres backend says what its own rules checked', (t) => {
    const root = tree(t, pgFiles());
    const { checked } = inspectSecurityDrift({ root, ...PG_OPTIONS });
    assert.ok(checked.includes('no regex operator fed user input'));
    assert.ok(checked.includes('the sanitizer refusing prototype keys'));
    assert.ok(!checked.includes('the sanitizer refusing operator and path keys'));
});

test('every backend refuses prototype keys, whatever its database', (t) => {
    const unsafe = {
        'no __proto__': PG_SANITIZER.replace("'__proto__', ", ''),
        'no refusal': PG_SANITIZER.replace(
            "next(new AppError(422, 'VALIDATION_FAILED', 'Request carried an operator key', { securityEvent: true }));",
            'next();',
        ),
        'no req.query': PG_SANITIZER.replace('stripUnsafeKeysInPlace(req.query);', ''),
    };
    for (const database of ['postgres', null]) {
        const [proto, refusal, query] = Object.values(unsafe).map((sanitizer) =>
            pgWhats(tree(t, pgFiles({ 'api/src/middleware/sanitizer.ts': sanitizer })), { database }),
        );
        assert.deepEqual(proto, ['never names the prototype key `__proto__`'], String(database));
        assert.deepEqual(refusal, ['sanitizeRequest() never refuses a request that carried one of those keys']);
        assert.deepEqual(query, ['sanitizeRequest() never passes req.query to a strip function']);
    }
});

test("MongoDB's token calls do not satisfy a Postgres backend", (t) => {
    const root = tree(t, pgFiles({ 'api/src/services/auth/auth-tokens.ts': TOKENS }));
    assert.deepEqual(pgWhats(root), [
        'rotation does not claim the old token atomically',
        'the reuse branch does not revoke the whole token family',
    ]);
});

test('a Postgres claim missing any part of its conditional update is reported', (t) => {
    for (const part of [
        '\n        .set({ used: true })',
        "\n        .where('tokenHash', '=', tokenHash)",
        "\n        .where('used', '=', false)",
        "\n        .returning(['userId', 'familyId', 'expiresAt'])",
    ]) {
        const root = tree(t, pgFiles({ 'api/src/services/auth/auth-tokens.ts': PG_TOKENS.replace(part, '') }));
        assert.deepEqual(pgWhats(root), ['rotation does not claim the old token atomically'], part);
    }
});

test('a Postgres reuse branch that deletes only the presented token is reported', (t) => {
    const one = PG_TOKENS.replace("where('familyId', '=', used?.familyId ?? '')", "where('tokenHash', '=', tokenHash)");
    const root = tree(t, pgFiles({ 'api/src/services/auth/auth-tokens.ts': one }));
    assert.deepEqual(pgWhats(root), ['the reuse branch does not revoke the whole token family']);
});

test('a Postgres reuse branch that deletes by another column, handed the family id, is reported', (t) => {
    const other = PG_TOKENS.replace("where('familyId', '=', used?.familyId", "where('tokenHash', '=', used?.familyId");
    const root = tree(t, pgFiles({ 'api/src/services/auth/auth-tokens.ts': other }));
    assert.deepEqual(pgWhats(root), ['the reuse branch does not revoke the whole token family']);
});

test('a refresh token inserted raw into a Postgres table is reported, as a table', (t) => {
    const raw = PG_TOKENS.replace('values({ userId, tokenHash,', 'values({ userId, rawToken,');
    const root = tree(t, pgFiles({ 'api/src/services/auth/auth-tokens.ts': raw }));
    const problems = inspectSecurityDrift({ root, ...PG_OPTIONS }).problems;
    assert.deepEqual(
        problems.map((p) => p.what),
        ['refresh tokens are not stored hashed'],
    );
    assert.match(problems[0].why, /read the table/);
});

test('a Postgres reset token stored raw, or never consumed, is reported', (t) => {
    const raw = PG_RESET.replace('values({ tokenHash, userId', 'values({ token: rawToken, userId');
    const kept = PG_RESET.replace("trx.deleteFrom('passwordResets')", "trx.selectFrom('passwordResets')");
    assert.deepEqual(pgWhats(tree(t, pgFiles({ 'api/src/services/auth/auth-verification.ts': raw }))), [
        'reset tokens are not hashed at rest',
    ]);
    assert.deepEqual(pgWhats(tree(t, pgFiles({ 'api/src/services/auth/auth-verification.ts': kept }))), [
        'completing a reset is not single-use, or does not revoke the sessions',
    ]);
});

test('a regex operator fed a raw value is reported, whichever operator', (t) => {
    const root = tree(
        t,
        pgFiles({
            'api/src/lib/search.ts':
                "db.selectFrom('media').where('title', '~*', term);\ndb.selectFrom('media').where('name', '!~', name);\neb('slug', 'similar to', slug);",
        }),
    );
    assert.deepEqual(pgWhats(root), [
        'passes `~* term` straight to Postgres',
        'passes `!~ name` straight to Postgres',
        'passes `similar to slug` straight to Postgres',
    ]);
});

test('a regex operator fed escapeRegex, inline or through a binding, or a literal, passes', (t) => {
    const root = tree(
        t,
        pgFiles({
            'api/src/lib/search.ts':
                "const safe = escapeRegex(term);\ndb.selectFrom('media').where('title', '~*', safe);\ndb.selectFrom('media').where('name', '~', escapeRegex(name));\ndb.selectFrom('media').where('kind', '~', '^img');",
        }),
    );
    assert.deepEqual(pgWhats(root), []);
});

test('RegExp.escape does not make a Postgres pattern safe: Postgres reads its \\x escapes differently', (t) => {
    const root = tree(
        t,
        pgFiles({ 'api/src/lib/search.ts': "db.selectFrom('media').where('title', '~*', RegExp.escape(term));" }),
    );
    assert.deepEqual(pgWhats(root), ['passes `~* RegExp.escape(term)` straight to Postgres']);
});

test('an ordinary comparison is not read as a regex operator', (t) => {
    const root = tree(t, pgFiles({ 'api/src/lib/search.ts': "db.selectFrom('media').where('title', '=', term);" }));
    assert.deepEqual(pgWhats(root), []);
});

test('every backend needs its sanitizer: a missing one stops the gate', (t) => {
    const files = good();
    delete files['api/src/middleware/sanitizer.ts'];
    const root = tree(t, files);
    for (const database of ['mongo', 'postgres', null]) {
        assert.deepEqual(whats(root, { database }), ['not found (moved or renamed?)'], String(database));
    }
});

test('a backend with no database runs the shared rules alone', (t) => {
    const files = pgFiles({
        'api/src/services/auth/auth-tokens.ts': PG_TOKENS.replace("\n        .where('used', '=', false)", ''),
        'api/src/lib/jwt.ts': 'jwt.verify(token, secret);',
        'api/src/lib/search.ts': "db.selectFrom('media').where('title', '~*', term);",
    });
    const root = tree(t, files);
    assert.deepEqual(pgWhats(root, { database: null }), ['calls jwt.verify() without pinning `algorithms`']);
});

// ─── Use cases written as factories, each in its own file ───────────────────

const ROTATE_HEADER = 'export async function rotateRefreshToken(rawToken: string): Promise<Session> {';
const FACTORY_LOGIN = TOKENS.slice(0, TOKENS.indexOf(ROTATE_HEADER)).replace(
    'export async function loginUser(email: string, password: string): Promise<Session> {',
    'export const makeLoginUser =\n    (deps: LoginDeps) =>\n    async (email: string, password: string): Promise<Session> => {',
);
const FACTORY_ROTATE = `import crypto from 'node:crypto';\n\n${TOKENS.slice(TOKENS.indexOf(ROTATE_HEADER)).replace(
    ROTATE_HEADER,
    'export const makeRotateRefreshToken =\n    (deps: RotateDeps) =>\n    async (rawToken: string): Promise<Session> => {',
)}`;
const [FORGOT, REDEEM] = RESET.split('\n\n');
const FACTORY_REQUEST = FORGOT.replace(
    'export async function forgotPassword(email: string): Promise<void> {',
    'export const makeRequestReset =\n    (deps: RequestDeps) =>\n    async (email: string): Promise<void> => {',
);
const FACTORY_REDEEM = REDEEM.replace(
    'export async function resetPassword(token: string, password: string): Promise<void> {',
    'export const makeResetPassword =\n    (deps: ResetDeps) =>\n    async (token: string, password: string): Promise<void> => {',
);

const FACTORY_FILES = {
    'api/src/services/auth/auth-tokens.ts': FACTORY_LOGIN,
    'api/src/services/auth/rotate-refresh-token.ts': FACTORY_ROTATE,
    'api/src/services/auth/request-reset.ts': FACTORY_REQUEST,
    'api/src/services/auth/auth-verification.ts': FACTORY_REDEEM,
};
const FACTORY_OPTIONS = {
    auth: {
        ...OPTIONS.auth,
        loginFn: 'makeLoginUser',
        rotateFile: 'api/src/services/auth/rotate-refresh-token.ts',
        rotateFn: 'makeRotateRefreshToken',
        passwordReset: {
            ...OPTIONS.auth.passwordReset,
            resetFn: 'makeResetPassword',
            requestFile: 'api/src/services/auth/request-reset.ts',
            requestFn: 'makeRequestReset',
        },
    },
};
const factoryProblems = (t, overrides = {}) =>
    run(tree(t, good({ ...FACTORY_FILES, ...overrides })), FACTORY_OPTIONS).problems;

test('use cases written as exported factories, each in its own file, are read like declared functions', (t) => {
    assert.deepEqual(factoryProblems(t), []);
});

test('a factory rotation that mints a fresh expiry is reported against its own file', (t) => {
    const sliding = FACTORY_ROTATE.replace(
        '{ expiresAt: record.expiresAt }',
        '{ expiresAt: new Date(Date.now() + 7 * 86400000) }',
    );
    const problems = factoryProblems(t, { 'api/src/services/auth/rotate-refresh-token.ts': sliding });
    assert.deepEqual(
        problems.map((p) => [p.file, p.what]),
        [['api/src/services/auth/rotate-refresh-token.ts', 'rotation does not carry `record.expiresAt` forward']],
    );
});

test('a factory login that branches before the verify is reported', (t) => {
    const early = FACTORY_LOGIN.replace(
        'const ok = await argon2.verify(user?.passwordHash ?? DUMMY_HASH, password);\n    if (user === null || !ok) {',
        "if (user === null) throw new AppError(401, 'INVALID_CREDENTIALS');\n    const ok = await argon2.verify(user?.passwordHash ?? DUMMY_HASH, password);\n    if (!ok) {",
    );
    const problems = factoryProblems(t, { 'api/src/services/auth/auth-tokens.ts': early });
    assert.match(problems.map((p) => p.what).join(' '), /branches on user existence/);
});

test('a reset split across two files reports each half against its own file', (t) => {
    const problems = factoryProblems(t, {
        'api/src/services/auth/request-reset.ts': FACTORY_REQUEST.replace(
            "await resets.insertOne({ tokenHash: crypto.createHash('sha256').update(rawToken).digest('hex') });",
            'await resets.insertOne({ token: rawToken });',
        ),
        'api/src/services/auth/auth-verification.ts': FACTORY_REDEEM.replace('await revokeAllUserTokens(userId);', ''),
    });
    assert.deepEqual(
        problems.map((p) => p.file),
        ['api/src/services/auth/request-reset.ts', 'api/src/services/auth/auth-verification.ts'],
    );
});

test('a rotation factory that was renamed stops the gate, naming both forms it looked for', (t) => {
    const renamed = FACTORY_ROTATE.replace('makeRotateRefreshToken', 'makeRefresh');
    const problems = factoryProblems(t, { 'api/src/services/auth/rotate-refresh-token.ts': renamed });
    assert.deepEqual(
        problems.map((p) => p.what),
        ['missing landmark `export async function makeRotateRefreshToken` or `export const makeRotateRefreshToken =`'],
    );
});

// ─── The dummy hash in a hasher adapter ──────────────────────────────────────

const HASHER = `import argon2 from 'argon2';

const DUMMY_HASH = '$argon2id$v=19$m=65536,t=3,p=4$c29tZXNhbHQ$aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

export function createArgon2PasswordHasher(options: Argon2Options): PasswordHasher {
    return {
        verify: async (hash, password): Promise<boolean> => {
            const valid = await argon2.verify(hash ?? DUMMY_HASH, password);
            return hash !== null && valid;
        },
    };
}
`;
const PORT_LOGIN = FACTORY_LOGIN.replace(/const DUMMY_HASH = .*\n\n/, '').replace(
    'await argon2.verify(user?.passwordHash ?? DUMMY_HASH, password)',
    'await deps.hasher.verify(user?.passwordHash ?? null, password)',
);
const HASHER_FILE = 'api/src/adapters/argon2/password-hasher.ts';
const hasherProblems = (t, overrides = {}) =>
    run(
        tree(
            t,
            good({
                ...FACTORY_FILES,
                'api/src/services/auth/auth-tokens.ts': PORT_LOGIN,
                [HASHER_FILE]: HASHER,
                ...overrides,
            }),
        ),
        {
            auth: { ...FACTORY_OPTIONS.auth, hasherFile: HASHER_FILE },
        },
    ).problems;

test('a login that verifies through a hasher port, which falls back to the dummy hash, passes', (t) => {
    assert.deepEqual(hasherProblems(t), []);
});

test('a hasher that skips Argon2 when it is handed no hash is reported against the hasher', (t) => {
    const early = HASHER.replace(
        'const valid = await argon2.verify(hash ?? DUMMY_HASH, password);\n            return hash !== null && valid;',
        'if (hash === null) return false;\n            return argon2.verify(hash, password);',
    );
    assert.deepEqual(
        hasherProblems(t, { [HASHER_FILE]: early }).map((p) => [p.file, p.what]),
        [[HASHER_FILE, 'the hasher never verifies against DUMMY_HASH when it is handed no hash']],
    );
});

test('a login that branches before handing the hasher the user’s hash is reported', (t) => {
    const early = PORT_LOGIN.replace(
        'const ok = await deps.hasher.verify(user?.passwordHash ?? null, password);\n    if (user === null || !ok) {',
        "if (user === null) throw new AppError(401, 'INVALID_CREDENTIALS');\n    const ok = await deps.hasher.verify(user?.passwordHash ?? null, password);\n    if (!ok) {",
    );
    const problems = hasherProblems(t, { 'api/src/services/auth/auth-tokens.ts': early });
    assert.match(problems.map((p) => p.what).join(' '), /branches on user existence/);
});

test('a dummy hash in the hasher made with other parameters is reported against the hasher', (t) => {
    const problems = hasherProblems(t, { [HASHER_FILE]: HASHER.replace('m=65536', 'm=19456') });
    assert.deepEqual(
        problems.map((p) => p.file),
        [HASHER_FILE],
    );
    assert.match(problems[0].what, /DUMMY_HASH is m=19456/);
});

// ─── A code-first AppError, its status mapped by the HTTP adapter ───────────

const STATUS_MAP = `export const STATUS: Record<ErrorCode, number> = {
    ACCOUNT_LOCKED: 429,
    INVALID_CREDENTIALS: 401,
    INVALID_REFRESH_TOKEN: 401,
};
`;
const CODE_FIRST = TOKENS.replace(
    "throw new AppError(401, 'INVALID_CREDENTIALS');",
    "throw new AppError('INVALID_CREDENTIALS', 'Invalid email or password');",
);
const codeFirst = (t, tokens, map = STATUS_MAP) =>
    whats(tree(t, good({ 'api/src/services/auth/auth-tokens.ts': tokens, 'api/src/http/error-status.ts': map })));

test('a code-first AppError counts as a 401 where a status map gives its code 401', (t) => {
    assert.deepEqual(codeFirst(t, CODE_FIRST), []);
});

test('a code-first AppError whose code maps to another status is not a 401', (t) => {
    assert.deepEqual(
        codeFirst(t, CODE_FIRST, STATUS_MAP.replace('INVALID_CREDENTIALS: 401', 'INVALID_CREDENTIALS: 400')),
        ['login throws no 401'],
    );
});

test('two code-first 401 codes from login are reported', (t) => {
    const split = CODE_FIRST.replace(
        '    if (user === null || !ok) {',
        "    if (user === null) throw new AppError('INVALID_REFRESH_TOKEN');\n    if (user === null || !ok) {",
    );
    assert.match(codeFirst(t, split).join(' '), /login throws 2 different 401 codes/);
});

// ─── A throttle that is an adapter's methods ─────────────────────────────────

const THROTTLE_ADAPTER = `export function createRedisLoginThrottle(redis: Redis, logger: Logger): LoginThrottle {
    return {
        isLocked: async (key): Promise<boolean> => {
            try {
                return (await redis.exists(\`lock:\${key}\`)) === 1;
            } catch (err) {
                logger.warn({ err }, 'throttle check failed, allowing');
                return false;
            }
        },
        countFailure: async (key, windowSeconds): Promise<number> => {
            try {
                return await redis.incr(\`fail:\${key}\`);
            } catch (err) {
                logger.warn({ err }, 'recording a failure failed');
                return 0;
            }
        },
        async lock(key, seconds): Promise<void> {
            try {
                await redis.set(\`lock:\${key}\`, '1', 'EX', seconds);
            } catch (err) {
                logger.warn({ err }, 'locking failed');
            }
        },
        clear: async (key): Promise<void> => {
            try {
                await redis.del(\`fail:\${key}\`, \`lock:\${key}\`);
            } catch (err) {
                logger.warn({ err }, 'clearing failed');
            }
        },
    };
}
`;
const THROTTLE_PORT = `export interface LoginThrottle {
    isLocked(key: string): Promise<boolean>;
    countFailure(key: string, windowSeconds: number): Promise<number>;
    lock(key: string, seconds: number): Promise<void>;
    clear(key: string): Promise<void>;
}
`;
const ADAPTER_LOGIN = PORT_LOGIN.replace(
    'await assertLoginAllowed(emailIndex);',
    "if (await deps.throttle.isLocked(emailIndex)) throw new AppError(429, 'ACCOUNT_LOCKED');",
)
    .replace(
        'await recordLoginFailure(emailIndex);',
        'const count = await deps.throttle.countFailure(emailIndex, FAIL_WINDOW_S);\n        if (count >= 5) await deps.throttle.lock(emailIndex, 900);',
    )
    .replace('await clearLoginFailures(emailIndex);', 'await deps.throttle.clear(emailIndex);');
const ADAPTER_THROTTLE_FILE = 'api/src/adapters/redis/login-throttle.ts';
const adapterThrottle = (t, overrides = {}) =>
    run(
        tree(
            t,
            good({
                ...FACTORY_FILES,
                [HASHER_FILE]: HASHER,
                'api/src/services/auth/auth-tokens.ts': ADAPTER_LOGIN,
                'api/src/services/auth/ports.ts': THROTTLE_PORT,
                [ADAPTER_THROTTLE_FILE]: THROTTLE_ADAPTER,
                ...overrides,
            }),
        ),
        {
            auth: {
                ...FACTORY_OPTIONS.auth,
                hasherFile: HASHER_FILE,
                throttleFile: ADAPTER_THROTTLE_FILE,
                throttleFns: ['isLocked', 'countFailure', 'lock', 'clear'],
            },
        },
    );

test('a throttle made of an adapter’s methods is read method by method, its port’s signatures not counted as calls', (t) => {
    const { problems, counts } = adapterThrottle(t);
    assert.deepEqual(problems, []);
    assert.equal(counts.throttleCalls, 4);
});

test('an adapter method that rethrows from its catch is reported by name', (t) => {
    const closed = THROTTLE_ADAPTER.replace(
        "logger.warn({ err }, 'locking failed');",
        "logger.warn({ err }, 'locking failed');\n                throw err;",
    );
    assert.deepEqual(
        adapterThrottle(t, { [ADAPTER_THROTTLE_FILE]: closed }).problems.map((p) => p.what),
        ['lock() rethrows from its catch'],
    );
});

test('an adapter method that is gone is reported', (t) => {
    const gone = THROTTLE_ADAPTER.replace(/ {8}clear: async[\s\S]*? {8}\},\n/, '');
    assert.deepEqual(
        adapterThrottle(t, { [ADAPTER_THROTTLE_FILE]: gone }).problems.map((p) => p.what),
        ['clear() is gone'],
    );
});

test('a throttle method keyed by the raw email is reported on its first argument, whatever follows it', (t) => {
    const raw = ADAPTER_LOGIN.replace(
        'deps.throttle.countFailure(emailIndex, FAIL_WINDOW_S)',
        'deps.throttle.countFailure(email, FAIL_WINDOW_S)',
    );
    assert.deepEqual(
        adapterThrottle(t, { 'api/src/services/auth/auth-tokens.ts': raw }).problems.map((p) => p.what),
        ['countFailure() is keyed by `email`'],
    );
});

test('a longer name ending in a throttle method’s is not a throttle call', (t) => {
    const elsewhere = 'export function release(email: string): void {\n    unlock(email);\n}\n';
    const { problems, counts } = adapterThrottle(t, { 'api/src/services/release.ts': elsewhere });
    assert.deepEqual(problems, []);
    assert.equal(counts.throttleCalls, 4);
});

// ─── A hexagonal HTTP adapter, handed its config by the composition root ────

const HEX_APP = ENTRY.replace('config.trustProxyHops', 'deps.trustProxyHops')
    .replace('origin: config.corsOrigin', 'origin: deps.corsOrigin')
    .replace(/\nconst server = [\s\S]*$/, '\n');
const HEX_ROOT = `import { createServer } from 'node:http';

const app = createHttpApp({ auth, corsOrigin: config.corsOrigin, trustProxyHops: config.trustProxyHops });
const server = createServer(app);
server.headersTimeout = 60_000;
server.requestTimeout = 5 * 60_000;
`;
const HEX_ENTRY = 'api/src/adapters/http/app.ts';
const hexEntry = (t, overrides = {}, options = {}) =>
    run(tree(t, good({ [HEX_ENTRY]: HEX_APP, 'api/src/index.ts': HEX_ROOT, ...overrides })), {
        architecture: 'hexagonal',
        entry: HEX_ENTRY,
        ...options,
    }).problems.map((p) => [p.file, p.what]);

test('a hexagonal app reads the origin and hop count it is handed, and the root sets the timeouts', (t) => {
    assert.deepEqual(hexEntry(t), []);
});

test('a hexagonal root that hands over a literal origin is reported', (t) => {
    const literal = HEX_ROOT.replace('corsOrigin: config.corsOrigin', "corsOrigin: 'https://app.example.com'");
    assert.deepEqual(hexEntry(t, { 'api/src/index.ts': literal }), [
        ['api/src/index.ts', 'does not hand the adapters `corsOrigin: config.corsOrigin`'],
    ]);
});

test('a hexagonal app that trusts every proxy is reported, whatever its root hands it', (t) => {
    const trusting = HEX_APP.replace("app.set('trust proxy', deps.trustProxyHops);", "app.set('trust proxy', true);");
    assert.deepEqual(hexEntry(t, { [HEX_ENTRY]: trusting }), [[HEX_ENTRY, 'sets `trust proxy` to `true`']]);
});

test('a hexagonal app with a wildcard origin is reported once', (t) => {
    const wildcard = HEX_APP.replace('origin: deps.corsOrigin', "origin: '*'");
    assert.deepEqual(hexEntry(t, { [HEX_ENTRY]: wildcard }), [[HEX_ENTRY, 'does not set the CORS origin from config']]);
});

test('the timeouts are read from the hexagonal root, which creates the server', (t) => {
    const unbounded = HEX_ROOT.replace('server.headersTimeout = 60_000;\n', '');
    assert.deepEqual(hexEntry(t, { 'api/src/index.ts': unbounded }), [
        ['api/src/index.ts', 'does not set server.headersTimeout'],
    ]);
});

test('a layered app handed its origin is reported: only a hexagonal adapter is handed config', (t) => {
    const handed = ENTRY.replace('origin: config.corsOrigin', 'origin: deps.corsOrigin');
    assert.deepEqual(whats(tree(t, good({ 'api/src/index.ts': handed }))), [
        'does not set the CORS origin from config',
    ]);
});

test('a hexagonal root that is missing stops the gate', (t) => {
    const problems = hexEntry(t, {}, { compositionRoot: 'api/src/main.ts' });
    assert.deepEqual(problems, [['api/src/main.ts', 'not found (moved or renamed?)']]);
});

// ─── Token writes behind a hexagonal store adapter ───────────────────────────

const PORT_ROTATE = `export const makeRotateRefreshToken =
    (deps: RotateDeps) =>
    async (rawToken: string): Promise<Session> => {
        const tokenHash = sha256(rawToken);
        const record = await deps.refreshTokens.claim(tokenHash);
        if (record === null) {
            const family = await deps.refreshTokens.familyOf(tokenHash);
            if (family !== null) await deps.refreshTokens.revokeFamily(family.familyId);
            throw new AppError('INVALID_REFRESH_TOKEN');
        }
        return issueRefreshToken(record.userId, { expiresAt: record.expiresAt });
    };
`;
const TOKEN_STORE = `export function createPostgresRefreshTokenStore(db: Database): RefreshTokenStore {
    return {
        issue: async (record): Promise<void> => {
            await db.insertInto('refreshTokens').values(record).execute();
        },
        claim: async (tokenHash): Promise<RefreshTokenRecord | null> =>
            (await db
                .updateTable('refreshTokens')
                .set({ used: true })
                .where('tokenHash', '=', tokenHash)
                .where('used', '=', false)
                .returning(['userId', 'familyId', 'expiresAt'])
                .executeTakeFirst()) ?? null,
        familyOf: async (tokenHash): Promise<TokenFamily | null> =>
            (await db.selectFrom('refreshTokens').select(['familyId']).where('tokenHash', '=', tokenHash).executeTakeFirst()) ?? null,
        revokeFamily: async (familyId): Promise<void> => {
            await db.deleteFrom('refreshTokens').where('familyId', '=', familyId).execute();
        },
    };
}
`;
const PORT_REQUEST = `export const makeRequestPasswordReset =
    (deps: RequestDeps) =>
    async (email: string): Promise<void> => {
        const rawToken = crypto.randomBytes(32).toString('hex');
        await deps.resets.replace({ tokenHash: sha256(rawToken), userId, expiresAt });
    };
`;
const PORT_REDEEM = `export const makeResetPassword =
    (deps: ResetDeps) =>
    async (token: string, newPassword: string): Promise<void> => {
        const passwordHash = await deps.hasher.hash(newPassword);
        const userId = await deps.resets.redeem({ tokenHash: sha256(token), passwordHash });
        if (userId === null) throw new AppError('RESET_TOKEN_INVALID');
    };
`;
const RESET_STORE = `export function createPostgresPasswordResetStore(db: Database): PasswordResetStore {
    return {
        replace: async (reset): Promise<void> => {
            await db.transaction().execute(async (trx) => {
                await trx.deleteFrom('passwordResets').where('userId', '=', reset.userId).execute();
                await trx.insertInto('passwordResets').values(reset).execute();
            });
        },
        redeem: ({ tokenHash, passwordHash }): Promise<string | null> =>
            db.transaction().execute(async (trx) => {
                const reset = await trx.deleteFrom('passwordResets').where('tokenHash', '=', tokenHash).returning('userId').executeTakeFirst();
                if (reset === undefined) return null;
                await trx.updateTable('users').set({ passwordHash }).where('id', '=', reset.userId).execute();
                await trx.deleteFrom('refreshTokens').where('userId', '=', reset.userId).execute();
                return reset.userId;
            }),
    };
}
`;
const PORT_FILES = {
    'api/src/services/auth/auth-tokens.ts': PG_TOKENS.slice(
        0,
        PG_TOKENS.indexOf('export async function rotateRefreshToken'),
    ),
    'packages/core/src/auth/rotate-refresh-token.ts': PORT_ROTATE,
    'packages/core/src/auth/request-password-reset.ts': PORT_REQUEST,
    'packages/core/src/auth/reset-password.ts': PORT_REDEEM,
    'packages/adapters/src/postgres/refresh-token-store.ts': TOKEN_STORE,
    'packages/adapters/src/postgres/password-reset-store.ts': RESET_STORE,
};
const PORT_OPTIONS = {
    auth: {
        ...PG_OPTIONS.auth,
        rotateFile: 'packages/core/src/auth/rotate-refresh-token.ts',
        rotateFn: 'makeRotateRefreshToken',
        tokenStore: 'packages/adapters/src/postgres/refresh-token-store.ts',
        passwordReset: {
            ...PG_OPTIONS.auth.passwordReset,
            file: 'packages/core/src/auth/reset-password.ts',
            resetFn: 'makeResetPassword',
            requestFile: 'packages/core/src/auth/request-password-reset.ts',
            requestFn: 'makeRequestPasswordReset',
            store: 'packages/adapters/src/postgres/password-reset-store.ts',
        },
    },
};
const portProblems = (t, overrides = {}) =>
    inspectSecurityDrift({
        root: tree(t, pgFiles({ ...PORT_FILES, ...overrides })),
        ...PG_OPTIONS,
        ...PORT_OPTIONS,
    }).problems.map((p) => [p.file, p.what]);
const replacing = (rel, from, to) => {
    const source = PORT_FILES[rel];
    assert.ok(source.includes(from), `fixture ${rel} has ${from}`);
    return { [rel]: source.replace(from, to) };
};

test('token writes behind store adapters are read through the use cases’ calls into them', (t) => {
    assert.deepEqual(portProblems(t), []);
});

test('a store claim missing its used = false condition is reported against rotation', (t) => {
    const loose = replacing(
        'packages/adapters/src/postgres/refresh-token-store.ts',
        "\n                .where('used', '=', false)",
        '',
    );
    assert.deepEqual(portProblems(t, loose), [
        ['packages/core/src/auth/rotate-refresh-token.ts', 'rotation does not claim the old token atomically'],
    ]);
});

test('a rotation that stops calling the claiming method is reported, though the store still has it', (t) => {
    const unclaimed = replacing(
        'packages/core/src/auth/rotate-refresh-token.ts',
        'deps.refreshTokens.claim(tokenHash)',
        'deps.refreshTokens.familyOf(tokenHash)',
    );
    assert.deepEqual(portProblems(t, unclaimed), [
        ['packages/core/src/auth/rotate-refresh-token.ts', 'rotation does not claim the old token atomically'],
    ]);
});

test('a token store that inserts a raw token is reported', (t) => {
    const raw = replacing(
        'packages/adapters/src/postgres/refresh-token-store.ts',
        '.values(record)',
        '.values({ userId: record.userId, rawToken })',
    );
    assert.deepEqual(portProblems(t, raw), [
        ['api/src/services/auth/auth-tokens.ts', 'refresh tokens are not stored hashed'],
    ]);
});

test('a reset token handed to its store unhashed is reported', (t) => {
    const raw = replacing(
        'packages/core/src/auth/request-password-reset.ts',
        'tokenHash: sha256(rawToken)',
        'tokenHash: rawToken',
    );
    assert.deepEqual(portProblems(t, raw), [
        ['packages/core/src/auth/request-password-reset.ts', 'reset tokens are not hashed at rest'],
    ]);
});

test('a reset store that no longer deletes the user’s refresh tokens is reported against the reset', (t) => {
    const kept = replacing(
        'packages/adapters/src/postgres/password-reset-store.ts',
        "\n                await trx.deleteFrom('refreshTokens').where('userId', '=', reset.userId).execute();",
        '',
    );
    assert.deepEqual(portProblems(t, kept), [
        [
            'packages/core/src/auth/reset-password.ts',
            'completing a reset is not single-use, or does not revoke the sessions',
        ],
    ]);
});

test('a token store that is missing stops the gate', (t) => {
    const root = tree(t, pgFiles(PORT_FILES));
    fs.rmSync(path.join(root, 'packages/adapters/src/postgres/refresh-token-store.ts'));
    const { problems } = inspectSecurityDrift({ root, ...PG_OPTIONS, ...PORT_OPTIONS });
    assert.deepEqual(
        problems.map((p) => [p.file, p.what]),
        [['packages/adapters/src/postgres/refresh-token-store.ts', 'not found (moved or renamed?)']],
    );
});

test('a store whose revokeFamily deletes only the presented token is reported against rotation', (t) => {
    const narrow = replacing(
        'packages/adapters/src/postgres/refresh-token-store.ts',
        ".where('familyId', '=', familyId)",
        ".where('tokenHash', '=', familyId)",
    );
    assert.deepEqual(portProblems(t, narrow), [
        ['packages/core/src/auth/rotate-refresh-token.ts', 'the reuse branch does not revoke the whole token family'],
    ]);
});

test('a store call nested in another store call’s arguments is read too', (t) => {
    const nested = {
        ...replacing(
            'packages/core/src/auth/rotate-refresh-token.ts',
            'if (family !== null) await deps.refreshTokens.revokeFamily(family.familyId);',
            'if (family !== null) await deps.refreshTokens.logReplay(await deps.refreshTokens.revokeFamily(family.familyId));',
        ),
        ...replacing(
            'packages/adapters/src/postgres/refresh-token-store.ts',
            '        revokeFamily:',
            "        logReplay: async (familyId): Promise<void> => {\n            await db.insertInto('replays').values({ familyId }).execute();\n        },\n        revokeFamily:",
        ),
    };
    assert.deepEqual(portProblems(t, nested), []);
});

const MONGO_TOKEN_STORE = `export function createMongoRefreshTokenStore(tokens: Collection<RefreshTokenDoc>): RefreshTokenStore {
    return {
        claim: (tokenHash) =>
            tokens.findOneAndUpdate({ tokenHash, usedAt: { $exists: false } }, { $set: { usedAt: new Date() } }),
        familyOf: (tokenHash) => tokens.findOne({ tokenHash }, { projection: { familyId: 1 } }),
        revokeFamily: async (familyId) => {
            await tokens.deleteMany({ familyId });
        },
    };
}
`;
const MONGO_RESET_STORE = `export function createMongoPasswordResetStore(resets: Collection<ResetDoc>, tokens: Collection<RefreshTokenDoc>): PasswordResetStore {
    return {
        replace: async (reset) => {
            await resets.deleteMany({ userId: reset.userId });
            await resets.insertOne(reset);
        },
        redeem: async ({ tokenHash }) => {
            const reset = await resets.findOne({ tokenHash });
            if (reset === null) return null;
            const { deletedCount } = await resets.deleteOne({ tokenHash });
            if (deletedCount === 0) return null;
            await tokens.deleteMany({ userId: reset.userId });
            return reset.userId;
        },
    };
}
`;
const MONGO_PORT_FILES = {
    'packages/core/src/auth/rotate-refresh-token.ts': PORT_ROTATE,
    'packages/core/src/auth/request-password-reset.ts': PORT_REQUEST,
    'packages/core/src/auth/reset-password.ts': PORT_REDEEM,
    'packages/adapters/src/mongo/refresh-token-store.ts': MONGO_TOKEN_STORE,
    'packages/adapters/src/mongo/password-reset-store.ts': MONGO_RESET_STORE,
};
const MONGO_PORT_OPTIONS = {
    auth: {
        ...PORT_OPTIONS.auth,
        tokenStore: 'packages/adapters/src/mongo/refresh-token-store.ts',
        passwordReset: {
            ...PORT_OPTIONS.auth.passwordReset,
            store: 'packages/adapters/src/mongo/password-reset-store.ts',
        },
    },
};
const mongoPortProblems = (t, overrides = {}) =>
    run(tree(t, good({ ...MONGO_PORT_FILES, ...overrides })), MONGO_PORT_OPTIONS).problems.map((p) => [p.file, p.what]);

test('MongoDB store adapters are read through the use cases’ calls into them', (t) => {
    assert.deepEqual(mongoPortProblems(t), []);
});

test('a MongoDB reset store that inserts nothing, or keeps the user’s sessions, is reported', (t) => {
    const store = 'packages/adapters/src/mongo/password-reset-store.ts';
    assert.deepEqual(
        mongoPortProblems(t, { [store]: MONGO_RESET_STORE.replace('await resets.insertOne(reset);', '') }),
        [['packages/core/src/auth/request-password-reset.ts', 'reset tokens are not hashed at rest']],
    );
    assert.deepEqual(
        mongoPortProblems(t, {
            [store]: MONGO_RESET_STORE.replace('await tokens.deleteMany({ userId: reset.userId });', ''),
        }),
        [
            [
                'packages/core/src/auth/reset-password.ts',
                'completing a reset is not single-use, or does not revoke the sessions',
            ],
        ],
    );
});

// ─── A reset lifetime kept as a domain constant ──────────────────────────────

const SESSION_POLICY = `export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const RESET_TOKEN_TTL_MS = 60 * 60 * 1000;

export function resetExpiry(now: Date): Date {
    return new Date(now.getTime() + RESET_TOKEN_TTL_MS);
}
`;
const POLICY_FILE = 'packages/core/src/domain/auth/session.ts';
const POLICY_OPTIONS = {
    auth: {
        ...FACTORY_OPTIONS.auth,
        passwordReset: { ...FACTORY_OPTIONS.auth.passwordReset, ttlKey: 'RESET_TOKEN_TTL_MS', ttlFile: POLICY_FILE },
    },
};
const policyProblems = (t, policy) =>
    run(tree(t, good({ ...FACTORY_FILES, [POLICY_FILE]: policy })), POLICY_OPTIONS).problems.map((p) => [
        p.file,
        p.what,
    ]);

test('a reset lifetime kept as a domain constant is read from its own file', (t) => {
    assert.deepEqual(policyProblems(t, SESSION_POLICY), []);
});

test('a domain constant longer than an hour is reported against its file', (t) => {
    assert.deepEqual(policyProblems(t, SESSION_POLICY.replace('= 60 * 60 * 1000;', '= 24 * 60 * 60 * 1000;')), [
        [POLICY_FILE, 'reset tokens live for 86400000 ms'],
    ]);
});

test('a constant whose name only ends in the key is not the lifetime', (t) => {
    const renamed = SESSION_POLICY.replaceAll('RESET_TOKEN_TTL_MS', 'MAX_RESET_TOKEN_TTL_MS');
    assert.deepEqual(policyProblems(t, renamed), [[POLICY_FILE, 'RESET_TOKEN_TTL_MS is not set']]);
});

test('a lifetime file that is missing stops the gate', (t) => {
    const { problems } = run(tree(t, good(FACTORY_FILES)), POLICY_OPTIONS);
    assert.deepEqual(
        problems.map((p) => [p.file, p.what]),
        [[POLICY_FILE, 'not found (moved or renamed?)']],
    );
});
