/**
 * The shape of `larry.config.ts`: a project's family, and the options for each gate it
 * runs, in one file `larry check` reads. The types come from the gates themselves, so
 * the editor offers each gate's own options, a gate the family does not run is an
 * error, and a gate with a required option cannot be left out.
 */
import type { AppFamily, Frontend } from './eslint/frontend.ts';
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
type ConfiguredOptions<TName extends GateName> = Omit<GateOptions<TName>, 'root' | FactsTaken<GateOptions<TName>>>;

/** A gate with no required option may be left out, and then runs on its defaults. */
type Optional<TName extends GateName> =
    Partial<ConfiguredOptions<TName>> extends ConfiguredOptions<TName> ? TName : never;

export type GatesConfig<TFamily extends PresetName> = {
    [TName in FamilyGate<TFamily> as TName extends Optional<TName> ? never : TName]:
        ConfiguredOptions<TName> | SkippedGate;
} & {
    [TName in FamilyGate<TFamily> as TName extends Optional<TName> ? TName : never]?:
        ConfiguredOptions<TName> | SkippedGate;
};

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

/** Only a family that ships a frontend has a framework to name, and a base project that has one. */
type AppChoices<TFamily extends PresetName> = TFamily extends AppFamily
    ? {
          /** The framework the frontend is built with, `vue` when left out. ESLint's `larry()` reads it from here too, so write it as a string. */
          frontend?: Frontend;
      }
    : TFamily extends 'base'
      ? {
            /** The framework the code in `paths.browser` is built with, if it has one: none when left out. ESLint's `larry()` reads it from here too, so write it as a string. */
            frontend?: Frontend;
        }
      : {
            /** The family has no frontend. */
            frontend?: never;
        };

export type LarryConfig<TFamily extends PresetName = PresetName> = {
    /** Which family's gates `larry check` runs: the same name as the ESLint preset. */
    family: TFamily;
    /** Each gate's options, keyed by its name in the README's gate table. */
    gates: GatesConfig<TFamily>;
} & BaseChoices<TFamily> &
    AppChoices<TFamily>;

/** Where `larry` looks for the config, in this order, at the repository root. Node strips a `.ts` config's types itself. */
export const CONFIG_FILES = ['larry.config.ts', 'larry.config.js'];

/**
 * Types `larry.config.ts`. It returns the config as given; `larry check` validates it again when it runs.
 * The family is read from `family` alone, so gates typed for another family cannot widen it.
 */
export function defineConfig<TFamily extends PresetName>(
    config: { family: TFamily } & LarryConfig<NoInfer<TFamily>>,
): LarryConfig<TFamily> {
    return config;
}
