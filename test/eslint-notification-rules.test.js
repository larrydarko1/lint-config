/**
 * The notification rules, run through ESLint's RuleTester, plus where each is switched on.
 * The valid cases are the lookalikes a project really has: a local `notify`, a `t` it wrote
 * itself, a catch that hands its failure to a helper or a caller.
 */
import { after, describe, it, test } from 'node:test';
import assert from 'node:assert/strict';
import * as templateParser from '@angular-eslint/template-parser';
import { ESLint, RuleTester } from 'eslint';
import globals from 'globals';
import ts from 'typescript-eslint';
import vueParser from 'vue-eslint-parser';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { larry } from '../src/eslint/index.ts';
import { notificationRules } from '../src/eslint/rules/notifications.ts';
import * as electron from '../src/eslint/electron/index.ts';
import * as fullstack from '../src/eslint/fullstack/index.ts';
import * as spa from '../src/eslint/spa/index.ts';
import { statedRoot } from './presets/stated-root.js';

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const tester = new RuleTester({
    languageOptions: { parser: ts.parser, sourceType: 'module', globals: globals.browser },
});
const vueTester = new RuleTester({
    languageOptions: { parser: vueParser, parserOptions: { parser: ts.parser }, sourceType: 'module' },
});

const NOTIFY = "import { notify } from '@/composables/ui/useNotifications';\n";

tester.run('notify-usage', notificationRules['notify-usage'], {
    valid: [
        `${NOTIFY}notify.error(t('errors.save_failed')); notify.dismiss('save');`,
        "import { notify, useNotifications } from '@/renderer/composables/ui/useNotifications';",
        // Not the module's `notify`: a local one, or another module's.
        'const notify = { success() {} }; notify.success();',
        "import { notify } from '@/lib/mailer'; notify.info('x');",
        // A React app keeps it with its hooks.
        { code: "import { notify } from '@/hooks/ui/useNotifications';", options: [{ folder: 'hooks' }] },
    ],
    invalid: [
        {
            code: "import { notify } from '@/composables/useNotifications';",
            errors: [{ messageId: 'home' }],
        },
        {
            code: "import { notify } from '@/hooks/ui/useNotifications';",
            errors: [{ messageId: 'home', data: { path: '@/composables/ui/useNotifications' } }],
        },
        {
            code: "import { notify } from '@/composables/ui/useNotifications';",
            options: [{ folder: 'hooks' }],
            errors: [{ messageId: 'home', data: { path: '@/hooks/ui/useNotifications' } }],
        },
        {
            code: "import { useNotifications } from '@/composables/engagement/useNotifications';",
            errors: [{ messageId: 'home' }],
        },
        { code: `${NOTIFY}notify.success(t('saved'));`, errors: [{ messageId: 'method' }] },
        { code: `${NOTIFY}notify.info('x');`, errors: [{ messageId: 'method' }] },
        { code: `${NOTIFY}notify['warn']('x');`, errors: [{ messageId: 'method' }] },
    ],
});

