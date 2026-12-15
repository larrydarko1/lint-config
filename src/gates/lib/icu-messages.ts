/**
 * Rules 1 and 2 of the i18n gate for an Angular app, whose messages are ICU. The app's Transloco
 * transpiler reads each `{{name}}` as the ICU argument `{name}` and hands the message to
 * intl-messageformat, so the gate parses it the same way, with intl-messageformat's own parser.
 */
import {
    isArgumentElement,
    isDateElement,
    isNumberElement,
    isPluralElement,
    isSelectElement,
    isTimeElement,
    type MessageFormatElement,
    parse,
} from '@formatjs/icu-messageformat-parser';

type Choice = { arg: string; type: 'plural' | 'select' | 'selectordinal'; keys: string[] };

/** A Transloco message as the app's transpiler reads it: its arguments, its choices, the placeholders a quote hides, or why it does not parse. */
type IcuMessage =
    | { args: string[]; choices: Choice[]; quoted: string[]; error: null }
    | { args: []; choices: []; quoted: []; error: string };

/** `{{ name }}`: a Transloco parameter, which the transpiler hands over as the ICU argument `{name}`. */
const TRANSLOCO_PARAM = /\{\{\s*([^{}\s]+)\s*\}\}/g;

/**
 * Every message parses, every choice has `other` and only the plural forms its language has, and
 * each locale's message takes the same `{{params}}` and ICU arguments as the reference's.
 * @param flat Each locale's flattened messages; an array's items sit under `key[]`.
 */
export function icuMessageProblems(flat: Record<string, Record<string, string>>, reference: string): string[] {
    const errors: string[] = [];
    const ref = flat[reference] ?? {};
    for (const [loc, messages] of Object.entries(flat)) {
        for (const [key, value] of Object.entries(messages)) {
            if (key.endsWith('[]')) continue;
            const message = icuMessage(value);
            errors.push(...icuProblems(loc, key, message));
            const refVal = ref[key];
            if (loc !== reference && refVal !== undefined && !refVal.startsWith('__array:')) {
                errors.push(...placeholderMismatch(loc, key, message, icuMessage(refVal), reference));
            }
        }
    }
    return errors;
}

/** Turns the `{{params}}` into ICU arguments, as the transpiler does, then parses the message as intl-messageformat does. */
function icuMessage(value: string): IcuMessage {
    const params: string[] = [];
    const icu = value.replace(TRANSLOCO_PARAM, (_match, name: string) => {
        params.push(name);
        return `{${name}}`;
    });
    let elements: MessageFormatElement[];
    try {
        elements = parse(icu, { ignoreTag: true, requiresOtherClause: false });
    } catch (err) {
        return { args: [], choices: [], quoted: [], error: err instanceof Error ? err.message : String(err) };
    }
    const args = new Set<string>();
    const choices: Choice[] = [];
    const visit = (list: MessageFormatElement[]): void => {
        for (const el of list) {
            if (isArgumentElement(el) || isNumberElement(el) || isDateElement(el) || isTimeElement(el)) {
                args.add(el.value);
            }
            if (isPluralElement(el) || isSelectElement(el)) {
                args.add(el.value);
                const type = isSelectElement(el) ? 'select' : el.pluralType === 'ordinal' ? 'selectordinal' : 'plural';
                choices.push({ arg: el.value, type, keys: Object.keys(el.options) });
                for (const option of Object.values(el.options)) visit(option.value);
            }
        }
    };
    visit(elements);
    return { args: [...args].sort(), choices, quoted: params.filter((p) => !args.has(p)), error: null };
}

/** Rule 1 for an Angular app: the message parses, no quote hides a placeholder, and every choice has `other` and its language's plural forms. */
function icuProblems(loc: string, key: string, message: IcuMessage): string[] {
    if (message.error !== null) {
        return [`[${loc}] ${key}: not a valid ICU message, so it throws when it renders — ${message.error}`];
    }
    const errors = message.quoted.map(
        (name) =>
            `[${loc}] ${key}: \`{{${name}}}\` sits between ICU quotes ('…'), so it shows as written and its value never does.`,
    );
    for (const choice of message.choices) {
        if (!choice.keys.includes('other')) {
            errors.push(
                `[${loc}] ${key}: \`{${choice.arg}, ${choice.type}, …}\` has no \`other\` — intl-messageformat throws when it renders.`,
            );
        }
        if (choice.type === 'select') continue;
        const forms: readonly string[] = new Intl.PluralRules(loc, {
            type: choice.type === 'plural' ? 'cardinal' : 'ordinal',
        }).resolvedOptions().pluralCategories;
        for (const form of choice.keys) {
            if (!form.startsWith('=') && !forms.includes(form)) {
                errors.push(
                    `[${loc}] ${key}: \`{${choice.arg}, ${choice.type}, …}\` has \`${form}\`, a plural form ${loc} does not have, so it never shows.`,
                );
            }
        }
    }
    return errors;
}

/** Rule 2 for an Angular app: the same `{{params}}` and ICU arguments as the reference. */
function placeholderMismatch(loc: string, key: string, cur: IcuMessage, ref: IcuMessage, reference: string): string[] {
    if (cur.error !== null || ref.error !== null) return [];
    const curArgs = cur.args.join(',');
    const refArgs = ref.args.join(',');
    return curArgs === refArgs ? [] : [`[${loc}] ${key}: placeholders [${curArgs}] ≠ ${reference} [${refArgs}]`];
}
