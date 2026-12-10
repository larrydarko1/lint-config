/**
 * `larry/no-unsanitized-html`, run through ESLint's RuleTester. The values it follows are the
 * ones apps really hand a sink: an SVG icon kept in a `const`, a `?:` between two of them, a
 * template built from escaped pieces. Then `larry/no-html-binding` on Angular templates. Where
 * each is switched on is in eslint-standards.test.js.
 */
import { describe, it } from 'node:test';
import * as templateParser from '@angular-eslint/template-parser';
import { RuleTester } from 'eslint';
import ts from 'typescript-eslint';

import { htmlSinkRules } from '../src/eslint/rules/html-sinks.ts';

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const tester = new RuleTester({ languageOptions: { parser: ts.parser, sourceType: 'module' } });

/** The problem for `text` reaching `sink`. */
const html = (text, sink = '`innerHTML`') => ({ messageId: 'html', data: { text, sink } });
const renderInline = [{ sanitizers: ['renderInline'] }];

tester.run('no-unsanitized-html', htmlSinkRules['no-unsanitized-html'], {
    valid: [
        "el.innerHTML = '<svg><polygon/></svg>';",
        "el.innerHTML = '';",
        'el.innerHTML = escapeHtml(note.title);',
        'el.innerHTML = this.escapeHtml(note.title);',
        'el.innerHTML = `<b>${escapeHtml(note.title)}</b>`;',
        'el.innerHTML = escapeHtml`<b>${note.title}</b>`;',
        'el.innerHTML = DOMPurify.sanitize(note.body);',
        'el.innerHTML = DOMPurify?.sanitize(note.body);',
        'el.innerHTML = escapeHtml(note.title) as string;',
        "el.innerHTML = escapeHtml(note.title) || '—';",
        // Numbers and booleans carry no markup.
        'el.innerHTML = `${count * 2} of ${total - 1}`;',
        'el.innerHTML = `${typeof value}`;',
        // Markup the project wrote, kept in a const, whole or built from other consts.
        "const icon = '<svg/>';\nel.innerHTML = icon;",
        "const head = '<svg>';\nconst play = `${head}<polygon/></svg>`;\nel.innerHTML = play;",
        "const play = '<svg/>';\nconst pause = '<svg/>';\nel.innerHTML = playing ? pause : play;",
        "export const ICON = '<svg/>';\nfunction show() { el.innerHTML = ICON; }",
        "el.insertAdjacentHTML('beforeend', escapeHtml(text));",
        "range.createContextualFragment('<b></b>');",
        "document.write('<p></p>');",
        // Reading a sink, or setting text.
        'el.textContent = note.title;',
        'const markup = el.outerHTML;',
        "const empty = el.innerHTML === '';",
        // A stream or a file handle writes bytes, not a document.
        'await writable.write(blob);\nstream.write(userText);',
        "await import('./views/Home.vue');",
        "const page = import.meta.env.DEV ? './dev.js' : './prod.js';\nawait import(page);",
        // The project names its own.
        { code: 'el.innerHTML = renderInline(cell);', options: renderInline },
        { code: 'el.innerHTML = this.renderInline(cell);', options: renderInline },
        { code: 'el.innerHTML = marked.parseInline(text);', options: [{ sanitizers: ['marked.parseInline'] }] },
    ],
    invalid: [
        { code: 'el.innerHTML = note.title;', errors: [html('note.title')] },
        { code: 'el.innerHTML = `<b>${note.title}</b>`;', errors: [html('note.title')] },
        { code: "el.innerHTML = '<b>' + escapeHtml(a) + name;", errors: [html('name')] },
        { code: 'el.innerHTML = DOMPurify.sanitize(a) + b;', errors: [html('b')] },
        {
            code: "el.innerHTML = escapeHtml(a).replace('x', raw);",
            errors: [html("escapeHtml(a).replace('x', raw)")],
        },
        { code: 'el.innerHTML = cached ?? DOMPurify.sanitize(raw);', errors: [html('cached')] },
        { code: "const pause = '<svg/>';\nel.innerHTML = playing ? pause : label;", errors: [html('label')] },
        { code: 'el.innerHTML = renderInline(cell);', errors: [html('renderInline(cell)')] },
        { code: 'el.innerHTML = renderInline(a) + b;', options: renderInline, errors: [html('b')] },
        // A const is followed to what it holds; anything else bound to a name is not.
        { code: 'const icon = location.hash;\nel.innerHTML = icon;', errors: [html('location.hash')] },
        { code: "let icon = '<svg/>';\nel.innerHTML = icon;", errors: [html('icon')] },
        { code: "var icon = '<svg/>';\nel.innerHTML = icon;", errors: [html('icon')] },
        { code: 'function show(markup) { el.innerHTML = markup; }', errors: [html('markup')] },
        { code: "import { banner } from './banner';\nel.innerHTML = banner;", errors: [html('banner')] },
        { code: 'const { markup } = props;\nel.innerHTML = markup;', errors: [html('markup')] },
        { code: 'for (const row of rows) el.innerHTML = row;', errors: [html('row')] },
        // Every way to reach a sink.
        { code: 'el.innerHTML += userText;', errors: [html('userText')] },
        { code: 'el.innerHTML ||= userText;', errors: [html('userText')] },
        { code: "el['innerHTML'] = userText;", errors: [html('userText')] },
        { code: 'el.outerHTML = userText;', errors: [html('userText', '`outerHTML`')] },
        { code: 'frame.srcdoc = userText;', errors: [html('userText', '`srcdoc`')] },
        {
            code: "el.insertAdjacentHTML('beforeend', userText);",
            errors: [html('userText', '`insertAdjacentHTML()`')],
        },
        { code: 'document.write(userText);', errors: [html('userText', '`document.write()`')] },
        { code: 'document.writeln(userText);', errors: [html('userText', '`document.writeln()`')] },
        { code: 'frame.contentDocument.write(userText);', errors: [html('userText', '`document.write()`')] },
        { code: 'frame.contentWindow?.document.write(userText);', errors: [html('userText', '`document.write()`')] },
        {
            code: 'range.createContextualFragment(userText);',
            errors: [html('userText', '`createContextualFragment()`')],
        },
        { code: 'el.setHTMLUnsafe(userText);', errors: [html('userText', '`setHTMLUnsafe()`')] },
        // `import()` runs what it loads, and escaping HTML says nothing about a path.
        { code: 'await import(userPath);', errors: [{ messageId: 'import', data: { text: 'userPath' } }] },
        {
            code: 'await import(`./locales/${escapeHtml(lang)}.json`);',
            errors: [{ messageId: 'import', data: { text: 'escapeHtml(lang)' } }],
        },
    ],
});