tester.run('notify-translated', notificationRules['notify-translated'], {
    valid: [
        `${NOTIFY}import { useI18n } from 'vue-i18n'; const { t } = useI18n(); notify.error(t('errors.save_failed'));`,
        `${NOTIFY}import { i18n } from '@/i18n'; notify.error(i18n.global.t('errors.load_failed'));`,
        `${NOTIFY}import { t } from '@/i18n'; notify.error(t('errors.x', { reason }), { id: 'x' });`,
        `${NOTIFY}import { i18n } from '@/i18n'; const translate = i18n.global.t; notify.error(translate('errors.export_failed'));`,
        `${NOTIFY}import { useI18n } from 'vue-i18n'; const { t: translate } = useI18n(); notify.error(translate('errors.x'));`,
        `${NOTIFY}import { t as translate } from '@/i18n'; notify.error(translate('errors.x'));`,
        // Another module's `notify` is not held to it.
        "const notify = { error() {} }; notify.error('x');",
    ],
    invalid: [
        { code: `${NOTIFY}notify.error('Could not save.');`, errors: [{ messageId: 'translated' }] },
        { code: `${NOTIFY}const message = 'x'; notify.error(message);`, errors: [{ messageId: 'translated' }] },
        { code: `${NOTIFY}notify.error(failureMessage('saved'));`, errors: [{ messageId: 'translated' }] },
        { code: `${NOTIFY}notify.error();`, errors: [{ messageId: 'translated' }] },
        // A `.t` that is not vue-i18n's is still a member call; only `.t(…)` itself counts.
        { code: `${NOTIFY}notify.error(messages.format('x'));`, errors: [{ messageId: 'translated' }] },
        // A function merely named `t` translates nothing.
        {
            code: `${NOTIFY}import { format } from '@/i18n'; notify.error(format('x'));`,
            errors: [{ messageId: 'translated' }],
        },
        {
            code: `${NOTIFY}const { format } = useI18n(); notify.error(format('x'));`,
            errors: [{ messageId: 'translated' }],
        },
        {
            code: `${NOTIFY}const translate = messages.format; notify.error(translate('x'));`,
            errors: [{ messageId: 'translated' }],
        },
        { code: `${NOTIFY}const t = (s) => s; notify.error(t('x'));`, errors: [{ messageId: 'translated' }] },
    ],
});

const APP = '/project/src/App.vue';

vueTester.run('notification-center', notificationRules['notification-center'], {
    valid: [
        { filename: APP, code: '<template><div><main v-if="ready" /><NotificationCenter /></div></template>' },
        { filename: APP, code: '<template><notification-center /></template>' },
        // Only App.vue owes one; nested templates closing before it do not end the search.
        {
            filename: APP,
            code: '<template><div><template v-if="a"><main /></template><NotificationCenter /></div></template>',
        },
        { filename: '/project/src/views/Home.vue', code: '<template><main /></template>' },
        { filename: '/project/src/components/AppShell.vue', code: '<template><main /></template>' },
    ],
    invalid: [
        // An app with nowhere to show a failure: the gap every failure that only logs falls into.
        {
            filename: APP,
            code: '<template><div><main /><StatusBar /></div></template>',
            errors: [{ messageId: 'missing' }],
        },
        { filename: APP, code: '<template><main /></template>', errors: [{ messageId: 'missing' }] },
        {
            filename: '/project/src/views/Home.vue',
            code: '<template><NotificationCenter /></template>',
            errors: [{ messageId: 'notApp' }],
        },
        {
            filename: APP,
            code: '<template><div><NotificationCenter /><NotificationCenter /></div></template>',
            errors: [{ messageId: 'twice' }],
        },
        {
            filename: APP,
            code: '<template><div v-if="ready"><NotificationCenter /></div></template>',
            errors: [{ messageId: 'conditional' }],
        },
        {
            filename: APP,
            code: '<template><div><template v-else><NotificationCenter /></template></div></template>',
            errors: [{ messageId: 'conditional' }],
        },
        {
            filename: APP,
            code: '<template><NotificationCenter v-show="open" /></template>',
            errors: [{ messageId: 'conditional' }],
        },
    ],
});

const silent = [{ messageId: 'silent' }];

