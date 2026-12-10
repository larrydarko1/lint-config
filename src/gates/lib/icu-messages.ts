/**
 * Rules 1 and 2 of the i18n gate for an Angular app, whose messages are ICU: Transloco fills
 * the `{{params}}`, then transloco-messageformat compiles the rest with messageformat.
 */
import { parse, type Token } from '@messageformat/parser';

/** A Transloco message as transloco-messageformat reads it: its arguments, its choices, or why it does not parse. */
type IcuMessage =
    | { args: string[]; choices: { arg: string; type: string; keys: string[] }[]; error: null }
    | { args: []; choices: []; error: string };

/** `{{ name }}`: a Transloco parameter, which transloco-messageformat fills in before it reads the ICU. */
const TRANSLOCO_PARAM = /\{\{\s*([^{}\s]+)\s*\}\}/g;

/**
 * Every message parses with the plural forms its language has, every choice has `other`, and
 * each locale's message takes the same `{{params}}` and ICU arguments as the reference's.
 * @param flat Each locale's flattened messages; an array's items sit under `key[]`.
 */
export function icuMessageProblems(flat: Record<string, Record<string, string>>, reference: string): string[] {
    const errors: string[] = [];
    const ref = flat[reference] ?? {};
    for (const [loc, messages] of Object.entries(flat)) {
        for (const [key, value] of Object.entries(messages)) {
            if (key.endsWith('[]')) continue;
            const message = icuMessage(value, loc);
            errors.push(...icuProblems(loc, key, message));
            const refVal = ref[key];
            if (loc !== reference && refVal !== undefined && !refVal.startsWith('__array:')) {
                errors.push(...placeholderMismatch(loc, key, message, icuMessage(refVal, reference), reference));
            }
        }
    }
    return errors;
}

/**
 * Fills the `{{params}}` with plain text, as Transloco does first, then parses the rest as ICU with
 * the plural forms the locale has, as messageformat does when the message renders.
 */
function icuMessage(value: string, loc: string): IcuMessage {
    const args = new Set<string>();
    const icu = value.replace(TRANSLOCO_PARAM, (_match, name: string) => {
        args.add(name);
        return 'x';
    });
    let tokens: Token[];
    try {
        tokens = parse(icu, {
            cardinal: new Intl.PluralRules(loc).resolvedOptions().pluralCategories,
            ordinal: new Intl.PluralRules(loc, { type: 'ordinal' }).resolvedOptions().pluralCategories,
        });
    } catch (err) {
        return {
            args: [],
            choices: [],
            error: (err instanceof Error ? err.message : String(err)).split('\n')[0] ?? '',
        };
    }
    const choices: { arg: string; type: string; keys: string[] }[] = [];
    const visit = (list: Token[]): void => {
        for (const token of list) {
            if (token.type === 'argument' || token.type === 'function') args.add(token.arg);
            if (token.type === 'plural' || token.type === 'select' || token.type === 'selectordinal') {
                args.add(token.arg);
                choices.push({ arg: token.arg, type: token.type, keys: token.cases.map((c) => c.key) });
                for (const branch of token.cases) visit(branch.tokens);
            }
        }
    };
    visit(tokens);
    return { args: [...args].sort(), choices, error: null };
}

/** Rule 1 for an Angular app: the message parses, and every choice has the `other` messageformat falls back to. */
function icuProblems(loc: string, key: string, message: IcuMessage): string[] {
    if (message.error !== null) {
        return [`[${loc}] ${key}: not a valid ICU message, so it throws when it renders — ${message.error}`];
    }
    return message.choices
        .filter((choice) => !choice.keys.includes('other'))
        .map(
            (choice) =>
                `[${loc}] ${key}: \`{${choice.arg}, ${choice.type}, …}\` has no \`other\` — a value no other case matches throws when it renders.`,
        );
}

/** Rule 2 for an Angular app: the same `{{params}}` and ICU arguments as the reference. */
function placeholderMismatch(loc: string, key: string, cur: IcuMessage, ref: IcuMessage, reference: string): string[] {
    if (cur.error !== null || ref.error !== null) return [];
    const curArgs = cur.args.join(',');
    const refArgs = ref.args.join(',');
    return curArgs === refArgs ? [] : [`[${loc}] ${key}: placeholders [${curArgs}] ≠ ${reference} [${refArgs}]`];
}
