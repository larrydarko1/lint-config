/**
 * What holds each gate's list of option names to its options type, both ways: a name the
 * gate does not take is a type error, and so is one the list leaves out. ./options.ts holds
 * the lists.
 */
import type { Database } from '../eslint/database.ts';
import type { FactsTaken, GateName, GateOptions } from '../gates/registry.ts';

/** What larry.config.ts may set: `root` is where the config sits, and a project fact comes from its top level. */
type OptionName<TName extends GateName> = Exclude<KeyOf<GateOptions<TName>>, 'root' | FactsTaken<GateOptions<TName>>>;

/** Every key of every member: a gate whose options differ by database takes each database's. */
type KeyOf<TOptions> = TOptions extends unknown ? keyof TOptions : never;

type OptionLists = { readonly [TName in GateName]: readonly OptionName<TName>[] };

/** Each gate's options the list leaves out, as a property the compiler then asks for by name. */
type Unlisted<TLists extends OptionLists> = {
    [TName in GateName]: [Exclude<OptionName<TName>, TLists[TName][number]>] extends [never]
        ? unknown
        : { unlisted: Exclude<OptionName<TName>, TLists[TName][number]> };
};

/** larry.config.ts reads `skip` as skipping the gate, so an option of that name could never be set. */
type NoSkipOption = {
    [TName in GateName]: 'skip' extends OptionName<TName>
        ? { renameSkip: 'larry.config.ts reads `skip` as skipping the gate' }
        : unknown;
};

/** A project's database as larry.config.ts writes it, `none` included. */
export type DatabaseName = Database | 'none';

/** The options a project on `TKey` sets for `TName`, or never for a gate it does not run. */
type OptionsOn<TName extends GateName, TKey extends DatabaseName> = Extract<
    GateOptions<TName>,
    { database: TKey extends 'none' ? null : TKey }
>;

/** The options of `TName` a project on `TKey` cannot set, though a project on another database can. */
type RefusedOn<TName extends GateName, TKey extends DatabaseName> = TKey extends DatabaseName
    ? [OptionsOn<TName, TKey>] extends [never]
        ? never
        : Exclude<OptionName<TName>, KeyOf<OptionsOn<TName, TKey>>>
    : never;

/** Each gate whose options differ by database, and what each database refuses. */
type RefusalLists = {
    readonly [TName in GateName as [RefusedOn<TName, DatabaseName>] extends [never] ? never : TName]: {
        readonly [TKey in DatabaseName as [RefusedOn<TName, TKey>] extends [never] ? never : TKey]: readonly RefusedOn<
            TName,
            TKey
        >[];
    };
};

/** Each refusal a list leaves out, as a property the compiler then asks for by name. */
type UnlistedRefusals<TLists extends RefusalLists> = {
    [TName in keyof RefusalLists]: {
        [TKey in keyof RefusalLists[TName]]: [
            Exclude<RefusedOn<TName, TKey & DatabaseName>, ListedIn<TLists[TName], TKey>>,
        ] extends [never]
            ? unknown
            : { unlisted: Exclude<RefusedOn<TName, TKey & DatabaseName>, ListedIn<TLists[TName], TKey>> };
    };
};

type ListedIn<TByDatabase, TKey> = TKey extends keyof TByDatabase
    ? TByDatabase[TKey] extends readonly (infer TName)[]
        ? TName
        : never
    : never;

/** Returns the lists as given. A function so the compiler can name the options a list leaves out. */
export function everyOption<const TLists extends OptionLists>(lists: TLists & Unlisted<TLists> & NoSkipOption): TLists {
    return lists;
}

/** Returns the lists as given. A function so the compiler can name the refusals a list leaves out. */
export function everyRefusal<const TLists extends RefusalLists>(lists: TLists & UnlistedRefusals<TLists>): TLists {
    return lists;
}