tester.run('catch-reports', notificationRules['catch-reports'], {
    valid: [
        // Shown.
        `${NOTIFY}try { await save(); } catch { notify.error(t('errors.save_failed')); }`,
        'try { await load(); } catch { loadError.value = t("errors.load_failed"); }',
        'try { await load(); } catch { state.error = "LOAD_FAILED"; }',
        'const emit = defineEmits(); try { await save(); } catch { emit("failed"); }',
        // Passed on.
        'try { await save(); } catch (err) { if (isAbort(err)) return; throw err; }',
        // A `try` with only a `finally` lets the throw out.
        'function check(x) { try { if (x === null) throw new Error("missing"); } finally { cleanup(); } } try { await save(); } catch { check(null); }',
        'try { await save(); } catch (err) { try { await undo(); } finally { throw err; } }',
        'function f() { try { return parse(x); } catch { return null; } }',
        'new Promise((resolve, reject) => { try { resolve(run()); } catch (err) { reject(err); } });',
        'const rejected = []; for (const f of files) { try { await upload(f); } catch { rejected.push(f); } }',
        // Through a helper in the same file that shows it.
        `${NOTIFY}function reportFailure() { notify.error(t('errors.save_failed')); }
         try { await save(); } catch { reportFailure(); }`,
        `${NOTIFY}const reportFailure = () => notify.error(t('x')); load().catch(() => reportFailure());`,
        "import { useI18n } from 'vue-i18n'; const { t } = useI18n(); function fail() { message.value = t('errors.save_failed'); } try { await save(); } catch { fail(); }",
        'const emit = defineEmits(); function failed() { emit("failed"); } try { await save(); } catch { failed(); }',
        // A promise's handler that resolves to a value the caller checks.
        'const data = await load().catch(() => null);',
        'load().catch((err) => { throw new LoadError(err); });',
        // A handler passed by name is the named function's business.
        'load().catch(onFailure);',
        // An empty catch whose comment says why: the reason the error-handling gate asks for.
        'try { await unlink(tmp); } catch { /* the file was already gone */ }',
        'try { await unlink(tmp); } catch {\n    // the file was already gone\n}',
        'load().catch(() => {\n    // the log is the channel that failed\n});',
    ],
    invalid: [
        { code: 'try { await save(); } catch {}', errors: silent },
        { code: 'try { await save(); } catch { /* ignore */ }', errors: silent },
        { code: 'try { await save(); } catch { /* noop. */ }', errors: silent },
        { code: 'load().catch(() => { /* ignore */ });', errors: silent },
        // A disable comment inside gives no reason for the drop.
        { code: 'try { await save(); } catch { /* eslint-disable-line no-empty */ }', errors: silent },
        // A comment beside code that only logs is not an empty catch: the disable comment is the escape there.
        { code: 'try { await save(); } catch (err) { /* nothing to show */ console.error(err); }', errors: silent },
        { code: 'try { await save(); } catch (err) { console.error(err); }', errors: silent },
        { code: 'try { await save(); } catch (err) { logger.warn({ err }, "save failed"); }', errors: silent },
        { code: 'async function f() { try { await save(); } catch { return; } }', errors: silent },
        { code: 'async function f() { try { await save(); } catch { return undefined; } }', errors: silent },
        // Another export of the notification module is not `notify`.
        {
            code: "import { history } from '@/composables/ui/useNotifications'; try { await save(); } catch (err) { history.log(err); }",
            errors: silent,
        },
        { code: 'load().catch(() => {});', errors: silent },
        { code: 'load().catch((err) => console.warn(err));', errors: silent },
        { code: 'load().catch(() => undefined);', errors: silent },
        { code: 'load().then(show, () => {});', errors: silent },
        // An expression body made for what it does returns nothing the caller can check.
        { code: 'load().catch(async (err) => await flushLog(err));', errors: silent },
        { code: 'load().catch((err) => logger?.warn(err));', errors: silent },
        // A flag local to the function is not something the template reads.
        { code: 'let saved = true; try { await save(); } catch { saved = false; }', errors: silent },
        { code: 'let failed = false; load().catch(() => (failed = true));', errors: silent },
        // A helper that only logs, or only returns, shows nothing.
        {
            code: 'function logFailure(err) { console.error(err); } try { await save(); } catch (err) { logFailure(err); }',
            errors: silent,
        },
        {
            code: 'function describe(err) { return String(err); } try { await save(); } catch (err) { describe(err); }',
            errors: silent,
        },
        // A helper's own parameter is not the caller's callback.
        {
            code: 'function run(cb) { cb(); } try { await save(); } catch { run(() => {}); }',
            errors: silent,
        },
        // Writing it somewhere later code never reads: a local of the catch itself.
        { code: 'try { await save(); } catch (err) { const seen = []; seen.push(err); }', errors: silent },
        // A notify that runs later, inside a function nothing calls, shows nothing now.
        { code: `${NOTIFY}try { await save(); } catch { const later = () => notify.error(t('x')); }`, errors: silent },
        // A helper that refetches writes refs, and shows only its own failure: the caller's stays silent.
        {
            code: `import { useI18n } from 'vue-i18n'; const { t } = useI18n();
                   async function refetch() { loading.value = true; try { list.value = await get(); } catch { error.value = t('errors.load'); } }
                   try { await reorder(); } catch { await refetch(); }`,
            errors: silent,
        },
        // A throw the helper catches itself never reaches the caller.
        {
            code: 'async function refetch() { try { if (id === "") throw new Error("no id"); list.value = await get(id); } catch {} } try { await reorder(); } catch { await refetch(); }',
            // Its own empty catch is flagged too.
            errors: [...silent, ...silent],
        },
        // A helper's list is not the caller's.
        {
            code: 'const seen = []; function remember(x) { seen.push(x); } try { await save(); } catch (err) { remember(err); }',
            errors: silent,
        },
        // A recursive helper ends, and still shows nothing.
        { code: 'function retry() { retry(); } try { await save(); } catch { retry(); }', errors: silent },
    ],
});

