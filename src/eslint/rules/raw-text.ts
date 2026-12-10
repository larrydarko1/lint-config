/**
 * `no-raw-text` — an Angular template's copy comes from the locale files: no text and no
 * user-facing attribute (`alt`, `title`, `placeholder`, `aria-label`…) is written in one
 * language in the template. Vue has `@intlify/vue-i18n/no-raw-text` and React has
 * `i18next-cli lint`; Transloco's keys manager checks keys only, and angular-eslint's
 * `template/i18n` asks for Angular's built-in `i18n` attributes, which a Transloco app has none of.
 */
import type { TSESLint } from '@typescript-eslint/utils';

import { isAngularTemplate, isNgNode } from './angular.ts';

type RawTextOptions = {
    /** Literals that are not translatable copy, such as the app's own name. */
    ignoreText?: string[];
};

/** Whitespace, numbers, punctuation and symbols read the same in every language; shared with Vue's rule. */
export const RAW_TEXT_IGNORED = '^[\\s\\d\\p{P}\\p{S}]*$';

/** How a template renders a message, shown in the `text` message. */
const PIPE_EXAMPLE = "{{ 'key' | transloco }}";

/** The attributes a person reads or hears: a static value on one is copy. */
const READ_ATTRIBUTES = new Set([
    'alt',
    'title',
    'placeholder',
    'label',
    'aria-label',
    'aria-description',
    'aria-placeholder',
    'aria-roledescription',
    'aria-valuetext',
]);

const noRawText: TSESLint.RuleModule<'text' | 'attribute', [RawTextOptions]> = {
    meta: {
        defaultOptions: [{}],
        type: 'problem',
        docs: { description: 'An Angular template writes no copy: it comes from the locale files through Transloco.' },
        schema: [
            {
                type: 'object',
                properties: { ignoreText: { type: 'array', items: { type: 'string' } } },
                additionalProperties: false,
            },
        ],
        messages: {
            // ESLint reads `{{…}}` in a message as a placeholder, so the pipe example arrives as data.
            text: '`{{text}}` is copy written in one language: add it to the locale files and render it with `{{pipe}}`. A brand name that reads the same everywhere goes in `i18n.ignoreText`.',
            attribute:
                '`{{name}}="{{text}}"` is read by a person, so it is copy: bind it from the locale files, `[{{name}}]="\'key\' | transloco"` (`[attr.{{name}}]` for an `aria-` one).',
        },
    },
    create(context): TSESLint.RuleListener {
        const services: unknown = context.sourceCode.parserServices;
        if (!isAngularTemplate(services)) return {};
        const ignored = new Set(context.options[0].ignoreText ?? []);
        const copy = (node: object): string | null =>
            'value' in node &&
            typeof node.value === 'string' &&
            !new RegExp(RAW_TEXT_IGNORED, 'u').test(node.value) &&
            !ignored.has(node.value.trim())
                ? node.value
                : null;

        return {
            Text(node: object): void {
                const text = copy(node);
                if (text === null || !isNgNode(node)) return;
                const loc = services.convertNodeSourceSpanToLoc(node.sourceSpan);
                context.report({ loc, messageId: 'text', data: { text: text.trim(), pipe: PIPE_EXAMPLE } });
            },
            TextAttribute(node: object): void {
                const text = copy(node);
                if (text === null || !isNgNode(node) || node.name === undefined || !READ_ATTRIBUTES.has(node.name)) {
                    return;
                }
                const loc = services.convertNodeSourceSpanToLoc(node.sourceSpan);
                context.report({ loc, messageId: 'attribute', data: { name: node.name, text } });
            },
        };
    },
};

export const rawTextRules = { 'no-raw-text': noRawText };
