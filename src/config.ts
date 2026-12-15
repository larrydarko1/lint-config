/**
 * The shape of `larry.config.ts`: a project's family, and the options for each gate it
 * runs, in one file `larry check` reads. The types come from the gates themselves, so
 * the editor offers each gate's own options, a gate the family does not run is an
 * error, and a gate with a required option cannot be left out.
 */
import type { ARCHITECTURES, Architecture, ArchitectureFamily } from './eslint/architecture.ts';
import type { BACKEND_FAMILIES, DATABASES, Database, DatabaseFamily } from './eslint/database.ts';
import type { AppFamily, Frontend, Styling } from './eslint/frontend.ts';
import type { PresetName } from './eslint/presets.ts';
import type { NodeMajor } from './gates/lib/node-major.ts';
import type { Versioning } from './gates/lib/versioning.ts';
import type { FactsTaken, FamilyGate, GateName, GateOptions } from './gates/registry.ts';

/** A gate the project does not run, and why. The reason prints each time `larry check` skips it. */
export type SkippedGate = { skip: string };

/**
 * `root` is where the config sits; a gate is never pointed somewhere else from it. A project
 * fact comes from the config's top level, so one value reaches every gate that reads it.
 */
type ConfiguredOptions<TName extends GateName, TDatabase = Database | null> = ForDatabase<
    GateOptions<TName>,
    TDatabase
>;

/**
 * A gate's options as larry.config.ts writes them. A gate whose options differ by database
 * (db-drift) takes them as one set per database, and a project is offered its database's.
 */
type ForDatabase<TOptions, TDatabase> = TOptions extends { database: infer TStored }
    ? TDatabase extends TStored
        ? Omit<TOptions, 'root' | FactsTaken<TOptions>>
        : never
    : Omit<TOptions, 'root' | FactsTaken<TOptions>>;

/** A gate with no required option may be left out, and then runs on its defaults. */
type Optional<TName extends GateName, TDatabase = Database | null> =
    Partial<ConfiguredOptions<TName, TDatabase>> extends ConfiguredOptions<TName, TDatabase> ? TName : never;

/** What larry.config.ts writes for the database: one by name, or `'none'` for a project without one. */
export type StatedDatabase = Database | 'none';

/** The databases under which `TName` has an option only the project can give. */
export type RequiredUnder<TName extends GateName> = {
    [TDatabase in StatedDatabase]: TName extends Optional<TName, Stored<TDatabase>> ? never : TDatabase;
}[StatedDatabase];

/** The gates with an option only the project can give, under some database, which larry.config.ts must therefore name, if only to skip them. */
export type RequiredGate = {
    [TName in GateName]: [RequiredUnder<TName>] extends [never] ? never : TName;
}[GateName];

/** The gates a project runs, from how it is styled and what it stores data in. */
type Runs<TFamily extends PresetName, TStyling extends Styling, TDatabase extends StatedDatabase> = FamilyGate<
    TFamily,
    TStyling,
    Stored<TDatabase>
>;

export type GatesConfig<
    TFamily extends PresetName,
    TStyling extends Styling = 'scss',
    TDatabase extends StatedDatabase = DefaultDatabase<TFamily>,
> = {
    [TName in Runs<TFamily, TStyling, TDatabase> as TName extends Optional<TName, Stored<TDatabase>> ? never : TName]:
        ConfiguredOptions<TName, Stored<TDatabase>> | SkippedGate;
} & {
    [TName in Runs<TFamily, TStyling, TDatabase> as TName extends Optional<TName, Stored<TDatabase>> ? TName : never]?:
        ConfiguredOptions<TName, Stored<TDatabase>> | SkippedGate;
};

/** The database a gate is given for what larry.config.ts states. */
type Stored<TDatabase extends StatedDatabase> = TDatabase extends 'none' ? null : TDatabase;

/** What a project of `TFamily` stores its data in when larry.config.ts names none: MongoDB for a backend. */
type DefaultDatabase<TFamily extends PresetName> = TFamily extends (typeof BACKEND_FAMILIES)[number] ? 'mongo' : 'none';

/** The databases a project of `TFamily` may name, `'none'` among them. */
type DatabaseFor<TFamily extends PresetName> =
    | {
          [TDatabase in Database]: TFamily extends (typeof DATABASES)[TDatabase]['families'][number]
              ? TDatabase
              : never;
      }[Database]
    | 'none';

