/** What the shared group reads: the Express entry, the config, the auth surface and the edge. */
import type { Architecture } from '../../../../eslint/architecture.ts';

/** The auth surface: the files the credential rules read, and the names inside them. */
export type AuthSurface = {
    /** Where the refresh cookie is set. */
    cookieFile: string;
    /** The function header, when it is not `function setRefreshCookie`. */
    cookieFn?: string;
    /** The scoped cookie path. Defaults to `/api/auth`. */
    cookiePath?: string;
    /** Login, rotation and `DUMMY_HASH`. */
    tokensFile: string;
    /**
     * Where `DUMMY_HASH` and the `argon2.verify` that falls back to it live, when not in
     * `tokensFile`: a hexagonal backend keeps them in its password-hasher adapter, and login
     * verifies through the port (`hasher.verify(user?.passwordHash ?? null, password)`).
     */
    hasherFile?: string;
    /** Exported login function, declared or a `const` factory. Defaults to `loginUser`. */
    loginFn?: string;
    /** Where rotation lives, when not in `tokensFile`: a hexagonal core keeps each use case in its own file. */
    rotateFile?: string;
    /** Exported rotation function, declared or a `const` factory. Defaults to `rotateRefreshToken`. */
    rotateFn?: string;
    /**
     * The adapter that stores refresh tokens, in a hexagonal backend. Rotation's calls into it
     * (`refreshTokens.claim(…)`) are read with the method's body at the call, and none of its
     * inserts may write a raw token.
     */
    tokenStore?: string;
    /** The call rotation issues the replacement through. Defaults to `issueRefreshToken`. */
    issueFn?: string;
    /** The throttle's functions. Its own call sites are exempt from the derived-key rule. */
    throttleFile: string;
    /**
     * The throttle's functions, declared or an adapter's methods (`isLocked: async (key) => …`).
     * Defaults to `assertLoginAllowed`, `recordLoginFailure` and `clearLoginFailures`.
     */
    throttleFns?: string[];
    /** Where the password schema lives. */
    schemasFile: string;
    /** The schema's name. Defaults to `passwordSchema`. */
    passwordSchema?: string;
    /**
     * The request sanitizer, and the prefix of its strip helpers (`stripUnsafeKeys` → `strip`).
     * It strips what it finds and refuses the request when it found anything.
     */
    sanitizer: { file: string; fn: string; strip?: string };
    /** The auth middleware's name, for the unauthenticated-mount rule. Defaults to `requireAuth`. */
    requireAuth?: string;
    /** Where `escapeHtml` lives. Omit where the server renders no HTML. */
    escapeHtmlFile?: string;
    /** Password reset, and the config key holding its TTL. Omit where there is no reset flow. */
    passwordReset?: PasswordReset;
};

/** The reset flow: where a token is redeemed and where it is issued, and how long it lives. */
export type PasswordReset = {
    /** Where the token is redeemed. */
    file: string;
    /** The config key, or the constant, holding the token's lifetime. */
    ttlKey: string;
    /** Where `ttlKey` is set, when not in `config`: a hexagonal core keeps it as a domain constant. */
    ttlFile?: string;
    /** The redeeming function, declared or a `const` factory. Defaults to `resetPassword`. */
    resetFn?: string;
    /** Where the token is issued, when not in `file`. */
    requestFile?: string;
    /** The issuing function. Defaults to `forgotPassword`. */
    requestFn?: string;
    /**
     * The adapter that stores reset tokens, in a hexagonal backend. The reset's calls into it are
     * read with the method's body at the call, and the issuing function must hand it `tokenHash`
     * already hashed.
     */
    store?: string;
};

/** An unauthenticated `sendFile` route and the controls that stand in for its authentication. */
export type FileRoute = {
    file: string;
    why: string;
    originCheck?: RegExp;
    /**
     * Where the route's path-segment schema is declared, when it is not in the
     * route file: a contract that keeps every request schema in a shared package
     * (`api-standards`' `contract`) forbids one there. The route must hand the
     * validator `params: <schema>`, and the schema must give each `:segment` a
     * `z.string().regex(…)`.
     */
    params?: { file: string; schema: string };
};

export type SharedSecurityOptions = {
    /** The Express entry: helmet, cors, trust proxy, the timeouts, the mounts. */
    entry: string;
    /**
     * How the backend is built, from larry.config.ts. A hexagonal HTTP adapter is handed its CORS
     * origin and hop count, and the composition root creates the server and sets its timeouts.
     */
    architecture: Architecture | null;
    /** A hexagonal backend's composition root. Defaults to `api/src/index.ts`. */
    compositionRoot?: string;
    /** The config module: Argon2 parameters, TTLs, the hop-count schema. */
    config: string;
    /** The shared env module holding `DEV_PLACEHOLDERS`. */
    envModule: string;
    /** Every shipped backend tree — JWT calls, throttle call sites. Tests are skipped. */
    backendDirs: string[];
    auth: AuthSurface;
    /** The reverse-proxy config, when the repo ships one. */
    nginx?: string;
    /** The Traefik TLS floor, when the repo ships one. */
    traefik?: { tlsOption: string; ingress: string; optionName: string };
    /** Mounts that are open by design. Omit where auth is applied inside each router. */
    unauthenticatedMounts?: string[];
    /** Unauthenticated `sendFile` routes, why each one is open, and how it checks the origin. */
    fileRoutes?: FileRoute[];
    /** Names that hold a submitted credential. Defaults cover email/username/password/identifier/phone. */
    credentials?: string[];
    /** Calls that make a credential safe to store. Defaults cover blind indexes and hashes. */
    derivations?: string[];
};

/** The three functions a login throttle is made of. */
export const THROTTLE_FNS = ['assertLoginAllowed', 'recordLoginFailure', 'clearLoginFailures'];
