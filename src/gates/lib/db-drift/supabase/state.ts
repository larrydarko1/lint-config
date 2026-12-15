/**
 * Where a Supabase project keeps what this gate reads. The CLI fixes every folder under
 * `supabase/`, and the standard fixes where the generated types go, so a project names none.
 */
import ts from 'typescript';

import { recordAt, stringsAt, toRecord } from '../../json.ts';
import type { DriftContext } from '../group.ts';

/** What every check reads. */
export type SupabaseState = {
    /** The config, parsed. */
    config: Record<string, unknown>;
    /** The schemas the API serves, whose tables anyone with the publishable key can reach. */
    exposed: string[];
    migrationsDir: string;
    /** The migration files, sorted as the CLI applies them. */
    migrationFiles: string[];
};

/** The Supabase CLI's config. JSONC, so a setting can say why it is set. */
export const CONFIG = 'supabase/config.jsonc';
export const MIGRATIONS = 'supabase/migrations';
export const TESTS = 'supabase/tests';
export const FUNCTIONS = 'supabase/functions';
/** `supabase gen types typescript`'s output, which the app and the functions import. */
export const TYPES = 'supabase/types/database.generated.ts';

/** The schemas the API serves when the config names none. */
const DEFAULT_SCHEMAS = ['public', 'graphql_public'];

/** The config as an object, or null when it does not parse. */
export function readConfig({ read, fail }: DriftContext): Record<string, unknown> | null {
    const parsed = ts.parseConfigFileTextToJson(CONFIG, read(CONFIG));
    const { error } = parsed;
    if (error !== undefined) {
        fail(
            CONFIG,
            `does not parse: ${ts.flattenDiagnosticMessageText(error.messageText, '\n')}`,
            'The CLI refuses it too, so `supabase start` and every deploy stop. And the functions and schemas this gate checks are read from it.',
        );
        return null;
    }
    return toRecord(parsed.config);
}

/** The schemas the config's API serves. */
export function exposedSchemas(config: Record<string, unknown>): string[] {
    const api = recordAt(config, 'api');
    return Object.hasOwn(api, 'schemas') ? stringsAt(api, 'schemas') : DEFAULT_SCHEMAS;
}