/** What a project ships fixes how its releases are numbered and which Node it is written for, so only base names them. */
type BaseChoices<TFamily extends PresetName> = TFamily extends 'base'
    ? {
          /** How releases are numbered: `semver` if someone can stay on an old copy, `calver` if everyone gets the latest. */
          versioning: Versioning;
          /** The Node major the code is written for: the newest LTS, or the one before it for a package its consumers need a year to follow. */
          nodeMajor: NodeMajor;
      }
    : {
          /** Fixed by the family: semver for apps, extensions and libraries, calver for web apps and APIs. */
          versioning?: never;
          /** Fixed by the family: the newest LTS for apps and services, the one before it for libraries, the one Electron or VS Code bundles. */
          nodeMajor?: never;
      };

/** Only a family that ships a frontend has a framework and a styling to name, and a base project that has one. */
type AppChoices<TFamily extends PresetName, TStyling extends Styling> = TFamily extends AppFamily
    ? {
          /** The framework the frontend is built with, `vue` when left out. ESLint's `larry()` reads it from here too, so write it as a string. */
          frontend?: Frontend;
          /** How the frontend is styled, `scss` when left out. It decides which styling gate runs, and ESLint's `larry()` reads it too, so write it as a string. */
          styling?: TStyling;
      }
    : TFamily extends 'base'
      ? {
            /** The framework the code in `paths.browser` is built with, if it has one: none when left out. ESLint's `larry()` reads it from here too, so write it as a string. */
            frontend?: Frontend;
            /** How that frontend is styled, `scss` when left out. Only beside `frontend`. ESLint's `larry()` reads it from here too, so write it as a string. */
            styling?: TStyling;
        }
      : {
            /** The family has no frontend. */
            frontend?: never;
            /** The family has no frontend to style. */
            styling?: never;
        };

/** Only a family some database is for has one to name. */
type DatabaseChoices<TFamily extends PresetName, TDatabase extends StatedDatabase> = TFamily extends DatabaseFamily
    ? {
          /** What the project stores its data in: `mongo` when a backend leaves it out, none when an SPA does; `'none'` for one with no database. It decides which database gates run, and ESLint's `larry()` reads it too, so write it as a string. */
          database?: TDatabase & DatabaseFor<TFamily>;
      }
    : {
          /** No database is for the family. */
          database?: never;
      };

/** Only a family with a backend says how it is built, and only the full-stack one has room for a hexagonal core. */
type ArchitectureChoices<TFamily extends PresetName> = TFamily extends ArchitectureFamily
    ? {
          /** How the backend is built: `layered` when left out, or `hexagonal`, a core package with ports and adapters around it. It decides which architecture rules run, and ESLint's `larry()` reads it too, so write it as a string. */
          architecture?: {
              [TArchitecture in Architecture]: TFamily extends (typeof ARCHITECTURES)[TArchitecture]['families'][number]
                  ? TArchitecture
                  : never;
          }[Architecture];
      }
    : {
          /** The family has no backend. */
          architecture?: never;
      };

export type LarryConfig<
    TFamily extends PresetName = PresetName,
    TStyling extends Styling = 'scss',
    TDatabase extends StatedDatabase = DefaultDatabase<TFamily>,
> = {
    /** Which family's gates `larry check` runs: the same name as the ESLint preset. */
    family: TFamily;
    /** Each gate's options, keyed by its name in the README's gate table. */
    gates: GatesConfig<TFamily, TStyling, TDatabase>;
} & BaseChoices<TFamily> &
    AppChoices<TFamily, TStyling> &
    DatabaseChoices<TFamily, TDatabase> &
    ArchitectureChoices<TFamily>;

/** Where `larry` looks for the config, in this order, at the repository root. Node strips a `.ts` config's types itself. */
export const CONFIG_FILES = ['larry.config.ts', 'larry.config.js'];

/**
 * Types `larry.config.ts`. It returns the config as given; `larry check` validates it again when it runs.
 * The family, styling and database are read from `family`, `styling` and `database` alone, so gates typed for another cannot widen them.
 */
export function defineConfig<
    TFamily extends PresetName,
    TStyling extends Styling = 'scss',
    TDatabase extends StatedDatabase = DefaultDatabase<TFamily>,
>(
    config: { family: TFamily; styling?: TStyling; database?: TDatabase } & LarryConfig<
        NoInfer<TFamily>,
        NoInfer<TStyling>,
        NoInfer<TDatabase>
    >,
): typeof config {
    return config;
}
