/**
 * What larry.config.ts's types accept and reject. Compiled by `npm run typecheck`, never
 * run: each `@ts-expect-error` fails the build if the line under it stops being an error.
 */
import { defineConfig, type GatesConfig } from '../../src/config.ts';

/** The gates every family runs that have a required option. */
const REQUIRED: GatesConfig<'library'> = {
    'code-style': { scan: ['src'] },
    'declaration-order': { sourceRoots: ['src'] },
    'duplication': { scan: ['src'], ceilings: { typescript: 2 } },
    'licenses': { distribution: 'closed' },
};

// A family's gates, each with its own options or a reason to skip it.
defineConfig({
    family: 'api',
    database: 'mongo',
    architecture: 'layered',
    gates: {
        ...REQUIRED,
        'testing': { skip: 'invented for the type test' },
        'docker': { skip: 'invented for the type test' },
        'api-standards': { skip: 'invented for the type test' },
        'ws-standards': { skip: 'invented for the type test' },
        'metrics': { skip: 'invented for the type test' },
        'db-drift': { skip: 'invented for the type test' },
        'env-drift': { skip: 'invented for the type test' },
        'security-drift': { skip: 'invented for the type test' },
    },
});

// A gate with no required option may be left out.
defineConfig({ family: 'library', gates: REQUIRED });

// @ts-expect-error -- `licenses` has no default distribution, so it cannot be left out.
defineConfig({ family: 'library', gates: { ...REQUIRED, licenses: undefined } });

defineConfig({
    family: 'library',
    // @ts-expect-error -- `duplication` is missing its required `ceilings`.
    gates: { ...REQUIRED, duplication: { scan: ['src'] } },
});

defineConfig({
    family: 'library',
    gates: {
        ...REQUIRED,
        // @ts-expect-error -- not a distribution.
        licenses: { distribution: 'proprietary' },
    },
});

defineConfig({
    family: 'library',
    gates: {
        ...REQUIRED,
        // @ts-expect-error -- a library has no frontend, so it does not run i18n.
        i18n: { skip: 'no UI' },
    },
});

defineConfig({
    family: 'library',
    gates: {
        ...REQUIRED,
        // @ts-expect-error -- `root` is where the config sits, not an option.
        secrets: { root: '..' },
    },
});

// The base family runs only the gates every family runs, and names its release scheme and Node major.
defineConfig({ family: 'base', versioning: 'calver', nodeMajor: 26, gates: REQUIRED });

// @ts-expect-error -- base is for no one kind of project, so it has no scheme to fall back on.
defineConfig({ family: 'base', nodeMajor: 26, gates: REQUIRED });

// @ts-expect-error -- not a scheme.
defineConfig({ family: 'base', versioning: 'romver', nodeMajor: 26, gates: REQUIRED });

// @ts-expect-error -- a library is pinned in its consumers' manifests, so its family fixes semver.
defineConfig({ family: 'library', versioning: 'calver', gates: REQUIRED });

// @ts-expect-error -- nor a Node major to fall back on.
defineConfig({ family: 'base', versioning: 'calver', gates: REQUIRED });

// @ts-expect-error -- not one of the two newest LTS majors.
defineConfig({ family: 'base', versioning: 'calver', nodeMajor: 22, gates: REQUIRED });

// @ts-expect-error -- a library's family fixes the LTS before the newest.
defineConfig({ family: 'library', nodeMajor: 26, gates: REQUIRED });

defineConfig({
    family: 'base',
    versioning: 'semver',
    nodeMajor: 24,
    gates: {
        ...REQUIRED,
        // @ts-expect-error -- the base family assumes no test runner, so it does not run testing.
        testing: { skip: 'invented for the type test' },
    },
});

// @ts-expect-error -- not a family.
defineConfig({ family: 'cli', gates: {} });

// The README's example, as written there.
defineConfig({
    family: 'library',
    gates: {
        'code-style': { scan: ['src', 'test'] },
        'duplication': { scan: ['src'], ceilings: { typescript: 2 } },
        'licenses': { distribution: 'closed' },
        'publish': { skip: 'Private until 1.0, so there is no tarball to check yet.' },
    },
});

// The README's base example under Versioning, as written there.
defineConfig({
    family: 'base',
    // 'semver' if someone can stay on an old copy, 'calver' if everyone gets the latest.
    versioning: 'calver',
    // See Node major, below.
    nodeMajor: 26,
    gates: {
        'code-style': { scan: ['src'] },
        'duplication': { scan: ['src'], ceilings: { typescript: 2 } },
        'licenses': { distribution: 'open' },
    },
});

/** The gates a single-page app runs that have a required option, whichever way it is styled. */
const APP_REQUIRED = {
    ...REQUIRED,
    'contrast': { skip: 'invented for the type test' },
    'html-standards': { skip: 'invented for the type test' },
    'i18n': { skip: 'invented for the type test' },
    'testing': { skip: 'invented for the type test' },
};

/** The Tailwind gate as the README configures it. */
const TAILWIND = {
    'tailwind-standards': {
        styles: 'src/styles',
        src: 'src',
        mainScript: 'src/main.ts',
        viteConfigs: ['vite.config.ts'],
    },
};