const silentResult = [{ messageId: 'silentResult' }];

// An IPC handler or a Tauri bridge never throws: its failure comes back as `{ success: false, error }`.
tester.run('catch-reports on a failed result', notificationRules['catch-reports'], {
    valid: [
        // Shown, in the failure branch however it is spelled.
        `${NOTIFY}const r = await api.save(); if (!r.success) { notify.error(t('x')); return; }`,
        'const r = await api.load(); if (r.success) list.value = r.items; else error.value = r.error;',
        'const r = await api.save(); if (r.success === false) error.value = r.error;',
        'const r = await api.save(); if (false === r.success) error.value = r.error;',
        'const r = await api.save(); if (r.success !== true) error.value = r.error;',
        // An else-if that leaves out one kind of failure still shows the rest.
        'const r = await api.generate(); if (r.success) entry.value = r.entry; else if (!r.cancelled) error.value = r.error;',
        // A success branch that leaves: the failure is what follows the `if`.
        'async function f() { const r = await api.load(); if (r.success) { list.value = r.items; return; } error.value = r.error; }',
        // Passed on.
        'async function f() { const r = await api.save(); if (!r.success) return r; done.value = true; }',
        'async function f() { const r = await api.save(); if (!r.success) throw new SaveError(r.error); }',
        // A result handed in by the caller.
        'function apply(result) { if (result.success) status.value = result.status; else error.value = result.error; }',
        // Said why, inside an empty branch.
        'const r = await api.remember(id); if (!r.success) { /* applied for this session; only remembering it failed */ }',
        // Not a result: a schema's parse, and an object the code built.
        'const parsed = schema.safeParse(raw); if (!parsed.success) return;',
        'const parsed = await schema.safeParseAsync(raw); if (!parsed.success) return;',
        'const options = { success: false }; if (!options.success) console.warn("x");',
        // A success branch that stays, followed by code: not where the failure goes, and not the rule's to read.
        'const r = await api.load(); if (r.success) { list.value = r.items; } else { error.value = r.error; } done();',
    ],
    invalid: [
        {
            code: 'const r = await api.open(); if (!r.success) console.warn("open failed", r.error);',
            errors: silentResult,
        },
        {
            code: 'async function f() { const r = await api.list(); if (!r.success) { log.warn("x"); return; } items.value = r.items; }',
            errors: silentResult,
        },
        { code: 'const r = await api.save(); if (r.success !== true) log.warn(r.error);', errors: silentResult },
        // A success test with no else and no exit drops the failure without a word.
        { code: 'const r = await api.load(); if (r.success) list.value = r.items;', errors: silentResult },
        {
            code: 'async function f() { const r = await api.load(); if (r.success) { list.value = r.items; return; } console.warn(r.error); }',
            errors: silentResult,
        },
        { code: 'function apply(result) { if (!result.success) console.warn(result.error); }', errors: silentResult },
        { code: 'api.load().then((r) => { if (!r.success) console.warn(r.error); });', errors: silentResult },
        { code: 'const r = await api.save(); if (!r.success) { /* ignore */ }', errors: silentResult },
        { code: 'async function f() { const r = await api.save(); if (!r.success) return; }', errors: silentResult },
        // A promise started earlier and awaited here is a result all the same.
        { code: 'const r = await pending; if (!r.success) console.warn(r.error);', errors: silentResult },
        // Code after a success branch that stays runs on success too: it is not the failure's path.
        {
            code: `${NOTIFY}const r = await api.load(); if (r.success) list.value = r.items; notify.error(t('x'));`,
            errors: silentResult,
        },
    ],
});