const jsxTester = new RuleTester({
    languageOptions: { parser: ts.parser, sourceType: 'module', parserOptions: { ecmaFeatures: { jsx: true } } },
});

/** The problem for `text` reaching React's `dangerouslySetInnerHTML`. */
const react = (text) => ({ messageId: 'react', data: { text } });

jsxTester.run('no-unsanitized-html, React', htmlSinkRules['no-unsanitized-html'], {
    valid: [
        '<div dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(note.body) }} />;',
        "<span dangerouslySetInnerHTML={{ __html: '<svg/>' }} />;",
        '<p dangerouslySetInnerHTML={{ __html: `<b>${escapeHtml(note.title)}</b>` }} />;',
        // The markup or the whole object in a const, as an icon set keeps it.
        "const ICON = '<svg/>';\nconst Icon = () => <i dangerouslySetInnerHTML={{ __html: ICON }} />;",
        "const markup = { __html: '<svg/>' };\nconst Icon = () => <i dangerouslySetInnerHTML={markup} />;",
        "createElement('div', { dangerouslySetInnerHTML: { __html: escapeHtml(text) } });",
        // React escapes a child and an ordinary prop itself.
        '<p title={note.title}>{note.body}</p>;',
        // Reading the prop back out is not setting it.
        'const { dangerouslySetInnerHTML } = props;',
        {
            code: '<div dangerouslySetInnerHTML={{ __html: renderMarkdown(text) }} />;',
            options: [{ sanitizers: ['renderMarkdown'] }],
        },
    ],
    invalid: [
        { code: '<div dangerouslySetInnerHTML={{ __html: note.body }} />;', errors: [react('note.body')] },
        { code: '<div dangerouslySetInnerHTML={{ __html }} />;', errors: [react('__html')] },
        {
            code: '<p dangerouslySetInnerHTML={{ __html: `<b>${note.title}</b>` }} />;',
            errors: [react('note.title')],
        },
        { code: '<div dangerouslySetInnerHTML={props.html} />;', errors: [react('props.html')] },
        {
            code: 'const markup = { __html: location.hash };\nconst Raw = () => <div dangerouslySetInnerHTML={markup} />;',
            errors: [react('location.hash')],
        },
        // A spread may carry the `__html` the rule cannot see.
        {
            code: '<div dangerouslySetInnerHTML={{ ...defaults, __html: escapeHtml(text) }} />;',
            errors: [react('{ ...defaults, __html: escapeHtml(text) }')],
        },
        {
            code: "createElement('div', { dangerouslySetInnerHTML: { __html: text } });",
            errors: [react('text')],
        },
        { code: "createElement('div', { 'dangerouslySetInnerHTML': { __html: text } });", errors: [react('text')] },
    ],
});