/** What an SPA names besides its styling. */
const SPA_CHOICES = { frontend: 'vue', database: 'none' } as const;

// An app styled with Tailwind runs the Tailwind gate and no SCSS gate; one on SCSS, the reverse.
defineConfig({ family: 'spa', ...SPA_CHOICES, styling: 'tailwind', gates: { ...APP_REQUIRED, ...TAILWIND } });
// @ts-expect-error -- the Tailwind gate has required options, so it is configured or skipped.
defineConfig({ family: 'spa', ...SPA_CHOICES, styling: 'tailwind', gates: APP_REQUIRED });
defineConfig({
    family: 'spa',
    ...SPA_CHOICES,
    styling: 'tailwind',
    gates: {
        ...APP_REQUIRED,
        ...TAILWIND,
        // @ts-expect-error -- Tailwind replaces the SCSS this gate reads.
        'scss-standards': { skip: 'invented for the type test' },
    },
});
defineConfig({
    family: 'spa',
    ...SPA_CHOICES,
    styling: 'scss',
    gates: { ...APP_REQUIRED, 'scss-standards': { skip: 'invented for the type test' } },
});
defineConfig({
    family: 'spa',
    ...SPA_CHOICES,
    styling: 'scss',
    gates: {
        ...APP_REQUIRED,
        'scss-standards': { skip: 'invented for the type test' },
        // @ts-expect-error -- an SCSS app has no Tailwind theme to read.
        'tailwind-standards': { skip: 'invented for the type test' },
    },
});

// @ts-expect-error -- not a styling.
defineConfig({ family: 'spa', ...SPA_CHOICES, styling: 'css-modules', gates: { ...APP_REQUIRED, ...TAILWIND } });

// @ts-expect-error -- an app names how it is styled: SCSS is no default.
defineConfig({ family: 'spa', ...SPA_CHOICES, gates: { ...APP_REQUIRED, 'scss-standards': { skip: 'invented' } } });

// @ts-expect-error -- an app names its framework: Vue is no default.
defineConfig({
    family: 'spa',
    styling: 'scss',
    database: 'none',
    gates: { ...APP_REQUIRED, 'scss-standards': { skip: 'invented' } },
});

// A base project with a frontend names how it is styled too. A union saying so would stop the other families' styling being inferred, so only `larry check` refuses one without.
defineConfig({
    family: 'base',
    versioning: 'calver',
    nodeMajor: 26,
    frontend: 'react',
    styling: 'scss',
    gates: REQUIRED,
});

// @ts-expect-error -- a library has no frontend to style.
defineConfig({ family: 'library', styling: 'scss', gates: REQUIRED });

/** The gates an API runs that have a required option, whatever it stores data in. */
const API_REQUIRED = {
    ...REQUIRED,
    'testing': { skip: 'invented for the type test' },
    'api-standards': { skip: 'invented for the type test' },
    'env-drift': { skip: 'invented for the type test' },
    'security-drift': { skip: 'invented for the type test' },
    'ws-standards': { skip: 'invented for the type test' },
};

// A backend that stores its data in MongoDB runs the database gate.
defineConfig({
    family: 'api',
    database: 'mongo',
    architecture: 'layered',
    gates: { ...API_REQUIRED, 'db-drift': { skip: 'invented for the type test' } },
});
defineConfig({
    family: 'fullstack',
    frontend: 'vue',
    styling: 'scss',
    database: 'mongo',
    architecture: 'layered',
    gates: {
        ...APP_REQUIRED,
        ...API_REQUIRED,
        'scss-standards': { skip: 'invented for the type test' },
        'db-drift': { skip: 'invented for the type test' },
    },
});
// @ts-expect-error -- the database gate has required options, so it is configured or skipped.
defineConfig({ family: 'api', database: 'mongo', architecture: 'layered', gates: API_REQUIRED });

// @ts-expect-error -- a backend names what it stores its data in: MongoDB is no default.
defineConfig({ family: 'api', architecture: 'layered', gates: { ...API_REQUIRED, 'db-drift': { skip: 'invented' } } });

// One with no database runs no database gate.
defineConfig({ family: 'api', database: 'none', architecture: 'layered', gates: API_REQUIRED });
defineConfig({
    family: 'api',
    database: 'none',
    architecture: 'layered',
    gates: {
        ...API_REQUIRED,
        // @ts-expect-error -- there is no database to drift.
        'db-drift': { skip: 'invented for the type test' },
    },
});