const STATE = "import { useReducer, useState } from 'react';\nconst [error, setError] = useState(null);\n";

// React state is what a component renders, as a Vue ref is: its setter shows the failure.
tester.run('catch-reports with React state', notificationRules['catch-reports'], {
    valid: [
        `${STATE}try { await load(); } catch { setError('LOAD_FAILED'); }`,
        `${STATE}const r = await api.load(); if (!r.success) setError(r.error);`,
        `${STATE}function apply(result) { if (result.success) done(); else setError(result.error); }`,
        "import React from 'react'; const [failure, setFailure] = React.useState(null); load().catch(() => setFailure('x'));",
        "import { useReducer } from 'react'; const [state, dispatch] = useReducer(reduce, {}); try { await save(); } catch { dispatch({ type: 'failed' }); }",
        // Through a helper, only a translated message counts, as for a ref.
        `${STATE}import { useTranslation } from 'react-i18next'; const { t } = useTranslation();
         function fail() { setError(t('errors.save_failed')); } try { await save(); } catch { fail(); }`,
    ],
    invalid: [
        // A helper that only stops a spinner shows nothing.
        {
            code: `${STATE}const [loading, setLoading] = useState(false); function stop() { setLoading(false); } try { await save(); } catch { stop(); }`,
            errors: silent,
        },
        // The state value is not its setter, and another hook's pair is not state.
        {
            code: "import { useState } from 'react'; const [onFail] = useState(() => noop); try { await save(); } catch { onFail(); }",
            errors: silent,
        },
        {
            code: "const [first, second] = useMemo(() => pair, []); try { await save(); } catch { second('x'); }",
            errors: silent,
        },
    ],
});

vueTester.run('catch-reports in a component', notificationRules['catch-reports'], {
    valid: [
        '<script setup lang="ts">\nconst emit = defineEmits<{ failed: [] }>();\nasync function save(): Promise<void> { try { await write(); } catch { emit("failed"); } }\n</script>',
    ],
    invalid: [
        {
            code: '<script setup lang="ts">\nasync function remove(): Promise<void> { try { await api.delete(id); } catch { /* ignore */ } }\n</script>',
            errors: silent,
        },
    ],
});

test('a disable comment with a reason is the escape, on the line above the catch', async () => {
    const eslint = new ESLint({
        overrideConfigFile: true,
        baseConfig: [
            {
                files: ['**/*.ts'],
                languageOptions: { parser: ts.parser },
                plugins: { larry: { rules: notificationRules } },
                rules: { 'larry/catch-reports': 'error' },
            },
        ],
    });
    const code = [
        'try {',
        '    applyTheme();',
        '    // eslint-disable-next-line larry/catch-reports -- the theme is already applied locally',
        '} catch {}',
        '',
    ].join('\n');
    const [result] = await eslint.lintText(code, { filePath: `${import.meta.dirname}/x.ts` });
    assert.deepEqual(result?.messages, []);
});

// ── Angular: the `Notifications` service, `app-notification-center`, signals ──

const NG_NOTIFY =
    "import { inject } from '@angular/core';\nimport { Notifications } from '@/app/shared/ui/notifications';\n";
const ngClass = (body, selector = 'app-notes') =>
    `${NG_NOTIFY}import { Component } from '@angular/core';\n@Component({ selector: '${selector}', template: '' })\nexport class Thing {\n    private readonly notify = inject(Notifications);\n${body}\n}\n`;

