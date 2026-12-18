/**
 * The full-stack family's roles. Its source is in workspaces rather than folders, so its
 * layout is built apart from the single-package families'; presets.ts re-exports it.
 */
import type { Architecture } from './architecture.ts';

/**
 * A full-stack monorepo's workspaces, by the role each plays. Every full-stack rule is
 * written against a role, not a folder name, so a new workspace is one entry here and
 * every rule for its role reaches it. Each is a directory holding a `src/`.
 */
export type FullstackWorkspaces = {
    /** The browser app: Vue, React or Angular. */
    frontend: string;
    /** The HTTP service: routes, middleware, the websocket gateway. */
    api: string;
    /** Node processes outside the request cycle — a queue consumer, a feed ingestor, a scheduled role. */
    services: string[];
    /** Framework-neutral packages the other workspaces import. */
    shared: string[];
    /** A hexagonal backend's core: the domain and the use cases, which know no technology. */
    core?: string;
    /** A hexagonal backend's driven adapters, one folder per outside system. */
    adapters?: string;
};

/** Each role's source as globs — what the full-stack rules are given. */
export type FullstackLayout = {
    workspaces: FullstackWorkspaces;
    /** The frontend's TypeScript and components. */
    frontend: string[];
    /** The frontend's components alone. */
    vue: string[];
    api: string[];
    services: string[];
    /** A hexagonal backend's core, empty in a layered one. */
    core: string[];
    /** A hexagonal backend's driven adapters, empty in a layered one. */
    adapters: string[];
    /** The api, every service, and a hexagonal backend's core and adapters: the Node side. */
    backend: string[];
    shared: string[];
    /** Every workspace's shipped code. */
    source: string[];
};

/** The four the family started with. A project overrides any role with `larry({ workspaces })`. */
export const FULLSTACK_WORKSPACES: FullstackWorkspaces = {
    frontend: 'frontend',
    api: 'api',
    services: ['worker'],
    shared: ['packages/shared'],
};

/** The two packages a hexagonal backend adds, as its standard lays them out. */
export const HEXAGONAL_WORKSPACES = { core: 'packages/core', adapters: 'packages/adapters' } as const;

/**
 * @param architecture How the backend is built: a hexagonal one has a core and adapters,
 *   at HEXAGONAL_WORKSPACES unless the project moves them. `larry()` refuses either role
 *   named for a layered backend.
 */
export const fullstackLayout = (
    workspaces: Partial<FullstackWorkspaces> = {},
    architecture: Architecture | null = 'layered',
): FullstackLayout => {
    const resolved = {
        ...FULLSTACK_WORKSPACES,
        ...(architecture === 'hexagonal' ? HEXAGONAL_WORKSPACES : {}),
        ...workspaces,
    };
    const api = [nodeSource(resolved.api)];
    const services = resolved.services.map(nodeSource);
    const core = resolved.core === undefined ? [] : [nodeSource(resolved.core)];
    const adapters = resolved.adapters === undefined ? [] : [nodeSource(resolved.adapters)];
    const shared = resolved.shared.map(nodeSource);
    const frontend = [`${resolved.frontend}/src/**/*.{ts,tsx,vue}`];
    const backend = [...api, ...services, ...core, ...adapters];
    return {
        workspaces: resolved,
        frontend,
        vue: [`${resolved.frontend}/src/**/*.vue`],
        api,
        services,
        core,
        adapters,
        backend,
        shared,
        source: [...frontend, ...backend, ...shared],
    };
};

const nodeSource = (dir: string): string => `${dir}/src/**/*.ts`;
