/**
 * `larry/no-unescaped-regexp`, run through ESLint's RuleTester. The patterns it follows are the
 * ones apps really build: a search term escaped into a `const`, a hex key's length as a count,
 * a helper that escapes, a name read into `String.raw`. Where it is switched on is in
 * eslint-standards.test.js.
 */
import { describe, it } from 'node:test';
import { RuleTester } from 'eslint';
import ts from 'typescript-eslint';

import { regexpRules } from '../src/eslint/rules/regexps.ts';

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const tester = new RuleTester({ languageOptions: { parser: ts.parser, sourceType: 'module' } });

/** The problem for `text` reaching a RegExp. */
const unescaped = (text) => ({ messageId: 'unescaped', data: { text } });

/** The escape written out, as projects copy it: `.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')`. */
const ESCAPE = ".replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&')";

tester.run('no-unescaped-regexp', regexpRules['no-unescaped-regexp'], {
    valid: [
        "new RegExp('^x$', 'g');",
        "new RegExp(/^x$/, 'g');",
        "RegExp('^x$');",
        'new RegExp();',
        // Another RegExp's pattern, checked where that one was built.
        "new RegExp(other.source, 'g');",
        "new RegExp(escapeRegex(term), 'i');",
        "new RegExp(RegExp.escape(term), 'i');",
        'new RegExp(this.escapeRegex(term));',
        'new RegExp(escapeRegex(term) as string);',
        "new RegExp('^' + escapeRegex(name) + '$');",
        "new RegExp(strict ? '^x$' : 'x');",
        // A count says how many, and adds no alternation or backtracking.
        'new RegExp(`^[0-9a-fA-F]{${hexLength}}$`);',
        'new RegExp(`^[0-9a-f]{${min},${max}}$`);',
        'new RegExp(`^a{2,${max}}$`);',
        'new RegExp(`^a{${min},}$`);',
        'new RegExp(`^a{${count * 2}}$`);',
        'new RegExp(String.raw`\\d{${digits}}`);',
        'new RegExp(String.raw`\\b${RegExp.escape(name)}\\s*=`);',
        // A pattern the project wrote, kept in a const.
        "const WORD = '\\\\w+';\nnew RegExp(`^${WORD}$`);",
        `const escaped = query${ESCAPE};\nnew RegExp(\`(\${escaped})|\\\\b\${escaped}\\\\b\`, 'gi');`,
        `const escaped = query${ESCAPE.replace('replace', 'replaceAll')};\nnew RegExp(escaped);`,
        // A helper of the file's own, declared after its use or bound to a const.
        `export const find = (name) => new RegExp(\`^\${escapeRegExp(name)}$\`);\nfunction escapeRegExp(text) {\n    return text${ESCAPE};\n}`,
        `const escape = (text) => text${ESCAPE};\nnew RegExp(escape(name));`,
        `function escape(text) {\n    const out = text${ESCAPE};\n    return out;\n}\nnew RegExp(escape(name));`,
        // The escape written out with `String.raw` as its replacement.
        'new RegExp(name.replace(/[.*+?^${}()|[\\]\\\\]/g, String.raw`\\$&`));',
        // `escapeRegex` on any object, and a list of names escaped one by one, then joined.
        'new RegExp(utils.escapeRegex(term));',
        "new RegExp(`^(?:${names.map(RegExp.escape).join('|')})$`);",
        "new RegExp(names.map((name) => RegExp.escape(name)).join('|'));",
        'new RegExp(names.map((name) => escapeRegex(name)).join());',
        `const escape = (text) => text${ESCAPE};\nnew RegExp(\`(\${aliases.map(escape).join('|')})\`);`,
        // A RegExp of the file's own is not the global one.
        'function RegExp(pattern) {}\nRegExp(input);',
    ],
    invalid: [
        { code: "new RegExp(term, 'i');", errors: [unescaped('term')] },
        { code: 'RegExp(term);', errors: [unescaped('term')] },
        { code: 'new RegExp(`^${term}$`);', errors: [unescaped('term')] },
        { code: "new RegExp('^' + name);", errors: [unescaped('name')] },
        { code: 'new RegExp(req.query.q);', errors: [unescaped('req.query.q')] },
        { code: 'new RegExp(...parts);', errors: [unescaped('...parts')] },
        { code: "let pattern = '^x$';\nnew RegExp(pattern);", errors: [unescaped('pattern')] },
        { code: 'new RegExp(String.raw`\\b${name}\\b`);', errors: [unescaped('name')] },
        { code: 'new RegExp(raw`${name}`);', errors: [unescaped('raw`${name}`')] },
        // A brace closes the interpolation but none opens it: pattern, not count.
        { code: 'new RegExp(`^${term}}$`);', errors: [unescaped('term')] },
        // An escaped brace is a literal one.
        { code: 'new RegExp(`\\\\{${term}}`);', errors: [unescaped('term')] },
        {
            code: `export const safe = (text) => text${ESCAPE};\nexport function find(name, text) {\n    const trimmed = name.trim().replace(/\\s+/g, ' ');\n    return new RegExp(\`^\${trimmed}$\`).test(text);\n}`,
            errors: [unescaped("name.trim().replace(/\\s+/g, ' ')")],
        },
        // An escape that leaves a metacharacter out, or replaces with something else.
        {
            code: "new RegExp(name.replace(/[.*+?]/g, '\\\\$&'));",
            errors: [unescaped("name.replace(/[.*+?]/g, '\\\\$&')")],
        },
        {
            code: `new RegExp(name${ESCAPE.replace("'\\\\$&'", "'_'")});`,
            errors: [unescaped(`name${ESCAPE.replace("'\\\\$&'", "'_'")}`)],
        },
        {
            code: 'function wrap(text) {\n    return text.trim();\n}\nnew RegExp(wrap(name));',
            errors: [unescaped('wrap(name)')],
        },
        {
            code: 'function loop(text) {\n    return loop(text);\n}\nnew RegExp(loop(name));',
            errors: [unescaped('loop(name)')],
        },
        { code: 'new RegExp(escapeRegex(a) + b);', errors: [unescaped('b')] },
        // A list joined as it is, mapped through something that does not escape, or joined by a pattern.
        { code: "new RegExp(names.join('|'));", errors: [unescaped("names.join('|')")] },
        {
            code: "new RegExp(names.map((name) => name.trim()).join('|'));",
            errors: [unescaped("names.map((name) => name.trim()).join('|')")],
        },
        {
            code: 'new RegExp(names.map(RegExp.escape).join(separator));',
            errors: [unescaped('names.map(RegExp.escape).join(separator)')],
        },
        { code: 'new RegExp(names.map(RegExp.escape)[0]);', errors: [unescaped('names.map(RegExp.escape)[0]')] },
    ],
});