tester.run('notify-usage in an Angular app', notificationRules['notify-usage'], {
    valid: [
        {
            code: ngClass("save() { this.notify.error('x'); this.notify.dismiss('save'); }"),
            options: [{ folder: 'shared' }],
        },
        // The center reads the queue it renders.
        {
            code: ngClass('get items() { return this.notify.items(); }', 'app-notification-center'),
            options: [{ folder: 'shared' }],
        },
        // Another service of the name, from elsewhere, is not the notification module.
        {
            code: "import { inject } from '@angular/core'; import { Notifications } from '@/lib/mailer'; const n = inject(Notifications); n.info('x');",
            options: [{ folder: 'shared' }],
        },
    ],
    invalid: [
        {
            code: ngClass("save() { this.notify.success('saved'); }"),
            options: [{ folder: 'shared' }],
            errors: [{ messageId: 'method' }],
        },
        // Injected into a const, or called in place.
        {
            code: `${NG_NOTIFY}const notify = inject(Notifications); notify.info('x');`,
            options: [{ folder: 'shared' }],
            errors: [{ messageId: 'method' }],
        },
        {
            code: `${NG_NOTIFY}inject(Notifications).items();`,
            options: [{ folder: 'shared' }],
            errors: [{ messageId: 'method' }],
        },
        {
            code: "import { Notifications } from '@/app/notifications';",
            options: [{ folder: 'shared' }],
            errors: [{ messageId: 'home', data: { path: '@/app/shared/ui/notifications' } }],
        },
    ],
});

tester.run('notify-translated in an Angular app', notificationRules['notify-translated'], {
    valid: [
        ngClass(
            "private readonly transloco = inject(TranslocoService);\nsave() { this.notify.error(this.transloco.translate('errors.save_failed')); }",
        ),
        `${NG_NOTIFY}import { translate } from '@jsverse/transloco'; inject(Notifications).error(translate('errors.x'));`,
    ],
    invalid: [
        { code: ngClass("save() { this.notify.error('Could not save.'); }"), errors: [{ messageId: 'translated' }] },
    ],
});

// A signal on the component is what its template renders, as a Vue ref is.
tester.run('catch-reports with Angular signals', notificationRules['catch-reports'], {
    valid: [
        ngClass(
            "readonly error = signal('');\nasync save() { try { await write(); } catch { this.error.set('SAVE_FAILED'); } }",
        ),
        ngClass(
            'readonly errors = signal([]);\nload() { fetchAll().catch((e) => this.errors.update((all) => [...all, e])); }',
        ),
        ngClass(
            "async save() { try { await write(); } catch { this.notify.error(translate('errors.save_failed')); } }",
        ),
        // Through a method of the component, only a translated message counts.
        `import { translate } from '@jsverse/transloco';\n${ngClass(
            "readonly error = signal('');\nfail() { this.error.set(translate('errors.save_failed')); }\nasync save() { try { await write(); } catch { this.fail(); } }",
        )}`,
        ngClass("show = () => this.notify.error('x');\nasync save() { try { await write(); } catch { this.show(); } }"),
    ],
    invalid: [
        { code: ngClass('async save() { try { await write(); } catch (e) { console.error(e); } }'), errors: silent },
        {
            code: ngClass(
                'readonly loading = signal(true);\nstop() { this.loading.set(false); }\nasync save() { try { await write(); } catch { this.stop(); } }',
            ),
            errors: silent,
        },
        // A method of another object is not the component's.
        {
            code: ngClass('async save() { try { await write(); } catch { this.router.fail(); } }'),
            errors: silent,
        },
    ],
});

const ngTemplates = new RuleTester({ languageOptions: { parser: templateParser } });
const NG_APP = '/project/src/app/app.html';

ngTemplates.run('notification-center in an Angular app', notificationRules['notification-center'], {
    valid: [
        { filename: NG_APP, code: '@if (ready) { <router-outlet /> }\n<app-notification-center />' },
        { filename: '/project/src/app/notes/note-list.html', code: '<ul></ul>' },
    ],
    invalid: [
        { filename: NG_APP, code: '<router-outlet />', errors: [{ messageId: 'angularMissing' }] },
        {
            filename: '/project/src/app/notes/note-list.html',
            code: '<app-notification-center />',
            errors: [{ messageId: 'angularNotApp' }],
        },
        {
            filename: NG_APP,
            code: '<app-notification-center /><app-notification-center />',
            errors: [{ messageId: 'angularTwice' }],
        },
        ...[
            '@if (ready) { <app-notification-center /> }',
            '@if (ready) { <main></main> } @else { <app-notification-center /> }',
            '@for (x of xs; track x) { <app-notification-center /> }',
            '@switch (mode) { @case (1) { <app-notification-center /> } }',
            '@defer { <app-notification-center /> }',
            '<ng-template><app-notification-center /></ng-template>',
            '<div *ngIf="ready"><app-notification-center /></div>',
        ].map((code) => ({ filename: NG_APP, code, errors: [{ messageId: 'angularConditional' }] })),
    ],
});

