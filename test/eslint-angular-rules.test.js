/**
 * The two rules only an Angular app has, run through ESLint's RuleTester: `no-raw-text` on
 * templates, through angular-eslint's template parser, and `angular-imports` on its code.
 */
import { describe, it } from 'node:test';
import * as templateParser from '@angular-eslint/template-parser';
import { RuleTester } from 'eslint';
import ts from 'typescript-eslint';

import { angularImportRules } from '../src/eslint/rules/angular-imports.ts';
import { rawTextRules } from '../src/eslint/rules/raw-text.ts';

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const templates = new RuleTester({ languageOptions: { parser: templateParser } });
const html = (code, options) => ({ code, filename: 'thing.html', ...(options && { options: [options] }) });

templates.run('no-raw-text', rawTextRules['no-raw-text'], {
    valid: [
        html("<p>{{ 'notes.empty' | transloco }}</p>"),
        // Numbers, punctuation, symbols and whitespace read the same in every language.
        html('<span> 1 / {{ total }} · → </span>'),
        html('<img [alt]="\'profile.photo\' | transloco" src="/a.png" />'),
        html('<button [attr.aria-label]="\'actions.close\' | transloco">×</button>'),
        // An attribute no person reads is not copy.
        html('<input type="email" name="email" autocomplete="email" />'),
        // The brand name is listed.
        html('<h1>Notedly</h1>', { ignoreText: ['Notedly'] }),
    ],
    invalid: [
        {
            ...html('<p>No notes yet</p>'),
            errors: [
                { message: /^`No notes yet` is copy written in one language: .* `\{\{ 'key' \| transloco \}\}`\./ },
            ],
        },
        { ...html('@if (empty) { <p>Nothing here</p> }'), errors: [{ messageId: 'text' }] },
        {
            ...html('<img alt="A photo" src="/a.png" />'),
            errors: [
                { message: /^`alt="A photo"` is read by a person, so it is copy: .*`\[alt\]="'key' \| transloco"`/ },
            ],
        },
        { ...html('<button aria-label="Close">×</button>'), errors: [{ messageId: 'attribute' }] },
        { ...html('<input placeholder="Search" />'), errors: [{ messageId: 'attribute' }] },
        // Only the listed text is spared.
        { ...html('<h1>Notedly Pro</h1>', { ignoreText: ['Notedly'] }), errors: [{ messageId: 'text' }] },
    ],
});

const code = new RuleTester({ languageOptions: { parser: ts.parser, sourceType: 'module' } });

code.run('angular-imports', angularImportRules['angular-imports'], {
    valid: [
        "import { Component, inject, signal } from '@angular/core';",
        "import { form, Field } from '@angular/forms/signals';",
        "import { provideHttpClient } from '@angular/common/http';",
        "import { TestBed } from '@angular/core/testing';",
        "import { IntlMessageFormat } from 'intl-messageformat';",
    ],
    invalid: [
        {
            code: "import { Component, Injectable } from '@angular/core';",
            errors: [{ message: /^`Injectable` from `@angular\/core`: A service is `@Service\(\)`/ }],
        },
        {
            code: "import { NgModule, provideZoneChangeDetection as zone } from '@angular/core';",
            errors: [
                { message: /^`NgModule` from `@angular\/core`: / },
                { message: /^`provideZoneChangeDetection` from `@angular\/core`: The app is zoneless/ },
            ],
        },
        {
            code: "import { FormControl } from '@angular/forms';",
            errors: [{ message: /^`import` from `@angular\/forms`: Forms are Signal Forms/ }],
        },
        {
            code: "import { HttpTestingController } from '@angular/common/http/testing';",
            errors: [{ message: /^`import` from `@angular\/common\/http\/testing`: Tests answer HTTP with MSW/ }],
        },
        { code: "import 'zone.js';", errors: [{ message: /^`import` from `zone\.js`: / }] },
        {
            code: "import { provideTranslocoMessageformat } from '@jsverse/transloco-messageformat';",
            errors: [{ message: /^`import` from `@jsverse\/transloco-messageformat`: .*`new Function`/ }],
        },
        { code: "import MessageFormat from '@messageformat/core';", errors: [{ message: /`new Function`/ }] },
    ],
});