// Each database is offered its own drift options.
const POSTGRES_DRIFT = {
    migrationsDir: 'db/migrations',
    testsDir: 'db/__tests__',
    checksums: 'db/migrations/.checksums.json',
    architecture: 'db/docs/architecture.md',
    examplesDir: 'db/docs/examples',
    typesFile: 'db/types.generated.ts',
    dbModules: ['src/lib/db.ts'],
};
defineConfig({
    family: 'api',
    database: 'postgres',
    architecture: 'layered',
    gates: { ...API_REQUIRED, 'db-drift': POSTGRES_DRIFT },
});
// @ts-expect-error -- the database gate has required options, so it is configured or skipped.
defineConfig({ family: 'api', database: 'postgres', architecture: 'layered', gates: API_REQUIRED });
defineConfig({
    family: 'api',
    database: 'postgres',
    architecture: 'layered',
    gates: {
        ...API_REQUIRED,
        // @ts-expect-error -- an index manifest is MongoDB's: Postgres creates its indexes in migrations.
        'db-drift': { ...POSTGRES_DRIFT, manifest: 'src/db/indexes.ts' },
    },
});
defineConfig({
    family: 'api',
    database: 'mongo',
    architecture: 'layered',
    gates: {
        ...API_REQUIRED,
        // @ts-expect-error -- MongoDB's options are its own: a Postgres set leaves out the manifest.
        'db-drift': POSTGRES_DRIFT,
    },
});

// @ts-expect-error -- not a database larry knows.
defineConfig({ family: 'api', database: 'sqlite', architecture: 'layered', gates: API_REQUIRED });

/** An SCSS app's required gates. */
const SPA_REQUIRED = { ...APP_REQUIRED, 'scss-standards': { skip: 'invented for the type test' } };

/** What an SCSS Vue app names besides its database. */
const VUE_SCSS = { frontend: 'vue', styling: 'scss' } as const;

// An SPA stores its data in Supabase or in nothing, and says which. Supabase's drift gate needs nothing named.
defineConfig({ family: 'spa', ...VUE_SCSS, database: 'none', gates: SPA_REQUIRED });
defineConfig({ family: 'spa', ...VUE_SCSS, database: 'supabase', gates: SPA_REQUIRED });
defineConfig({ family: 'spa', ...VUE_SCSS, database: 'supabase', gates: { ...SPA_REQUIRED, 'db-drift': {} } });
// @ts-expect-error -- an SPA names whether it has a database.
defineConfig({ family: 'spa', ...VUE_SCSS, gates: SPA_REQUIRED });
defineConfig({
    family: 'spa',
    ...VUE_SCSS,
    database: 'supabase',
    gates: {
        ...SPA_REQUIRED,
        // @ts-expect-error -- the Supabase CLI fixes every path.
        'db-drift': { migrationsDir: 'db/migrations' },
    },
});
defineConfig({
    family: 'spa',
    ...VUE_SCSS,
    database: 'none',
    gates: {
        ...SPA_REQUIRED,
        // @ts-expect-error -- without Supabase there is no database to drift.
        'db-drift': {},
    },
});
// @ts-expect-error -- an SPA has no backend for MongoDB.
defineConfig({ family: 'spa', ...VUE_SCSS, database: 'mongo', gates: SPA_REQUIRED });
// @ts-expect-error -- Supabase is an SPA's: a backend names its own database.
defineConfig({ family: 'api', database: 'supabase', architecture: 'layered', gates: API_REQUIRED });

/** A full-stack project's required gates. */
const FULLSTACK_REQUIRED = { ...SPA_REQUIRED, ...API_REQUIRED, 'db-drift': { skip: 'invented for the type test' } };

/** What a full-stack Vue app on MongoDB names besides its architecture. */
const FULLSTACK_CHOICES = { ...VUE_SCSS, database: 'mongo' } as const;

// A backend names how it is built, and only the full-stack family has room for a hexagonal core.
defineConfig({
    family: 'api',
    database: 'mongo',
    architecture: 'layered',
    gates: { ...API_REQUIRED, 'db-drift': { skip: 'invented' } },
});
defineConfig({ family: 'fullstack', ...FULLSTACK_CHOICES, architecture: 'layered', gates: FULLSTACK_REQUIRED });
defineConfig({ family: 'fullstack', ...FULLSTACK_CHOICES, architecture: 'hexagonal', gates: FULLSTACK_REQUIRED });
// @ts-expect-error -- layered is no default: a backend says how it is built.
defineConfig({ family: 'fullstack', ...FULLSTACK_CHOICES, gates: FULLSTACK_REQUIRED });
// @ts-expect-error -- an api project says so too, though layered is its only choice.
defineConfig({ family: 'api', database: 'mongo', gates: { ...API_REQUIRED, 'db-drift': { skip: 'invented' } } });
defineConfig({
    family: 'api',
    database: 'mongo',
    // @ts-expect-error -- an api project is one package, so it has no room for a core package.
    architecture: 'hexagonal',
    gates: { ...API_REQUIRED, 'db-drift': { skip: 'invented' } },
});
// @ts-expect-error -- an SPA has no backend to build.
defineConfig({ family: 'spa', ...VUE_SCSS, database: 'none', architecture: 'layered', gates: SPA_REQUIRED });
// @ts-expect-error -- not an architecture larry knows.
defineConfig({ family: 'fullstack', ...FULLSTACK_CHOICES, architecture: 'onion', gates: FULLSTACK_REQUIRED });
// db-drift's own `architecture`, the path of a document, is not the project's.
defineConfig({
    family: 'api',
    database: 'postgres',
    architecture: 'layered',
    gates: { ...API_REQUIRED, 'db-drift': POSTGRES_DRIFT },
});