const ROOT = import.meta.dirname;

const severityOf = async (config, file, rule) => {
    const eslint = new ESLint({ overrideConfigFile: true, baseConfig: config, cwd: ROOT });
    const resolved = await eslint.calculateConfigForFile(`${ROOT}/${file}`);
    const entry = resolved?.rules[rule];
    if (entry === undefined) return 'absent';
    return Array.isArray(entry) ? entry[0] : entry;
};

test('the notification rules run on the Vue app, catch-reports and notify-translated outside its tests', async () => {
    const electronConfig = larry({
        preset: 'electron',
        rootDir: statedRoot('electron'),
        standards: electron.electronStandards(),
    });
    const fullstackConfig = larry({
        preset: 'fullstack',
        rootDir: statedRoot('fullstack'),
        standards: fullstack.fullstackStandards(),
    });
    for (const rule of ['larry/notify-usage', 'larry/catch-reports', 'larry/notify-translated']) {
        assert.equal(await severityOf(electronConfig, 'src/renderer/composables/vault/useVault.ts', rule), 2, rule);
        assert.equal(await severityOf(fullstackConfig, 'frontend/src/composables/useFeed.ts', rule), 2, rule);
        assert.equal(await severityOf(fullstackConfig, 'api/src/routes/x.ts', rule), 'absent', rule);
        assert.equal(await severityOf(electronConfig, 'src/main/index.ts', rule), 'absent', rule);
    }
    assert.equal(await severityOf(fullstackConfig, 'frontend/src/App.vue', 'larry/notification-center'), 2);
    assert.equal(await severityOf(electronConfig, 'src/renderer/App.vue', 'larry/notification-center'), 2);
    const test = 'frontend/src/composables/__tests__/useFeed.test.ts';
    assert.equal(await severityOf(fullstackConfig, test, 'larry/catch-reports'), 'absent');
    assert.equal(await severityOf(fullstackConfig, test, 'larry/notify-translated'), 'absent');
});

test('a single-language app keeps the notify rules but not notify-translated', async () => {
    const config = larry({
        preset: 'electron',
        rootDir: statedRoot('electron'),
        standards: electron.electronStandards({ i18n: false }),
    });
    const file = 'src/renderer/composables/vault/useVault.ts';
    assert.equal(await severityOf(config, file, 'larry/notify-usage'), 2);
    assert.equal(await severityOf(config, file, 'larry/catch-reports'), 2);
    assert.equal(await severityOf(config, file, 'larry/notify-translated'), 'absent');
});

const angularRoot = mkdtempSync(path.join(tmpdir(), 'lint-config-notify-ng-'));
after(() => rmSync(angularRoot, { recursive: true, force: true }));

test("an Angular app's notification rules run on its code and its app.html, with the service's own folder", async () => {
    const config = larry({
        preset: 'spa',
        rootDir: statedRoot('spa', { frontend: 'angular' }),
        standards: spa.spaStandards(),
    });
    const eslint = new ESLint({ overrideConfigFile: true, baseConfig: config, cwd: angularRoot });
    const rules = async (file) => (await eslint.calculateConfigForFile(`${angularRoot}/${file}`))?.rules ?? {};
    const code = await rules('src/app/notes/note-list.ts');
    for (const rule of ['larry/notify-usage', 'larry/catch-reports', 'larry/notify-translated']) {
        assert.equal(code[rule]?.[0], 2, rule);
    }
    assert.deepEqual(code['larry/notify-usage'][1], { folder: 'shared' });
    assert.equal((await rules('src/app/app.html'))['larry/notification-center']?.[0], 2);
});
