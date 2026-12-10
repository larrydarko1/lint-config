/**
 * The two icon rules, run on real SFCs, React components and Angular templates and components
 * through ESLint's RuleTester,
 * plus where each is switched on. The valid cases are the SVGs that are NOT icons — the charts, the
 * spinner-shaped slot, the icon component itself — because a rule that cannot tell a
 * drawing from a chart gets turned off.
 */
import { after, describe, it, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as templateParser from '@angular-eslint/template-parser';
import { ESLint, RuleTester } from 'eslint';
import ts from 'typescript-eslint';
import vueParser from 'vue-eslint-parser';

import { larry } from '../src/eslint/index.ts';
import { iconRules } from '../src/eslint/rules/icons.ts';
import * as electron from '../src/eslint/electron/index.ts';
import * as fullstack from '../src/eslint/fullstack/index.ts';
import * as spa from '../src/eslint/spa/index.ts';
import * as tauri from '../src/eslint/tauri/index.ts';

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const tester = new RuleTester({ languageOptions: { parser: vueParser, ecmaVersion: 2022, sourceType: 'module' } });
const sfc = (template) => ({ code: `<template>${template}</template>`, filename: 'Thing.vue' });
const invalid = (template, ...messageIds) => ({
    ...sfc(template),
    errors: messageIds.map((messageId) => ({ messageId })),
});

const CROSS = '<line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />';

tester.run('no-inline-svg', iconRules['no-inline-svg'], {
    valid: [
        // The icon, used.
        sfc('<button aria-label="Close"><IconClose /></button>'),
        // Drawn from data: a bound attribute, a loop, an interpolation.
        sfc('<svg viewBox="0 0 100 40"><path :d="linePath" /></svg>'),
        sfc('<svg viewBox="0 0 100 40"><rect v-for="b in bars" :key="b.x" :x="b.x" :height="b.h" /></svg>'),
        sfc('<svg viewBox="0 0 100 40"><text x="0" y="10">{{ label }}</text></svg>'),
        sfc('<svg viewBox="0 0 100 40"><circle cx="5" cy="5" r="2" @click="pick" /></svg>'),
        // Content from outside: a slot, or injected markup.
        sfc('<svg viewBox="0 0 24 24"><slot /></svg>'),
        sfc('<svg viewBox="0 0 24 24" v-html="markup" />'),
        // Data only on a nested element still makes the whole drawing data.
        sfc('<svg viewBox="0 0 24 24"><g><circle :r="radius" /></g></svg>'),
        // Not an svg at all.
        sfc('<div><span>no drawing here</span></div>'),
        // Not an SFC: the rule has nothing to read.
        { code: 'const svg = "<svg><path d=\\"M0 0\\" /></svg>";', languageOptions: { parser: undefined } },
    ],
    invalid: [
        // The shape this rule exists for: a fixed drawing pasted inline.
        invalid(`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor">${CROSS}</svg>`, 'inlineIcon'),
        // Placing it — v-if, class, :class — does not make it data.
        invalid(`<svg v-if="open" class="x" :class="{ big }" viewBox="0 0 24 24">${CROSS}</svg>`, 'inlineIcon'),
        invalid(`<svg :width="size" viewBox="0 0 24 24">${CROSS}</svg>`, 'inlineIcon'),
        // Choosing between two fixed drawings inside one <svg> is still two icons.
        invalid(
            '<svg viewBox="0 0 24 24"><template v-if="ok"><path d="M20 6L9 17l-5-5" /></template><template v-else>' +
                `${CROSS}</template></svg>`,
            'inlineIcon',
        ),
        invalid('<svg viewBox="0 0 24 24"><path v-show="on" d="M8 5v14l11-7z" /></svg>', 'inlineIcon'),
        // Reported once, at the outermost <svg>, not again for one nested inside it.
        invalid('<svg viewBox="0 0 24 24"><svg x="2"><path d="M0 0h4" /></svg></svg>', 'inlineIcon'),
        // Two icons, two reports.
        invalid(
            `<div><svg viewBox="0 0 24 24">${CROSS}</svg><svg viewBox="0 0 24 24">${CROSS}</svg></div>`,
            'inlineIcon',
            'inlineIcon',
        ),
    ],
});

const ICON = `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor">${CROSS}</svg>`;

tester.run('icon-component', iconRules['icon-component'], {
    valid: [
        sfc(ICON),
        // A gradient that needs an id binds one, so two copies on a page do not collide.
        sfc(
            '<svg aria-hidden="true" viewBox="0 0 24 24"><defs><linearGradient :id="uid" /></defs>' +
                '<path :fill="`url(#${uid})`" d="M0 0h24v24H0z" /></svg>',
        ),
        // Comments around the root are not a second root.
        sfc(`<!-- close cross -->${ICON}`),
        // A <template> inside the drawing is not the file's template.
        sfc(
            '<svg aria-hidden="true" viewBox="0 0 24 24"><template v-if="on"><path d="M8 5v14l11-7z" /></template></svg>',
        ),
    ],
    invalid: [
        // Not hidden from screen readers — the 11 Orchid icons that were missing it.
        invalid(`<svg viewBox="0 0 24 24">${CROSS}</svg>`, 'ariaHidden'),
        invalid(`<svg aria-hidden="false" viewBox="0 0 24 24">${CROSS}</svg>`, 'ariaHidden'),
        invalid(`<svg :aria-hidden="hidden" viewBox="0 0 24 24">${CROSS}</svg>`, 'ariaHidden'),
        // An editor's leftover ids, which repeat every time the icon renders twice.
        invalid(
            '<svg aria-hidden="true" viewBox="0 0 32 32"><g id="SVGRepo_iconCarrier"><path id="diamond" d="M0 0h4" /></g></svg>',
            'fixedId',
            'fixedId',
        ),
        // Anything but exactly one <svg> at the root.
        invalid(`<span>${ICON}</span>`, 'oneSvg'),
        invalid(`${ICON}${ICON}`, 'oneSvg'),
        invalid('<p>not an icon</p>', 'oneSvg'),
    ],
});

// ── React ────────────────────────────────────────────────────────────────────

const jsxTester = new RuleTester({
    languageOptions: { parser: ts.parser, parserOptions: { ecmaFeatures: { jsx: true } } },
});
const tsx = (jsx) => ({ code: `export const Thing = () => (${jsx});`, filename: 'Thing.tsx' });
const invalidTsx = (jsx, ...messageIds) => ({ ...tsx(jsx), errors: messageIds.map((messageId) => ({ messageId })) });
const JSX_CROSS = '<line x1="18" y1="6" x2="6" y2="18" /><line x1={6} y1="6" x2="18" y2={`18`} />';

jsxTester.run('no-inline-svg in JSX', iconRules['no-inline-svg'], {
    valid: [
        tsx('<button aria-label="Close"><IconClose /></button>'),
        // Drawn from data: a computed attribute, a loop, a text child, a handler.
        tsx('<svg viewBox="0 0 100 40"><path d={linePath} /></svg>'),
        tsx('<svg viewBox="0 0 100 40">{bars.map((b) => <rect key={b.x} x={b.x} height={b.h} />)}</svg>'),
        tsx('<svg viewBox="0 0 100 40"><text x="0" y="10">{label}</text></svg>'),
        tsx('<svg viewBox="0 0 100 40"><circle cx="5" cy="5" r="2" onClick={pick} /></svg>'),
        // Content from outside: children, or injected markup.
        tsx('<svg viewBox="0 0 24 24">{children}</svg>'),
        tsx('<svg viewBox="0 0 24 24" dangerouslySetInnerHTML={{ __html: markup }} />'),
        // Data only on a nested element still makes the whole drawing data, chosen or not.
        tsx('<svg viewBox="0 0 24 24"><g><circle r={radius} /></g></svg>'),
        tsx('<svg viewBox="0 0 24 24">{open && <circle r={radius} />}</svg>'),
        tsx('<svg viewBox="0 0 24 24"><path {...shape} /></svg>'),
        tsx('<div><span>no drawing here</span></div>'),
    ],
    invalid: [
        invalidTsx(`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor">${JSX_CROSS}</svg>`, 'inlineIcon'),
        // Placing it — className, a computed width, the caller's props — does not make it data.
        invalidTsx(
            `<svg className={styles.icon} width={size} {...props} viewBox="0 0 24 24">${JSX_CROSS}</svg>`,
            'inlineIcon',
        ),
        // Choosing between two fixed drawings inside one <svg> is still two icons.
        invalidTsx(
            `<svg viewBox="0 0 24 24">{ok ? <path d="M20 6L9 17l-5-5" /> : <>${JSX_CROSS}</>}{/* tick or cross */}</svg>`,
            'inlineIcon',
        ),
        invalidTsx('<svg viewBox="0 0 24 24">{on && <path d="M8 5v14l11-7z" strokeWidth={2} />}</svg>', 'inlineIcon'),
        invalidTsx('<svg viewBox="0 0 24 24"><svg x="2"><path d="M0 0h4" /></svg></svg>', 'inlineIcon'),
        invalidTsx(
            `<div><svg viewBox="0 0 24 24">${JSX_CROSS}</svg><svg viewBox="0 0 24 24">${JSX_CROSS}</svg></div>`,
            'inlineIcon',
            'inlineIcon',
        ),
    ],
});

const JSX_ICON = `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" {...props}>${JSX_CROSS}</svg>`;
const iconFile = (jsx) => ({
    code: `import type { SVGProps } from 'react';\nexport function IconClose(props: SVGProps<SVGSVGElement>) {\n    return ${jsx};\n}\n`,
    filename: 'IconClose.tsx',
});
const invalidIcon = (jsx, ...messageIds) => ({
    ...iconFile(jsx),
    errors: messageIds.map((messageId) => ({ messageId })),
});

jsxTester.run('icon-component in JSX', iconRules['icon-component'], {
    valid: [
        iconFile(JSX_ICON),
        iconFile(JSX_ICON.replace('aria-hidden="true"', 'aria-hidden')),
        iconFile(JSX_ICON.replace('aria-hidden="true"', 'aria-hidden={true}')),
        // A gradient that needs an id takes one from useId(), so two copies on a page do not collide.
        iconFile(
            '<svg aria-hidden="true" viewBox="0 0 24 24"><defs><linearGradient id={uid} /></defs>' +
                '<path fill={`url(#${uid})`} d="M0 0h24v24H0z" /></svg>',
        ),
    ],
    invalid: [
        invalidIcon(`<svg viewBox="0 0 24 24">${JSX_CROSS}</svg>`, 'ariaHidden'),
        invalidIcon(`<svg aria-hidden="false" viewBox="0 0 24 24">${JSX_CROSS}</svg>`, 'ariaHidden'),
        invalidIcon(`<svg aria-hidden={hidden} viewBox="0 0 24 24">${JSX_CROSS}</svg>`, 'ariaHidden'),
        invalidIcon(
            '<svg aria-hidden="true" viewBox="0 0 32 32"><g id="SVGRepo_iconCarrier"><path id={"diamond"} d="M0 0h4" /></g></svg>',
            'fixedId',
            'fixedId',
        ),
        invalidIcon(`<span>${JSX_ICON}</span>`, 'oneSvg'),
        invalidIcon(`<>${JSX_ICON}</>`, 'oneSvg'),
        invalidIcon(`(big ? ${JSX_ICON} : ${JSX_ICON})`, 'oneSvg'),
        { code: 'export const IconNone = () => null;\n', filename: 'IconNone.tsx', errors: [{ messageId: 'oneSvg' }] },
    ],
});

// ── Angular ──────────────────────────────────────────────────────────────────

const ngTester = new RuleTester({ languageOptions: { parser: templateParser } });
const ng = (code) => ({ code, filename: 'thing.html' });
const NG_CROSS = '<path d="M18 6 6 18" /><path d="M6 6l12 12" />';

ngTester.run('no-inline-svg in an Angular template', iconRules['no-inline-svg'], {
    valid: [
        // The icon, used: its component fills the empty <svg>.
        ng('<button [attr.aria-label]="label"><svg appIconClose></svg></button>'),
        // Drawn from data: a bound attribute, a loop, an interpolation, projected content.
        ng('<svg viewBox="0 0 100 40"><path [attr.d]="linePath" /></svg>'),
        ng('<svg viewBox="0 0 100 40">@for (bar of bars; track bar.x) { <rect [attr.x]="bar.x" /> }</svg>'),
        ng('<svg viewBox="0 0 100 40"><text x="0" y="10">{{ label }}</text></svg>'),
        ng('<svg viewBox="0 0 24 24"><ng-content /></svg>'),
        ng('<svg viewBox="0 0 24 24" [innerHTML]="markup"></svg>'),
        ng('<svg viewBox="0 0 24 24">@switch (kind) { @case (1) { <circle [attr.r]="radius" /> } }</svg>'),
        // A nested <svg> is part of the outer drawing, judged once.
        ng('<svg viewBox="0 0 24 24"><svg x="2"><circle [attr.r]="radius" /></svg></svg>'),
    ],
    invalid: [
        { ...ng(`<svg viewBox="0 0 24 24">${NG_CROSS}</svg>`), errors: [{ messageId: 'inlineIconAngular' }] },
        // Its own bindings place it; they do not draw it.
        {
            ...ng(`<svg [class.active]="on" [attr.width]="size" viewBox="0 0 24 24">${NG_CROSS}</svg>`),
            errors: [{ messageId: 'inlineIconAngular' }],
        },
        // `@if` only chooses which fixed drawing shows.
        {
            ...ng(`<svg viewBox="0 0 24 24">@if (open) { ${NG_CROSS} } @else { <circle r="4" /> }</svg>`),
            errors: [{ messageId: 'inlineIconAngular' }],
        },
    ],
});

ngTester.run('icon-component on an Angular icon template', iconRules['icon-component'], {
    valid: [ng('<svg:path d="M18 6 6 18" /><svg:circle [attr.id]="uid" r="4" />')],
    invalid: [
        { ...ng('<path d="M18 6 6 18" />'), errors: [{ messageId: 'svgPrefix' }] },
        { ...ng(`<svg:svg>${'<svg:path d="M0 0" />'}</svg:svg>`), errors: [{ messageId: 'svgPrefix' }] },
        {
            ...ng('<svg:linearGradient id="fade" />'),
            errors: [{ messageId: 'fixedId', data: { bind: 'Bind one per instance with `[attr.id]`' } }],
        },
    ],
});

const tsTester = new RuleTester({ languageOptions: { parser: ts.parser, sourceType: 'module' } });
const NG_HOST = "host: { viewBox: '0 0 24 24', 'aria-hidden': 'true' }";
const ngIcon = (metadata = `selector: 'svg[appIconClose]', template: '<svg:path d="M0 0" />', ${NG_HOST}`) => ({
    code: `import { Component } from '@angular/core';

@Component({ ${metadata} })
export class IconClose {}
`,
    filename: 'icon-close.ts',
});
const invalidNgIcon = (metadata, ...messageIds) => ({
    ...ngIcon(metadata),
    errors: messageIds.map((messageId) => ({ messageId })),
});
const TEMPLATE = `template: '<svg:path d="M0 0" />'`;

tsTester.run('icon-component on an Angular icon component', iconRules['icon-component'], {
    valid: [ngIcon()],
    invalid: [
        invalidNgIcon(`selector: 'app-icon-close', ${TEMPLATE}, ${NG_HOST}`, 'angularSelector'),
        invalidNgIcon(`selector: 'svg[iconClose]', ${TEMPLATE}, ${NG_HOST}`, 'angularSelector'),
        invalidNgIcon(`selector: 'svg[appIconClose]', templateUrl: './icon-close.html', ${NG_HOST}`, 'angularShape'),
        invalidNgIcon(`selector: 'svg[appIconClose]', ${TEMPLATE}`, 'hostAriaHidden'),
        invalidNgIcon(`selector: 'svg[appIconClose]', ${TEMPLATE}, host: { 'aria-hidden': 'false' }`, 'hostAriaHidden'),
        {
            ...invalidNgIcon(
                `selector: 'svg[appIconClose]', ${TEMPLATE}, host: { 'aria-hidden': 'true', id: 'close' }`,
                'fixedId',
            ),
        },
        {
            code: `import { Component } from '@angular/core';

@Component({ selector: 'svg[appIconA]', ${TEMPLATE}, ${NG_HOST} })
export class IconA {}

@Component({ selector: 'svg[appIconB]', ${TEMPLATE}, ${NG_HOST} })
export class IconB {}
`,
            filename: 'icons.ts',
            errors: [{ messageId: 'angularShape' }],
        },
        {
            code: "import { Component } from '@angular/core';\n\nexport const NOT_AN_ICON = 1;\n",
            filename: 'icon-x.ts',
            errors: [{ messageId: 'angularShape' }],
        },
    ],
});

// ── Where they are on ────────────────────────────────────────────────────────

const ROOT = '/tmp/lint-config-eslint-test';

const severityOf = async (config, file, rule) => {
    const eslint = new ESLint({ overrideConfigFile: true, baseConfig: config, cwd: ROOT });
    const resolved = await eslint.calculateConfigForFile(`${ROOT}/${file}`);
    const entry = resolved?.rules[rule];
    if (entry === undefined) return 'absent';
    return Array.isArray(entry) ? entry[0] : entry;
};

const electronConfig = larry({ preset: 'electron', rootDir: ROOT, standards: electron.electronStandards() });
const fullstackConfig = larry({ preset: 'fullstack', rootDir: ROOT, standards: fullstack.fullstackStandards() });

const FAMILIES = [
    ['electron', electronConfig, 'src/renderer'],
    ['fullstack', fullstackConfig, 'frontend/src'],
];

test('every component outside the icons folder is held to no-inline-svg, in both families', async () => {
    for (const [family, config, src] of FAMILIES) {
        for (const file of [`${src}/App.vue`, `${src}/components/Home/HomePage.vue`, `${src}/views/charts/Bar.vue`]) {
            assert.equal(await severityOf(config, file, 'larry/no-inline-svg'), 2, `${family}: ${file}`);
            assert.equal(await severityOf(config, file, 'larry/icon-component'), 'absent', `${family}: ${file}`);
        }
    }
});

test('a file in components/icons/ is an icon component, and is the one place an <svg> may be fixed', async () => {
    for (const [family, config, src] of FAMILIES) {
        const file = `${src}/components/icons/IconClose.vue`;
        assert.equal(await severityOf(config, file, 'larry/icon-component'), 2, family);
        assert.equal(await severityOf(config, file, 'larry/no-inline-svg'), 'absent', family);
    }
});

test('a folder that only shares the name, deeper down, is not the icons folder', async () => {
    const file = 'frontend/src/components/Admin/components/icons/IconX.vue';
    assert.equal(await severityOf(fullstackConfig, file, 'larry/no-inline-svg'), 2);
    assert.equal(await severityOf(fullstackConfig, file, 'larry/icon-component'), 'absent');
});

const reactRoot = mkdtempSync(path.join(tmpdir(), 'lint-config-icons-'));
writeFileSync(path.join(reactRoot, 'larry.config.ts'), "export default { frontend: 'react' };\n");
after(() => rmSync(reactRoot, { recursive: true, force: true }));

const REACT_APPS = [
    ['electron', electron.electronStandards, 'src/renderer'],
    ['fullstack', fullstack.fullstackStandards, 'frontend/src'],
    ['spa', spa.spaStandards, 'src'],
    ['tauri', tauri.tauriStandards, 'src'],
];

test('a React app holds its .tsx components to the icon rules, and its icons folder to icon-component', async () => {
    for (const [preset, standards, src] of REACT_APPS) {
        const config = larry({ preset, rootDir: reactRoot, standards: standards() });
        const severity = async (file, rule) => {
            const eslint = new ESLint({ overrideConfigFile: true, baseConfig: config, cwd: reactRoot });
            const entry = (await eslint.calculateConfigForFile(`${reactRoot}/${file}`))?.rules[rule];
            return entry === undefined ? 'absent' : entry[0];
        };
        assert.equal(await severity(`${src}/views/charts/Bar.tsx`, 'larry/no-inline-svg'), 2, preset);
        assert.equal(await severity(`${src}/views/charts/Bar.tsx`, 'larry/icon-component'), 'absent', preset);
        assert.equal(await severity(`${src}/components/icons/IconClose.tsx`, 'larry/icon-component'), 2, preset);
        assert.equal(await severity(`${src}/components/icons/IconClose.tsx`, 'larry/no-inline-svg'), 'absent', preset);
    }
});

const angularRoot = mkdtempSync(path.join(tmpdir(), 'lint-config-icons-ng-'));
writeFileSync(path.join(angularRoot, 'larry.config.ts'), "export default { frontend: 'angular' };\n");
after(() => rmSync(angularRoot, { recursive: true, force: true }));

test('an Angular app holds its templates to no-inline-svg, and shared/icons/ to icon-component', async () => {
    for (const [preset, standards, src] of REACT_APPS) {
        const config = larry({ preset, rootDir: angularRoot, standards: standards() });
        const severity = async (file, rule) => {
            const eslint = new ESLint({ overrideConfigFile: true, baseConfig: config, cwd: angularRoot });
            const entry = (await eslint.calculateConfigForFile(`${angularRoot}/${file}`))?.rules[rule];
            return entry === undefined ? 'absent' : entry[0];
        };
        assert.equal(await severity(`${src}/app/notes/note-list.html`, 'larry/no-inline-svg'), 2, preset);
        assert.equal(await severity(`${src}/app/notes/note-list.html`, 'larry/icon-component'), 'absent', preset);
        const icon = `${src}/app/shared/icons/icon-close.ts`;
        assert.equal(await severity(icon, 'larry/icon-component'), 2, preset);
        // Its inline template, as angular-eslint's processor hands it to the rules.
        assert.equal(
            await severity(`${icon}/1_inline-template-icon-close.ts-1.component.html`, 'larry/icon-component'),
            2,
            preset,
        );
        // An icon is told how to be one, not to move to the folder it is in.
        assert.equal(
            await severity(`${icon}/1_inline-template-icon-close.ts-1.component.html`, 'larry/no-inline-svg'),
            'absent',
            preset,
        );
        assert.equal(await severity(`${src}/app/notes/note-list.ts`, 'larry/icon-component'), 'absent', preset);
    }
});