/** The problem for `text` handed to `sink`, which turns Angular's sanitizer off. */
const bypass = (text, sink = 'bypassSecurityTrustHtml') => ({ messageId: 'angular', data: { text, sink } });

tester.run('no-unsanitized-html, Angular', htmlSinkRules['no-unsanitized-html'], {
    valid: [
        "this.sanitizer.bypassSecurityTrustHtml('<svg/>');",
        'sanitizer.bypassSecurityTrustHtml(DOMPurify.sanitize(note.body));',
        "const ICON = '<b>x</b>';\nsanitizer.bypassSecurityTrustResourceUrl(ICON);",
        {
            code: 'sanitizer.bypassSecurityTrustHtml(renderMarkdown(text));',
            options: [{ sanitizers: ['renderMarkdown'] }],
        },
        // Another method of that name stem is not the sanitizer's.
        'sanitizer.bypassSecurityTrustEverything(text);',
    ],
    invalid: [
        { code: 'this.sanitizer.bypassSecurityTrustHtml(note.body);', errors: [bypass('note.body')] },
        {
            code: 'sanitizer.bypassSecurityTrustUrl(`javascript:${code}`);',
            errors: [bypass('code', 'bypassSecurityTrustUrl')],
        },
        { code: 'sanitizer.bypassSecurityTrustStyle(css);', errors: [bypass('css', 'bypassSecurityTrustStyle')] },
        { code: 'sanitizer.bypassSecurityTrustScript(src);', errors: [bypass('src', 'bypassSecurityTrustScript')] },
        {
            code: 'sanitizer.bypassSecurityTrustResourceUrl(url);',
            errors: [bypass('url', 'bypassSecurityTrustResourceUrl')],
        },
    ],
});

const templateTester = new RuleTester({ languageOptions: { parser: templateParser } });

templateTester.run('no-html-binding', htmlSinkRules['no-html-binding'], {
    valid: [
        { code: '<p>{{ note.body }}</p>', filename: 'note.html' },
        { code: '<p [textContent]="note.body" [title]="note.title"></p>', filename: 'note.html' },
    ],
    invalid: [
        {
            code: '<div [innerHTML]="note.body"></div>',
            filename: 'note.html',
            errors: [{ messageId: 'binding', data: { name: 'innerHTML', interpolation: '{{ value }}' } }],
        },
        {
            code: '@if (open) { <div [outerHTML]="html"></div> }',
            filename: 'note.html',
            errors: [{ messageId: 'binding', data: { name: 'outerHTML', interpolation: '{{ value }}' } }],
        },
    ],
});
