# @larrydarko/lint-config

Formatting, linting, commit rules and CI quality gates for my projects, kept in one package so a
rule is changed once and every project picks it up on its next update.

It is opinionated and built for seven kinds of project, with an eighth family for code that is none
of them:

- **fullstack**: a Vue frontend and an Express API as npm workspaces, with a worker, a database
  and a websocket gateway.
- **api**: an Express API in one package, with its clients in other repositories.
- **electron**: a Vue desktop app split into main, preload and renderer.
- **library**: a TypeScript package published to npm, tested with `node --test`. This package is one.
- **spa**: a Vue app built by Vite, in one package, with no server of its own.
- **tauri**: a Vue app in a Tauri webview, with a Rust side.
- **vs-extension**: a VS Code extension, bundled for the editor, with an E2E suite that runs in a real editor.
- **base**: anything else. It assumes no layout, and holds only the rules and gates that fit any
  TypeScript project. You write its settings in `larry.config.ts` yourself: `larry check` refuses a
  value it doesn't know, but not one that is wrong for the project. A base project with a React
  frontend that leaves out `frontend: 'react'` is linted with no React rules.

You are welcome to use it, but expect the defaults to be mine. Every setting that varies between
projects is an option, and everything else is fixed.

> **Status:** pre-1.0, so any minor version may break.

## Contents

- [Install](#install)
- [Set up a project](#set-up-a-project)
- [Upgrade from an older release](#upgrade-from-an-older-release)
- [Config files](#config-files)
- [Git hooks](#git-hooks)
- [ESLint](#eslint)
- [Stylelint, commitlint, lint-staged](#stylelint-commitlint-lint-staged)
- [CI gates](#ci-gates)
- [Response schemas](#response-schemas)
- [The API contract](#the-api-contract)
- [The job contract](#the-job-contract)
- [Response-leak tripwire](#response-leak-tripwire)
- [Server-error tripwire](#server-error-tripwire)
- [The toolchain](#the-toolchain)
- [Working on this package](#working-on-this-package)

## Install

Requires Node 24 or later and an ESM project (`"type": "module"`).

```bash
npm i -D @larrydarko/lint-config
```

Install only this package. ESLint, Prettier, Stylelint, commitlint, lint-staged, husky, knip,
jscpd and every plugin come with it. See [The toolchain](#the-toolchain) for why you should not
list them yourself.

## Set up a project

```bash
npx --no larry init spa --distribution closed   # the family, and whether the app's source is published
npm install                                     # `prepare` installs the git hooks
npx --no larry doctor                           # checks the install
```

`--no` stops npx from downloading what it can't find. The npm registry has an unrelated package
called `larry`, so where the install above failed or `node_modules` is out of date, a plain
`npx larry` offers to download that one and run it, and in a script or CI it does so without asking.

A family with choices needs a flag for each, since init doesn't guess what the project is built
with: `--frontend` (`vue`, `react` or `angular`) and `--styling` (`scss` or `tailwind`) for an app,
`--database` for an `api`, `fullstack` (`mongo`, `postgres` or `none`) or `spa` (`supabase` or
`none`), and `--architecture` (`layered` or `hexagonal`) for `fullstack`. The command above, for
an spa, becomes
`npx --no larry init spa --distribution closed --frontend vue --styling scss --database none`.
Run without one, init lists the flags still needed and what the project shows for each, such as a
dependency on `react`.

The base family also needs `--runtime node`, `browser` or `both`, since nothing in the repository
says where its source runs, and `--versioning semver` or `calver`, since no family decides how its
releases are numbered (see [Versioning](#versioning)):
`npx --no larry init base --distribution open --runtime node --versioning semver`.

At a terminal, `npx --no larry init` on its own asks for each of these: the family (starting on the one
package.json points at, such as spa for a project that depends on Vue), the distribution, the
family's choices and, for base, the runtime and the versioning. A choice the project shows starts
highlighted with the reason beside it; where nothing shows one, the question starts on "choose
one", and Enter there asks again. A flag that is given is not asked again. When it finishes it
prints the command that skips the questions. In CI or a pipe nothing is asked: a missing option is
a usage error, as it is above. Stopping at a question writes nothing and exits 130.

`larry init` writes what the sections below describe: each tool's config file, the git hooks,
`larry.config.ts`, a CI workflow that `pipeline` accepts, `.jscpd.json`, `.prettierignore`, a
`.gitignore` and a `CHANGELOG.md` whose intro names the project's version scheme, with only
`[Unreleased]`. It adds the `prepare`, `lint`, `format:check`, `check` and `ci:check` scripts, and
`engines.node` at the project's Node major (see [Node major](#node-major)), and writes
`package.json` with its fields in the order the `package-json` gate holds them to, which a
scaffolder's template may not be in. `ci:check` and the workflow also run `typecheck` and `test`
when the project has those scripts. A file or script that already exists is left as it is, so
running init again only fills in what is missing, and it is safe in a project that is partly set up.
It never sets `"type": "module"`, because that changes how every `.js` file loads; it says so
instead.

`--distribution` is the `licenses` gate's one required option (see [CI gates](#ci-gates)).
`larry.config.ts` starts with `code-style`, `duplication` and `licenses` filled in from the folders
that exist. A gate whose required options name the project's own files, such as `i18n`'s locale
folder or `testing`'s layout, is skipped with what it needs as the reason, so `larry check` prints
it on every run until it is set up. A library or a base project has none of those, an app with a UI has five, and a full-stack app has eleven.
The base family has no folders to assume, so `eslint.config.js` names the ones init found, and
init says to add the rest.

`larry doctor` checks what goes wrong before any gate can run, and changes nothing:

- Node is at least the version this package needs, and `package.json` is an ES module.
- `larry.config.ts` loads and validates. With none, and gate scripts from an older release, it
  points at `larry upgrade`. An option under a name a release changed fails it, with the same
  pointer.
- This package is a dependency and installed. A copy installed from a local path is noted, since
  it can't be committed. A `node_modules` entry that is a symlink to a folder is a problem: the
  tools it installs stay inside that folder, so the CLIs are missing.
- `.npmrc` has no `install-links=true` left over from testing a local copy.
- Every CLI is at the top of `node_modules`, at the version pinned here, and the project lists
  none of the tools itself.
- `prepare` runs husky, both hooks exist, and git runs them.
- Each tool has its config file, under any name the tool reads.
- On the base family, whether `package.json` looks like a kind of project another family is for.
  That is a note, which fails nothing.

It exits 1 when anything is wrong, with what to do under each problem.

At a terminal, `larry doctor` and `larry upgrade` colour their marks and the commands they name:
green for what passed or was added, red for a problem or a removed file, yellow for a note. The
text is the same without the colour, which a pipe, `NO_COLOR` or `FORCE_COLOR=0` leaves out.

## Upgrade from an older release

```bash
npm i -D @larrydarko/lint-config
npx --no larry upgrade --dry-run   # lists what it would change
npx --no larry upgrade             # changes it; read the diff, then run `npm run ci:check`
```

Then follow the release's **Upgrading** steps in [CHANGELOG.md](CHANGELOG.md), for every release
you skipped: they cover what `larry upgrade` can't do for you, such as fixing code a new rule
refuses.

`larry upgrade` rewrites what an older release set up into what this one reads. Each step looks
for the old shape itself rather than going by version numbers, so it works however many releases
a project skipped, and running it again changes nothing. Nothing is written unless every step
runs.

- **Gate scripts → `larry.config.ts`.** Before `larry`, a project ran each gate from its own
  script: any `scripts/checks/check-*.ts`, or any file a package.json script runs that imports a
  gate, wherever it is kept. A script that imports one gate and calls its `check*` function once
  becomes that gate's entry in `larry.config.ts`, with the call's argument as its options, comments
  included, and the imports those options use. A `const` above the call that the options use, such
  as a size baseline, moves too, above the config's default export. The package.json script that
  ran it is removed, and `ci:check` and the CI workflow run `larry check` where they ran it, taking
  out the steps it replaces. A script that does anything more stays, and the upgrade says why: it
  runs code of its own, declares something its options don't use or another script also declares,
  passes `root`, uses `import.meta`, or is run with arguments or along with other commands. When the upgrade writes a new
  `larry.config.ts`, each gate no script ran is skipped with that as the reason, so the project is
  checked the same way as before. Remove a skip to run that gate.
- **Renamed options.** When a release renames a gate's option, `larry check` stops on the old name
  and says so, and `larry upgrade` renames it in `larry.config.ts`, keeping its value and comments.
  Upgrade knows every rename ever made, so it catches up a project that skipped releases. An option
  whose job moved out of `larry.config.ts` is refused the same way, with where it went; upgrade
  deletes it when nothing in it needs carrying over.
- **Choices left out.** A `larry.config.ts` from before every choice was required may leave out
  `frontend`, `styling`, `database` or `architecture`. Upgrade writes each one the family has
  beside `family`: what the project shows, such as a dependency on `react`, or else what the line
  left out used to mean. For each choice with more than one value it prints the line it wrote, why,
  and the values the family takes. Check each one before running `ci:check`.

## Config files

`larry init` writes these. Each tool gets one small file that contains only what differs in this project:

```js
// prettier.config.js
export { default } from '@larrydarko/lint-config/prettier';

// commitlint.config.js
import { commitlint } from '@larrydarko/lint-config/commitlint';
export default commitlint();

// .stylelintrc.mjs
import { stylelint } from '@larrydarko/lint-config/stylelint';
export default stylelint({ spacingUnit: 'rem', mobileFirst: true });

// lint-staged.config.js
import { lintStaged } from '@larrydarko/lint-config/lint-staged';
export default lintStaged({ stylelint: true });

// knip.config.js
import { knip } from '@larrydarko/lint-config/knip';
export default knip({ entry: ['src/main.ts'], project: ['src/**/*.{ts,vue}'] });
```

Prettier takes no options. To change one value, spread `prettier` from the package root and
override that key, so the change is visible in the project's own config.

An app styled with Tailwind uses `tailwindPrettierConfig` instead. It adds
`prettier-plugin-tailwindcss`, which sorts each class list, and points it at the entry stylesheet
so the classes the project's tokens add sort among Tailwind's own:

```js
// prettier.config.js
import { tailwindPrettierConfig } from '@larrydarko/lint-config/prettier';
export default tailwindPrettierConfig('./src/styles/index.css');
```

Use `knip()` rather than a plain `knip.json`. knip turns on its ESLint, Prettier and lint-staged
support only for packages the project lists itself, and a project using this package lists none
of them. Without the helper, knip reports every config file above as unused. `knip()` turns that
support back on and tells knip which CLIs are installed. It also makes `larry.config.ts` an entry
point, since nothing imports it: `larry check` loads it by path. A React app's `i18next.config.ts`
and an Angular app's `transloco.config.ts` are entries too, for the same reason: their CLIs load
them, and knip has no plugin for either yet. Each is an entry of the workspace that holds it, so a full-stack app's `frontend/i18next.config.ts` belongs to
`frontend`. When your config names no `entry`, knip's default entries are kept alongside it. Options
you pass win.

A library's entry points are the files behind its `exports`. `packageEntries()` reads them back
from `package.json` (`./dist/gates/audit.js` is `src/gates/audit.ts`), so the list can't drift
from the manifest. The `!` keeps each one an entry under `--production`:

```js
// knip.config.js
import { knip, packageEntries } from '@larrydarko/lint-config/knip';
export default knip({ entry: packageEntries().map((file) => `${file}!`), project: ['src/**/*.ts!'] });
```

## Git hooks

```json
"scripts": { "prepare": "husky" }
```

```sh
# .husky/pre-commit
npx --no -- lint-staged

# .husky/commit-msg
npx --no -- commitlint --edit "$1"
```

`--no` makes a broken install fail. Without it, npx would download the latest version from the
registry and run that instead of the pinned one.

## ESLint

```js
// eslint.config.js
import { larry } from '@larrydarko/lint-config/eslint';
import { electronStandards } from '@larrydarko/lint-config/eslint/electron';

export default larry({
    preset: 'electron', // or 'api', 'base', 'fullstack', 'library', 'spa', 'tauri' or 'vs-extension'
    rootDir: import.meta.dirname,
    standards: electronStandards(),
    overrides: [/* this project's own blocks */],
});
```

`larry()` sets up the parts every project shares:

- the JavaScript, TypeScript and Vue presets
- which globals apply where
- the strict type-aware rules
- naming, return types and test relaxations
- Prettier compatibility, then one brace style (`larry/curly-inline`, which `--fix` applies): a body
  that is one plain statement goes beside its `if` or loop without braces when the line fits in
  Prettier's width, and every other body gets braces. The branches of one `if` match. It comes
  last, so `overrides` can't switch it off

`preset` chooses a family's folder layout, and `layout` (or `workspaces`, in the full-stack
family) moves any of its roles (see below).
`paths` overrides one area of the shared config on its own. The family
modules (`/eslint/api`, `/eslint/base`, `/eslint/electron`, `/eslint/fullstack`, `/eslint/library`, `/eslint/spa`, `/eslint/tauri` and `/eslint/vs-extension`) export the standards blocks.
They also export the selectors, banned-import lists and rule plugins those blocks are built from,
so the project's own per-folder blocks can reuse them in `overrides`.

Most standards are the same in every family. Security, TypeScript, env, Vue, HTML and a11y,
i18n, refactoring, testing and the function contracts are one implementation each, applied to
that family's folders. Only the rules about a family's architecture differ: process or
workspace boundaries, its logger, and the api, database and websocket rules. The four
standards functions with a frontend accept the same options: `security.vHtmlAllowed`,
`security.sanitizers`, `html.globalStylesheet`, `refactoring.markerFiles` and `i18n` (or
`i18n: false`).
`fullstackStandards()`, `spaStandards()`, `apiStandards()` and `libraryStandards()` also accept `logging.consoleAllowed`.

**HTML sinks fail in the code that runs in a page.** `larry/no-unsanitized-html` checks every value
handed to `innerHTML`, `outerHTML`, `srcdoc`, `insertAdjacentHTML`, `document.write`,
`createContextualFragment` or `setHTMLUnsafe`, the `__html` given to React's
`dangerouslySetInnerHTML`, and the value given to Angular's `DomSanitizer.bypassSecurityTrust*`,
which turns Angular's sanitizer off for it. A literal passes, and so does a call to `escapeHtml`
or `DOMPurify.sanitize`. A template literal, a `+`, a `?:` or a `||` passes when every piece of it
does, and a `const` passes when what it holds does: after `const icon = '<svg>…</svg>'`,
`el.innerHTML = icon` passes. Anything else fails, so a value from outside never reaches the HTML
parser unescaped: a parameter, a property, a `let`, an import. A function whose output is safe goes
in `security.sanitizers`, with the reason:
`{ name: 'renderInline', why: 'Escapes the text before it adds any markup.' }`. It then passes as
`renderInline(…)` and as `this.renderInline(…)`, and a `why` left empty stops the config from
loading. Anywhere else, the one line says why it is safe:
`// eslint-disable-next-line larry/no-unsanitized-html -- ICONS holds only our own SVG literals`.
The rule checks `import()` too, since the page runs the module it loads: its path is a literal, or a
`?:` between literals, and no sanitizer helps, since escaping HTML says nothing about a path. The
rule covers the Electron renderer, `src/` in the SPA and Tauri families, the full-stack frontend and
base's `browser` paths. Tests are left out, since they never ship, and so is Node code, where
`import()` of a computed path is how a tool loads a plugin.

An Angular template binds no `[innerHTML]` or `[outerHTML]` (`larry/no-html-binding`), as a Vue
template has no `v-html`. Angular sanitizes the value, but what is left is still markup the project
did not write. The templates `security.vHtmlAllowed` names may.

**A RegExp is built from a pattern the project wrote, or from escaped text.**
`larry/no-unescaped-regexp` checks the pattern handed to every `new RegExp(…)` and `RegExp(…)`,
wherever the crypto and `eval` bans apply. A literal passes, and so does another RegExp's `.source`.
A template literal, `String.raw`, a `+`, a `?:`, a `||` or a `??` passes when every piece of it does,
and a `const` passes when what it holds does. An interpolation that fills a quantifier's braces
passes as a count: ``new RegExp(`^[0-9a-f]{${length}}$`)``. A number there only says how many; the
rule reads the syntax, not the types, so it takes the number on trust. Text from anywhere else goes
through `RegExp.escape(…)` (ES2025: Node 24 and current browsers, with `es2025` in the tsconfig's
`lib`), the project's own `escapeRegex(…)`, trusted by its name, the escape written out
(`.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')`), or a function in the same file whose every `return`
is one of these. A list passes as `names.map(RegExp.escape).join('|')`. Anything else fails: a `(`
throws, a `.` or `*` widens the match, and `(a+)+$` backtracks until the process hangs. The rule
doesn't follow a value through a `for` loop or a callback's parameter, so escape it where it is used.
A pattern meant to come from outside, such as a search box that takes a regex, gets
`// eslint-disable-next-line larry/no-unescaped-regexp -- <reason>`. Tests are left out, since they
never ship. A `$regex` handed to Mongo, or a value handed to a Postgres regex operator, stays in
the `security-drift` gate, which follows the value one hop back.

**The SPA family is the full-stack frontend on its own.** It applies the shared standards to
`src/`, with each area's `no-restricted-syntax` and `no-restricted-imports`: the app's source,
`utils/` and its tests. It has nothing for a backend, since it has none. Its layout follows the full-stack frontend:
tests in a `__tests__/` folder beside the code they test (`src/composables/__tests__/useTheme.test.ts`),
locale files in `src/i18n/locales/`, Node scripts in `scripts/` with their own tsconfig, and
`public/` left unlinted because Vite copies it into the build untouched.

```js
// eslint.config.js
import { larry } from '@larrydarko/lint-config/eslint';
import { spaStandards } from '@larrydarko/lint-config/eslint/spa';

export default larry({
    preset: 'spa',
    rootDir: import.meta.dirname,
    standards: spaStandards({ i18n: { ignoreText: ['Acme'] } }),
});
```

**The API family is the full-stack api on its own.** It applies the full-stack api, database,
logging and websocket rules to `src/`, and nothing for a frontend or a shared package, since it
has neither. Its layout is the full-stack `api` workspace at the root of its own repository:
routes in `src/routes/`, the socket gateway in `src/gateway/`, `src/lib/config.ts`,
`src/lib/db.ts` and `src/middleware/error-handler.ts`, tests in a `__tests__/` folder beside the
code, and forward-only migrations in `db/migrations/`. Everything runs in Node, so there are no
browser globals and `vue` defaults to `false`.

`no-restricted-syntax` and `no-restricted-imports` are last-match-wins, so `apiStandards()` names
each area's whole list itself: a route gets the AppError and wire rules, the routes-only rules, the
logger, Mongo and TypeScript selectors together. The family needs no `overrides` to be complete. A
project that adds a selector to one area names that area's whole list again, from the selectors the
module exports. Messages point at this layout's files: the index manifest is `src/db/indexes.ts`
and the document types are in `src/db/collections.ts`.

Redis and a socket gateway are assumed. Each is a switch that defaults to on:

| Option  | Off means                                                                           |
| ------- | ----------------------------------------------------------------------------------- |
| `redis` | in-process caches and fixed-window limiters are allowed; `compression` stays banned |
| `ws`    | no `src/gateway/` rules                                                             |

The database is larry.config.ts's `database` (see [Database](#database)): `'mongo'` adds the ODM
ban, collection typing, client singleton and migration rules, `'postgres'` its own, and `'none'`
neither.

```js
// eslint.config.js
import { larry } from '@larrydarko/lint-config/eslint';
import { apiStandards } from '@larrydarko/lint-config/eslint/api';

export default larry({
    preset: 'api',
    rootDir: import.meta.dirname,
    standards: apiStandards({ ws: false }),
});
```

**The full-stack family is the other two, given its workspaces.** The frontend gets the SPA
family's areas, plus the client's side of the API contract: no typed or rendered `errors[]`,
`resource:action` socket events, and `socket.io-client` only in `<frontend>/src/api/socket.ts`.
The api gets the API family's areas, with the index manifest and the document types in the first
shared package (`packages/shared/src/db/indexes.ts` and `collections.ts`). Each service gets the
backend rules without the HTTP ones, and builds its one database client in its own
`src/lib/db.ts`, as the api does. Each shared package is framework-neutral: it loads no Vue, no
server framework and no driver. Like the API family, it needs no `overrides` to be complete.

**A layering ban is about what runs.** The bans on which layer may import which (a shared package
on a driver, `utils/` on `lib/`, `lib/` on `services/`) use `@typescript-eslint/no-restricted-imports`
with `allowTypeImports`, so `import type` passes: it is erased before anything runs. The module
bans (crypto, a store library) and the relative-path ban refuse a type import too.

The backend gates take their paths as options rather than assuming the workspace folders. Two of
them also check the frontend in a full-stack repository: `error-handling/fullstack` the interceptor
that translates codes, through vue-i18n, i18next or Transloco, and `ws-standards` the one socket
client and its listeners' teardown (`onScopeDispose` in Vue, the cleanup a `useEffect` returns in
React, `DestroyRef.onDestroy` or `ngOnDestroy` in Angular). An
api project skips both halves, since its clients live in their own repositories, and names no
`client` for `ws-standards`. `error-handling/fullstack`'s paths default to the full-stack folders
(`api/src/…`), so `larry init api` skips it until the project names `apiDir`, `appError`,
`handler`, `entry` and `codes`; a path that is not there is reported, never read.

**The Tauri family is an SPA in a webview, plus one boundary.** ESLint sees only the webview. It
never walks `src-tauri/`, where the Rust side is linted by Clippy. So `tauriStandards()` applies the
shared standards to `src/`, plus two bridge rules. Only `src/bridge/` may import `@tauri-apps/api` or
a `@tauri-apps/plugin-*`, or touch the `__TAURI__` globals (`larry/no-tauri-outside-bridge`). In the
bridge, where Rust's rejections arrive, `larry/no-caught-message-leak` keeps their English out of what
it returns. The app is one package, so tests mirror `src/` in `tests/`, as in the Electron family.
`webviewBannedImports` (Node built-ins, Electron), `loggerCallSelectors` and `errorHandlingSelectors`
(no log-and-rethrow) are exported for the project's own blocks. Three gates cover what ESLint cannot see: the config and the capabilities
(`tauri-security`), the command chain from Rust to the bridge (`tauri-commands`), and the Rust side's
error handling (`error-handling/tauri`).

```js
// eslint.config.js
import { larry } from '@larrydarko/lint-config/eslint';
import { aliasOnlyImportPatterns, tauriStandards, webviewBannedImports } from '@larrydarko/lint-config/eslint/tauri';

export default larry({
    preset: 'tauri',
    rootDir: import.meta.dirname,
    standards: tauriStandards({ i18n: false }),
    overrides: [
        {
            files: ['src/**/*.{ts,vue}'],
            rules: {
                'no-restricted-imports': [
                    'error',
                    { patterns: [...webviewBannedImports.patterns, ...aliasOnlyImportPatterns] },
                ],
            },
        },
    ],
});
```

**The VS Code extension family is code that runs in someone else's process.** The editor runs
every installed extension in one Node process, its extension host, and `vsExtensionStandards()`
holds `src/` to what that asks: no blocking `fs` or `child_process` call (`larry/no-sync-io`), no
Disposable dropped (`larry/no-floating-disposable`), no console and no `process.exit()`. The bundle
is CommonJS, where `import.meta` is empty, so the source reaches its own files through
`context.extensionUri`, never `import.meta.dirname` or `__dirname`. `src/lib/` holds the logic and
never loads `vscode`, which exists only inside the editor, so Vitest can run it from `tests/`; the
glue in `src/vscode/` is what the E2E suite in `e2e/` runs, inside a real editor through the VS Code
test CLI, and a spec may not import the source. A reporter or another module a tool loads by its
default export goes in `defaultExportAllowed`. The `extension-manifest` gate holds package.json to
the source.

```js
// eslint.config.js
import { larry } from '@larrydarko/lint-config/eslint';
import { vsExtensionStandards } from '@larrydarko/lint-config/eslint/vs-extension';

export default larry({
    preset: 'vs-extension',
    rootDir: import.meta.dirname,
    standards: vsExtensionStandards({ env: { processEnvAllowed: ['src/lib/tools.ts'] } }),
});
```

**The library family is code that runs in someone else's process.** Its layout is TypeScript in
`src/`, compiled to `dist/` (which is ignored), and suites in `test/`, run by `node --test`.
Everything runs in Node, so there are no browser globals and `vue` defaults to `false`. A suite
may be plain JavaScript importing the `.ts` sources, which Node strips itself; it gets the untyped
rules, and a TypeScript suite gets the typed ones as well.

`libraryStandards()` applies the shared security, TypeScript, env and refactoring standards to
`src/`, and adds two rules for a library. It does not print (`no-console`), because the terminal
and the logs belong to the caller. It does not exit (`process.exit()`), because that ends the
process it was imported into, and can cut off output still buffered on a pipe. A library reads
`process.env` only where it says so, since a setting it reads behind the caller's back is one the
caller can't see or pass.

| Option                    | What it is for                                                                      |
| ------------------------- | ----------------------------------------------------------------------------------- |
| `logging.consoleAllowed`  | files whose job is printing: a CLI the package ships, a report a script asked for   |
| `env.processEnvAllowed`   | source files that read `process.env` on purpose, such as a CLI honouring `NO_COLOR` |
| `defaultExportAllowed`    | shareable configs a tool loads by their default export                              |
| `refactoring.markerFiles` | the files that quote the deferral markers, as in the other families                 |

The vitest rules recognise only calls imported from `vitest`, so none of them reach a `node:test`
suite. The library family has its own: no `.only`, `.skip` or `.todo` on `test`, `it`, `describe`
or `suite`, neither as a property nor as an option (`{ skip: true }`), no commented-out cases,
and `node:assert/strict` rather than the legacy `node:assert`, whose `equal` compares with `==`.
For the same reason the `testing` gate, which reads a Vitest config, is not one of the family's
gates. `publish` is: it packs the tarball and installs it the way a registry would (see
[CI gates](#ci-gates)).

```js
// eslint.config.js
import { larry } from '@larrydarko/lint-config/eslint';
import { libraryStandards } from '@larrydarko/lint-config/eslint/library';

export default larry({
    preset: 'library',
    rootDir: import.meta.dirname,
    standards: libraryStandards({ logging: { consoleAllowed: ['src/cli.ts'] } }),
});
```

**The base family is for code no family describes.** Each family assumes a kind of project: its
layout, where it runs, its logger, its test runner. A project of a known kind laid out differently
moves its roles with `layout` (see below). A project of a kind none of the families is for, such as
a VS Code extension or a coding exercise, takes the base family, which assumes nothing, and says
where its code is:

```js
// eslint.config.js
import { larry } from '@larrydarko/lint-config/eslint';
import { baseStandards } from '@larrydarko/lint-config/eslint/base';

export default larry({
    preset: 'base',
    rootDir: import.meta.dirname,
    paths: {
        source: ['src/**/*.ts', 'scripts/**/*.ts'],
        tests: ['test/**/*.ts'],
        browser: [],
        node: ['src/**/*.ts', 'scripts/**/*.ts', 'test/**/*.ts'],
    },
    standards: baseStandards(),
});
```

`source`, `tests`, `browser` and `node` are required, with `[]` for an area that has no files. The
rest have defaults: `typedSource` is the source and the tests, and `ignores` covers `dist/`,
`node_modules/`, `coverage/` and Python virtualenvs. `larry()` holds each glob to the folder it
starts in, or the file it names, so a misspelt folder fails the config instead of linting nothing.
A glob that starts with a wildcard, such as `**/*.test.ts`, could match anywhere and is not
checked. `vue` defaults to `false`, and `layout` and `workspaces` are refused, since the family has
no roles to move.

`baseStandards()` applies only the shared standards that hold for any TypeScript: the crypto and
`eval` bans, the HTML-sink rules on its `browser` paths, explicit module boundaries, no default
exports, and the refactoring limits. It says nothing about logging, `process.env`, a test runner or
an architecture, because those are what differ between kinds of project. The project adds its own
in `overrides`, and `/eslint/base` re-exports the family-neutral selectors and the
function-contracts plugin for that. Its options are `defaultExportAllowed`, `security.vHtmlAllowed`,
`security.sanitizers` and `refactoring.markerFiles`. The family runs the gates every family runs
and no others (see [CI gates](#ci-gates)).

**No `any`, no unchecked casts, tests included.** `no-explicit-any`, the `no-unsafe-*` family and
`no-unsafe-type-assertion` are errors in every typed file. A cast that narrows (`as never`, `as unknown as T`,
`event.target as HTMLInputElement`) labels a value with a type nothing checked; in a test, that is how a fake
with the wrong shape compiles. Narrow with a check (`instanceof`, a type guard, a Zod parse) or type the fake
in full. The typed rules read a Vue file's `<script>` only, so `vue/no-restricted-syntax` refuses `as` in
its `<template>` too.

**One notification channel.** `larry/no-native-dialog` keeps the browser's dialogs out; `noToastLibraryPatterns`
keeps a notification library out, so every message goes through the one component the app owns. The SPA and
full-stack families wire it into the frontend's `no-restricted-imports`. In the Electron and Tauri families, like
the other banned-import lists, it is composed into the project's own block, because that rule is last-match-wins:

```js
'no-restricted-imports': ['error', { patterns: [...noStoreLibraryPatterns, ...noToastLibraryPatterns, ...aliasOnlyImportPatterns] }],
```

**Every disable comment names its rule and says why**: `// eslint-disable-next-line rule -- reason`.
`@eslint-community/eslint-comments` enforces it (`require-description`, `no-unlimited-disable`,
`disable-enable-pair`), everywhere, typed or not. A block disable needs its enable, unless it is a
whole-file exception at the very top.

**A rule of the package's own**, under the `larry/` prefix, needs no wiring:

- `larry/no-caught-message-leak` — a caught error's `message` or `stack` may reach a logger, an error's message
  argument or AppError's `logContext`, and nothing else: not a return value, a call, or a property write. On in
  the full-stack api and services, the Electron main and preload processes, and the Tauri bridge. AppError takes its message
  third; pass `{ messageArgs: { MyError: 1 } }` for another class that does not take it first.
- `larry/no-inline-svg` — an `<svg>` that draws a fixed picture belongs in `components/icons/`; one drawn from
  data (a binding, a `v-for`, an interpolation, a `<slot>`; in JSX a computed value, a `.map()`, `children`) stays
  inline. Choosing between fixed drawings (`v-if`, `{open && <path … />}`) does not make it data. On every
  component, `.vue` or `.tsx`, in every family. In Angular the folder is `shared/icons/`, and the rule reads
  every template, inline ones included; there, an `@for`, an `<ng-content>` or a bound attribute is data.
- `larry/icon-component` — a file in `components/icons/` is one root `<svg>`, `aria-hidden="true"`, with no
  static `id`: a Vue template holding it, or a React component returning it. An Angular icon in `shared/icons/`
  is a component whose host is the `<svg>`: `selector: 'svg[appIconName]'`, `aria-hidden` in its `host`, and a
  template of `svg:` elements only. `duplication` adds the cross-file half: no two icon files draw the same
  picture.
- `larry/no-native-dialog` — no `alert()`, `confirm()` or `prompt()`, bare or through `window`, `globalThis` or
  `self`. They freeze the window and ignore the app's theme, and Electron does not implement `prompt()`. The
  user is told through the app's notification function, and asked through its own dialog. A binding the module
  declares or imports under one of those names is not the browser's, and passes. On everything that runs in the
  Vue app, in every family.
- `larry/notify-usage` — `notify` and `useNotifications` are imported from `@/composables/ui/useNotifications`
  (under any `@/` prefix, so `@/renderer/…` too), and `notify` is called as `notify.error` or `notify.dismiss`,
  nothing else. A module of that name anywhere else is refused, so a notifications feature (an inbox) takes a name
  of its own. A `notify` the file declares, or imports from another module, is not the app's and passes. In
  Angular, `notify` is the `Notifications` service from `@/app/shared/ui/notifications`, as `inject` gives it;
  the center's own component may call the rest. On everything that runs in the app, in every family.
- `larry/notify-translated` — `notify.error`'s message is a call of vue-i18n's or i18next's `t`, or Transloco's
  `translate`, under whatever local name: destructured from `useI18n()` or `i18n.global`, read off as
  `i18n.global.t`, imported, or called on a field (`this.transloco.translate(…)`). A function the file
  writes itself is not one. On with the i18n rules, so `i18n: false` turns it off; not in unit tests.
- `larry/notification-center` — `App.vue` mounts `<NotificationCenter>`, and no other component does, once, outside
  every `v-if`, `v-else`, `v-show` and `v-for`, so a failure can appear on every screen. An `App.vue` without one
  fails: an app with nowhere to show a failure ends up only logging it. It reads the tag, not what the component
  does; `dead-code` fails a notification module that nothing renders. In Angular, `app.html` renders
  `<app-notification-center>`, once, outside every `@if`, `@for`, `@switch`, `@defer`, `<ng-template>` and
  structural directive.
- `larry/catch-reports` — a `catch`, a `.catch(fn)` or `.then(onDone, fn)` shows the failure or passes it on.
  Shown: a `notify` call, a write to a ref or a field (`error.value = …`), a React state setter (`setError(…)` from
  `useState`, or a reducer's `dispatch`), `set` or `update` on an Angular component's signal
  (`this.error.set(…)`), an `emit` from `defineEmits`. Passed on:
  a `throw` that leaves the function, a returned value, a call of one of the function's parameters (`reject`), a
  push into a list declared outside the catch. It follows a call into a function declared in the same file, or a
  method of the same class called through `this`, where
  only a `notify`, an `emit`, an escaping `throw` or a write of a translated message counts, and not the helper's
  own catch blocks. A log call alone is neither. Where dropping a failure is safe, say why on the line above the
  `catch`: `// eslint-disable-next-line larry/catch-reports -- the theme is already applied locally`. It does not
  know which state the screen renders, so `loading.value = false` or `setLoading(false)` alone passes. A result that comes back
  `{ success: false, error }`, as an Electron IPC handler or a Tauri bridge answers, is held to the same: the
  branch of `if (!r.success)` (or `=== false`, `!== true`), the `else` of `if (r.success)`, or the statements after
  an `if (r.success)` that always returns. A success test with neither drops the failure, and fails. It reads a
  result that is awaited or passed in as a parameter, not a schema's `safeParse`, and only through an identifier
  (`r.success`, not `state.r.success` or a destructured `success`); a ternary or `&&` on it is not read. On
  everything that runs in the browser app, Vue, React or Angular, in every family, outside unit tests.
- `larry/no-raw-text` — an Angular template writes no copy: text, and the attributes a person reads or hears
  (`alt`, `title`, `placeholder`, `aria-label`…), come from the locale files through Transloco. Numbers,
  punctuation and symbols pass, and so does what `i18n.ignoreText` lists, such as the app's name. Vue has
  `@intlify/vue-i18n/no-raw-text` for this, and React has i18next-cli's `lint`. On with the i18n rules.
- `larry/angular-imports` — none of the Angular APIs the standard replaced: `@Injectable` (a service is
  `@Service()`), `NgModule`, `provideZoneChangeDetection` and zone.js (the app is zoneless), `@angular/forms`
  (Signal Forms, from `@angular/forms/signals`), `HttpTestingController` (tests answer HTTP with MSW), and
  `@jsverse/transloco-messageformat` and `@messageformat/core` (messageformat compiles each message with
  `new Function`, which the CSP refuses, so the app renders nothing). On an Angular app's code.
- `larry/no-tauri-outside-bridge` — `@tauri-apps/*` is imported in `src/bridge/` and nowhere else, types
  included, and nothing else reads `window.__TAURI__` or `__TAURI_INTERNALS__`, or tests for them with `in`. A local
  module whose path merely contains `tauri` passes. On the Tauri webview outside its bridge.
- `larry/no-sync-io` — no `*Sync` call from `fs` or `child_process`, named, through the module or destructured
  from it. A module of another name passes. On an extension's source, which runs in the editor's shared host.
- `larry/no-floating-disposable` — a `register*`, `create*` or `onDid*`/`onWill*` call on the `vscode` import
  whose Disposable is dropped. A terminal, which belongs to the person, and a name that is not the import pass.
  On an extension's source.
- `larry/domain-entry` — another domain is imported through its `index.ts` (`@/services/media/index.js`, or the
  folder itself), and a file never imports its own domain's index, which imports it back. It follows a relative
  or `@/` path, a type import, an `export … from` and an `import()`. With `crossing: 'never'`, one folder never
  imports another at all, though a file directly in the root (a package's entry) may import them all. On a
  backend's code, outside its tests: a layered one's `services/` in the api and each job folder of a worker's
  `src/`; a hexagonal one's `domain/` and `application/` from anywhere in the core, and its adapter folders, with
  `crossing: 'never'`.
- `larry/import-within` — a relative or `@/` import resolves inside the folders the file's part may depend on, and
  the message says why for that part. It follows the same imports as `larry/domain-entry`, type imports
  included. On a hexagonal backend's code, outside its tests (the table under Architecture).
- `larry/reexport-only` — a domain's `index.ts` holds only `export … from` lines. On `services/<domain>/index.ts`,
  and a hexagonal core's `domain/<domain>/index.ts` and `application/<domain>/index.ts`.
- `larry/connections-in-lib` — no `new Redis`, BullMQ `Queue`, `Worker`, `QueueEvents` or `FlowProducer`, or
  `S3Client`, matched by the import it came from: named, default, a namespace (`bull.Queue`), or destructured from
  `await import(…)`. A class of the project's own with the same name passes. On a layered backend's code outside
  `lib/`, its entry file and its tests.

**Full-stack workspaces are roles.** The full-stack rules are written against four roles, not
folder names: `frontend` (the Vue app), `api` (the HTTP service), `services` (Node processes
outside the request cycle: a queue consumer, a feed ingestor) and `shared` (packages the others
import). The defaults are `frontend`, `api`, `['worker']` and `['packages/shared']`. A project
with another workspace names it once, and every rule for that role reaches it:

```js
export default larry({
    preset: 'fullstack',
    rootDir: import.meta.dirname,
    workspaces: { services: ['worker', 'ingestor'] },
    standards: fullstackStandards(),
});
```

A hexagonal backend (`architecture: 'hexagonal'` in `larry.config.ts`) has two roles more: `core`
(the domain and the use cases) and `adapters` (one folder per outside system), at
`packages/core` and `packages/adapters` by default. A layered backend that names either fails the
config.

`larry()` builds the preset's paths and the standards from the same `workspaces`, and holds them
to `package.json`. A workspace with a `src/` and no role fails the config, and so does a role
naming a folder with no `src/`. So adding a workspace without giving it a role is an error, not a
workspace that silently gets only the shared rules. `larry init` names `services` or `shared` when
the repository has no `worker/` or `packages/shared/`, so the first lint doesn't fail on a folder
that was never there. `fullstackLayout(workspaces, architecture)`
returns each role's globs for the project's own blocks in `overrides`.

**A family's folders are roles.** Every other family but base is written against roles too, in one package: the Electron main process, the
Tauri bridge, the API's config module. Each role has a default, and a role left out defaults from
the one it sits in, so moving `src` moves everything under it that is not named on its own. A
project laid out differently names its roles once, and the preset's paths and the family's
standards both follow:

```js
export default larry({
    preset: 'electron',
    rootDir: import.meta.dirname,
    // main, preload and renderer follow to app/main, app/preload and app/renderer.
    layout: { src: 'app', tests: 'spec' },
    standards: electronStandards(),
});
```

| Family         | Roles, with their defaults                                                                                                                                                                                                                                                                                                                             |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `electron`     | `src` (`src`), `main` (`<src>/main`), `preload` (`<src>/preload`), `renderer` (`<src>/renderer`), `tests` (`tests`), `locales` (`assets/locales`)                                                                                                                                                                                                      |
| `spa`          | `src` (`src`), `locales` (`<src>/i18n/locales`)                                                                                                                                                                                                                                                                                                        |
| `tauri`        | `src` (`src`), `bridge` (`<src>/bridge`), `tests` (`tests`), `locales` (`<src>/i18n/locales`)                                                                                                                                                                                                                                                          |
| `api`          | `src` (`src`), `routes` (`<src>/routes`), `gateway` (`<src>/gateway`), `lib` (`<src>/lib`), `config` (`<lib>/config.ts`), `dbModule` (`<lib>/db.ts`), `errorHandler` (`<src>/middleware/error-handler.ts`), `appError` (`<lib>/app-error.ts`), `indexManifest` (`<src>/db/indexes.ts`), `documentTypes` (`<src>/db/collections.ts`), `database` (`db`) |
| `vs-extension` | `src` (`src`), `entry` (`<src>/extension.ts`), `lib` (`<src>/lib`), `vscode` (`<src>/vscode`), `tests` (`tests`)                                                                                                                                                                                                                                       |
| `library`      | `src` (`src`), `tests` (`test`)                                                                                                                                                                                                                                                                                                                        |

`larry()` holds the roles to the repository, as it does the full-stack workspaces. A role the
standards read must exist, and so must any role the project names; otherwise the config fails and
says which `layout` key to set, instead of the family's rules quietly matching no file. The
standards read only what they use: `locales` only while i18n is on and `i18n.localeFiles` does not
name the files itself, the API's `dbModule` only with a database and its `gateway` only with `ws`.
Without the family's standards, only the roles the project names are checked. A role the family does
not have, such as `main` in an SPA, is an error too. `resolveLayout(preset, layout)` returns the
resolved roles, for the project's own blocks in `overrides`.

What stays where it is: `scripts/`, `e2e/`, the root tool configs and the ignored build folders are
conventions the roles do not cover, and `paths` adjusts them. The selectors and banned-import lists
the family modules export, which the project wires into its own blocks, name the default folders in
their messages.

**`rootDir` is required.** It becomes `tsconfigRootDir` and must be the project's directory. A
default taken from inside this package would point at the package, and every type-aware rule would
quietly find no tsconfig.

| Option             | Default      | What it is for                                                                                                                                 |
| ------------------ | ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `preset`           | —            | `'api'`, `'base'`, `'electron'`, `'fullstack'`, `'library'`, `'spa'`, `'tauri'` or `'vs-extension'`                                            |
| `rootDir`          | —            | the project root; **required**                                                                                                                 |
| `workspaces`       | the four     | full-stack only: which workspace plays which role                                                                                              |
| `layout`           | the family's | every family but full-stack and base: where each role lives                                                                                    |
| `paths`            | the preset's | override `source`, `tests`, `browser`, `node`, `ignores`, …; for `base`, **required**                                                          |
| `vue`              | `true`       | load the Vue plugin and parse `.vue` files; `false` for React and Angular, for base unless it names Vue, and for the families with no frontend |
| `importExtensions` | `false`      | enforce import specifiers; `{ nodeRun }` for folders Node runs directly                                                                        |
| `testProject`      | none         | a dedicated tsconfig for tests, such as `./tsconfig.test.json`                                                                                 |
| `testRules`        | `{}`         | extra relaxations for tests                                                                                                                    |
| `rules`            | `{}`         | extra rules on typed source                                                                                                                    |
| `standards`        | `[]`         | the family's standards blocks                                                                                                                  |
| `overrides`        | `[]`         | the project's own blocks, appended last before Prettier                                                                                        |

**The framework comes from `larry.config.ts`**, where `larry check` reads it too (see
[Frontend](#frontend)), so a project names it once. ESLint builds its config without running
that file, so `larry()` parses it and reads `frontend` as written: a string in the object
`defineConfig` is given. A value it cannot read that way, from a variable or a spread, fails the
config rather than linting a React app as Vue, and so does a project with no `larry.config.ts`,
with a message to run `larry init`.

**`frontend: 'react'`** keeps every rule that isn't Vue's own: the HTML sinks, native dialogs,
`notify` from `@/hooks/ui/useNotifications`, catch reports, `notify.error` translated at the call,
and the store and toast library bans, which name the React libraries too. It drops the Vue,
vue-i18n and Vue accessibility rules, and lets a property holding a component be PascalCase (a
route's `Component`, a mocked module's `App`). It adds React's own rules on the browser code, every
one an error: [`eslint-plugin-react-hooks`](https://www.npmjs.com/package/eslint-plugin-react-hooks)
for the rules of hooks, effect dependencies and the React Compiler's checks (no ref read during
render, no impure render), and [`@eslint-react`](https://eslint-react.xyz)'s strict type-checked set
for the rest (keys, unused props, `rel` on `target="_blank"`, ref names), with its copies of the
hooks rules off so each problem is reported once. Its `dom-no-dangerously-set-innerhtml` is off
because `larry/no-unsanitized-html` decides, and `no-unstable-context-value` because its fix is the
hand-written `useMemo` the compiler replaces. A React SPA has been linted with it, and so have
trial React frontends in the electron, fullstack and tauri families, but no real project of those
families uses React yet.

**`frontend: 'angular'`** keeps the same shared rules, with `notify` from the `Notifications`
service in `@/app/shared/ui/notifications` and icons in `shared/icons/`, and adds
[angular-eslint](https://github.com/angular-eslint/angular-eslint)'s rules on the code and on the
templates, every one an error. Its processor hands ESLint each component's inline `template` as
the `.html` file it would otherwise be, so an inline template is held to the same rules.
`index.html` is the page the app boots in, not a template, so ESLint skips it and `html-standards`
reads it. The template rules ask for the built-in control flow (`@if`, `@for`) over `*ngIf` and
`*ngFor`, `[class.x]` over `ngClass`, `alt` text, button types and the rest of its accessibility
set. The package's own Angular rules are `larry/no-raw-text`,
`larry/no-html-binding` and `larry/angular-imports`, above. An Angular SPA has been linted with it;
no real project uses Angular yet.

Order matters. In flat config the last matching block wins, and a block with no `files` matches
everything. That is why the catch-all block comes first and the test relaxations come after the
standards. The tests check this order against ESLint's own resolver.

## Stylelint, commitlint, lint-staged

**Stylelint.** The base rules apply everywhere. Each option below turns on or off one rule that
some projects follow and others do not.

`styling: 'tailwind'` lints the plain CSS of an app styled with Tailwind: it extends
stylelint-config-standard instead of the SCSS config, and knows Tailwind v4's at-rules (`@theme`,
`@utility`, `@apply`, `@reference`, …), its `--alpha()` and `--spacing()` functions and a
namespace reset such as `--color-*: initial`. A v3 `@tailwind` directive fails, and so does
`theme()`, which v4 deprecates for `var(--x)`. Whether a `var(--x)` resolves is left to the
`tailwind-standards` gate, which knows Tailwind's own theme. The options marked SCSS are a type
error beside it.

| Option                           | Default     | Turn it on when                                                |
| -------------------------------- | ----------- | -------------------------------------------------------------- |
| `styling`                        | `'scss'`    | set to `'tailwind'` for an app styled with Tailwind            |
| `spacingUnit`                    | `'em'`      | set to `'rem'` for a UI that must not scale with its font size |
| `tokenProperties`                | colour only | more scales (type, radius, …) are tokenised                    |
| `ignoreZero`                     | `false`     | `0` is a reset, not a design value waiting to be named         |
| `lowercaseCurrentColor`          | `false`     | `value-keyword-case` should rewrite `currentColor`             |
| `unknownCustomProperties` (SCSS) | `true`      | **off** where custom properties are generated by a SCSS loop   |
| `bem`                            | `false`     | class names are `block__element--modifier`                     |
| `noScssColorFunctions` (SCSS)    | `false`     | `$color-*` aliases resolve to `var(--color-*)` at runtime      |
| `noScssImport` (SCSS)            | `false`     | the project is fully on `@use`/`@forward`                      |
| `mobileFirst`                    | `false`     | breakpoints only ever layer up with `min-width`                |
| `duplicateFallbacks`             | `false`     | `100vh` then `100dvh` is a fallback, not a mistake             |
| `variablesOverride` (SCSS)       | `false`     | `_variables.scss` declares the aliases                         |
| `referenceFiles` (SCSS)          | `[]`        | globs for token/theme files read for context but not linted    |
| `vue`                            | `true`      | leave on to lint `<style>` blocks in SFCs                      |
| `rules` / `overrides`            | `{}` / `[]` | anything else, merged last                                     |

**commitlint.** It uses Conventional Commits with these types: `feat`, `fix`, `perf`, `refactor`,
`test`, `security`, `docs`, `style`, `chore`, `bump` and `revert`.

| Option              | Default  | What it does                                                         |
| ------------------- | -------- | -------------------------------------------------------------------- |
| `subjectSingleWhy`  | `true`   | warns, without blocking, when a subject describes two pieces of work |
| `types`             | the list | replaces the allowed types                                           |
| `headerMaxLength`   | `200`    | longest allowed header                                               |
| `bodyMaxLineLength` | `400`    | longest allowed body line                                            |
| `rules`             | `{}`     | extra commitlint rules, merged last                                  |

**lint-staged.** It runs Prettier, `eslint --fix`, then Prettier again on staged `.js`, `.mjs`,
`.cjs`, `.ts`, `.tsx`, `.vue` and `.html` files, and Prettier on `.css`, `.scss`, `.json` and `.md` files. An `.html` file no
ESLint config reads, such as `index.html`, is skipped without a warning. ESLint runs on Prettier's
layout because the brace rule measures the line Prettier laid out, so with ESLint first a commit
could pass the hook and fail CI. Pass `stylelint: true` to also run Stylelint on `.css`, `.scss`
and `.vue` files, and `tasks` to add more glob → command entries.

## CI gates

The gates check what a linter cannot see: a whole file, several files together, or files ESLint
never opens, such as manifests, workflows, Dockerfiles and locale files. Each gate is a function
that reads the repository and reports every failure with a reason and a fix. It sets a non-zero
exit code when anything fails, and a passing run lists what the gate does _not_ check.

A project lists its family and each gate's options in one file at the repository root,
`larry.config.ts`, which `larry init` writes, and runs them all with `larry check`:

```ts
// larry.config.ts
import { defineConfig } from '@larrydarko/lint-config/config';

export default defineConfig({
    family: 'library',
    gates: {
        'code-style': { scan: ['src', 'test'] },
        'duplication': { scan: ['src'], ceilings: { typescript: 2 } },
        'licenses': { distribution: 'closed' },
        'publish': { skip: 'Private until 1.0, so there is no tarball to check yet.' },
    },
});
```

```json
"scripts": { "check": "larry check", "ci:check": "npm run typecheck && npm run lint && npm run check" }
```

`larry check` runs every gate in the table below that the family runs, in order, and prints each
one's report under its name. A gate left out of `gates` runs with its defaults, so only one that
has a default for every option may be left out. One that the project does not run is skipped with
`{ skip: '<reason>' }`, and the reason prints on every run.
The run exits 1 if any gate fails, and the gates after a failing one still run. A mistake in the
config, such as a misspelt gate, a gate the family does not run, a gate that needs options left
out, a skip with no reason, or an option the gate does not take (one a release removed, or a
misspelt one, or one only another database's rules read, such as `db-drift`'s `manifest` under
`database: 'postgres'`), exits 2 before any gate runs. Only an option's name is checked, not what's nested inside its value.

At a terminal, a spinner shows the gate that is running, how far through the run it is and how
long it has taken. Each gate runs in a process of its own there, so the spinner keeps turning
while the gate works, and the gate's report prints under its name when it ends. In a pipe or CI
there is no spinner, and the text left on the screen is the same either way.

```bash
larry check                    # every gate the family runs
larry check secrets licenses   # only these
larry check --fix              # declaration-order also rewrites the import order it can fix
larry check dead-code --all    # knip's whole report, every category, instead of the gate
```

`defineConfig` types each gate's options from the gate itself, so the editor lists them, a gate
the family does not run is an error, and a gate with a required option cannot be left out. Which
gates those are depends on the family: a library's and a base project's are the three above, and an app's add the ones
that need its folders or its theme, such as `testing`, `i18n` and `contrast`. The editor names
each missing one. Node strips the types from `larry.config.ts` when it loads it,
so the file must use only syntax that can be erased: no `enum` and no `namespace`. A
`larry.config.js` works too, without the type checks, and `larry check` validates either one
again when it runs.

A gate can also run from a script of its own, which is how projects ran them before `larry`
existed. That still works, and `pipeline` accepts both: each `scripts/checks/check-*.ts` must be
wired into `ci:check` and the CI workflow, and so must `larry check` when there is a
`larry.config.ts`. `larry upgrade` moves such scripts into `larry.config.ts`.

```ts
// scripts/checks/check-error-handling.ts
import { checkElectronErrorHandling } from '@larrydarko/lint-config/gates/error-handling/electron';

checkElectronErrorHandling({
    cleanupRequired: [['fsService', 'holds a file watcher that must close on quit']],
});
```

Every option is typed and documented in the gate's declarations, so your editor lists them. Every
gate also exports an `inspect*` function that returns the failures instead of printing them, for
use in tests. Most gates run with no options. Options exist for things only the project knows:
its source roots, its services, and exceptions it has approved, each with a stated reason.

| Gate                       | Family                   | Checks                                                                             |
| -------------------------- | ------------------------ | ---------------------------------------------------------------------------------- |
| `audit`                    | all                      | `npm audit`, with a reviewed allowlist that expires                                |
| `changelog`                | all                      | CHANGELOG.md in the Keep a Changelog shape, each version in the project's scheme   |
| `code-style`               | all                      | file names and length, headers, SFC block order, stale baselines; Rust headers     |
| `contrast`                 | all with a UI            | every text token clears AA on every background, in every theme; no dimmed text     |
| `dead-code`                | all                      | unused code and dependencies, undeclared imports, import cycles (knip)             |
| `declaration-order`        | all                      | the order of imports, types, constants and functions; Rust items and `use`s        |
| `duplication`              | all                      | copy-paste ceilings and a clone-size cap (jscpd); no icon drawn twice              |
| `html-standards`           | all with a UI            | `index.html`: shell, CSP, entry module, remote resources, reduced motion           |
| `i18n`                     | all with a UI            | locale files agree; the setup's options; the key checker in `ci:check`             |
| `licenses`                 | all                      | every production dependency's licence suits an `open` or `closed` app              |
| `overrides`                | all                      | every npm override has a reason and a review date, and still changes something     |
| `package-json`             | all                      | manifest fields, version scheme, ranges, one Node major, the toolchain rule below  |
| `pipeline`                 | all                      | every gate runs in CI; timeouts, permissions, SHA-pinned actions, …                |
| `refactoring`              | all                      | no deferral markers; no todo.md or Claude Code config committed; its local layout  |
| `scss-standards`           | all with a UI            | the entry, how the tokens reach components, theme parity, self-hosted fonts        |
| `secrets`                  | all                      | no keys, tokens, env files or keystores in anything git would commit               |
| `tailwind-standards`       | all with a UI            | the entry, its wiring, one `@theme`, theme parity, `@apply` in base.css, fonts     |
| `testing`                  | all but base and library | suite layout, `.only`/`.skip`, coverage ratchet, E2E server-error wiring           |
| `tsconfigs`                | all                      | compiler flags stay at the standard; one ES year; Vite builds at the browser floor |
| `electron-security`        | electron                 | `webPreferences`, navigation, permissions, `v-html`, TLS overrides                 |
| `error-handling/electron`  | electron                 | IPC handlers contain failures, process backstops, cleanup on quit                  |
| `ipc-standards`            | electron                 | channels, docs and preload agree; the renderer uses every bridge member            |
| `tauri-security`           | tauri                    | CSP, security flags, the capability list, one capability per window, grants        |
| `tauri-commands`           | tauri                    | commands, `build.rs`, grants, `invoke`s, events and error codes agree              |
| `error-handling/tauri`     | tauri                    | failing commands log once, a panic hook, Rust and webview swallows have reasons    |
| `extension-manifest`       | vs-extension             | commands, views and settings agree with the source; activation, trust, package     |
| `publish`                  | library                  | the packed tarball installs: no TS source, every entry point loads and type-checks |
| `api-standards`            | api, fullstack           | route map, middleware order, rate limits, response schemas, the contract           |
| `architecture`             | api, fullstack           | the backend's folder layout, entry points, names; a hexagonal core's package.json  |
| `db-drift`                 | api, fullstack, spa      | schema against its docs and types, indexes, migrations, drain order, ops scripts   |
| `docker`                   | api, fullstack           | image rules that need no Docker daemon, including no secrets in layers             |
| `env-drift`                | api, fullstack           | schema and `.env.example` agree, no secret defaults, Node loads `.env` (dev only)  |
| `error-handling/fullstack` | api, fullstack           | the status policy, error codes and their translations                              |
| `metrics`                  | api, fullstack           | scrape config, probes, metric cardinality                                          |
| `security-drift`           | api, fullstack           | security controls whose failure is silent                                          |
| `ws-standards`             | api, fullstack           | one socket server, one client, and the handshake order                             |

`contrast` takes the same `themes` object as `scss-standards`, so both read the palettes from one
description. It measures `text` tokens against `backgrounds` tokens in every palette, and with
`scan` it also fails a rule that colours text and then lowers its `opacity`. An ornament that is
hidden from assistive tech opts out with `/* contrast-exempt: <reason> */` above its rule.

A Tailwind app names its theme `{ source: 'tailwind', dir: 'src/styles', reference: 'dark' }`:
`@theme` in `tokens.css` is the palette called `reference`, and each `[data-theme]` block in
`themes.css` is that palette with its own colours laid over it. The keys are the colour tokens
without `--color-`, as a class names them (`text: ['text', 'text-muted']`). With `scan`, the gate
reads the class lists in `.vue`, `.ts`, `.tsx` and `.html` files instead, and fails a text class
dimmed by a modifier (`text-text-muted/70`) or by an `opacity-*` class in the same list. A
`before:` or `after:` class is decorative and a `disabled:` one an inactive control, which WCAG
exempts; anything else opts out with a `contrast-exempt: <reason>` comment on the line above.

`secrets` reads every file git would commit: everything tracked, plus anything untracked that
`.gitignore` does not cover. A real `.env` that is ignored is fine, and one that is not fails. It fails
on files that only hold secrets (an `.env` other than `.example`, `.sample` or `.template`, a `.key`
or keystore, an SSH private key, `.netrc`), on tokens whose shape names their issuer (AWS, GitHub,
GitLab, Slack, Stripe, Supabase, Google, npm, Anthropic, OpenAI, SendGrid), on private key blocks, on a password
in a URL to a host other than `localhost`, on a literal token in `.npmrc`, and on a random-looking
string assigned to a name like `password`, `secret` or `apiKey`. A report shows the first characters
of what it found, never the whole value, because CI logs are often readable by more people than the
repository. Fix a finding by moving the value to the environment and rotating it: once pushed, it is
in every clone. A fake made for a test is waived by file (a path or a glob) and rule:

```ts
checkSecrets({
    allowlist: [{ file: 'test/fixtures/**', rule: 'github-token', reason: 'fake tokens for the parser tests' }],
});
```

`licenses` reads the licence of every package in `package-lock.json` (npm only), skipping
devDependencies unless `includeDev` is on. It takes one required option, `distribution`, because
which licences an app may ship depends on whether its own source is public:

- **Permissive** licences, such as MIT, ISC, BSD, Apache-2.0 and 0BSD, let you ship the code in
  anything as long as you keep their copyright notice. They pass in both modes.
- **Copyleft** licences attach conditions to the work that includes them. GPL requires the whole app
  to be released under the GPL, with its source. AGPL extends that to anyone using the app over a
  network. LGPL requires that users can swap in their own build of the library, which a bundler
  that inlines it rules out. MPL and EPL require their own files to ship with source.
    - `closed` (proprietary): copyleft fails. Replace the package, buy a commercial licence, or
      waive it with the reason this app is not bound.
    - `open` (source published): copyleft passes, and the pass names each package. **Being open source
      does not make a GPL dependency free to use.** An MIT app that ships GPL code is distributed
      under the GPL as a whole: anyone who receives it gets the GPL's rights, not just MIT's. If
      your app's own licence is meant to stay permissive, treat the names on that list as failures.
- Licences that are **not open source** (BUSL, SSPL, Elastic, PolyForm, Creative Commons
  non-commercial or no-derivatives, `UNLICENSED`) fail in both modes. So does a missing licence, a
  custom `SEE LICENSE IN` file, or an id the gate does not recognise.

Desktop apps (Electron, Tauri) and web frontends ship their dependencies to users, which counts as
distributing them. A server that is never handed to anyone else is not distributed, except under
AGPL. A library's dependencies go to every project that installs it, some of them closed source, so
a library that wants to be usable anywhere sets `closed`. An SPDX expression is read as written:
`(MIT OR GPL-3.0-only)` passes because you may choose MIT, and `MIT AND LGPL-3.0-only` is copyleft.

```ts
checkLicenses({
    distribution: 'closed',
    // Accepted for every package that carries it, after a review.
    allowLicenses: { 'MPL-2.0': 'shipped unmodified, with the source of each file linked from the notices page' },
    // One package, until a date: the gate fails once it passes, or once the licence changes.
    allowlist: [
        {
            package: 'some-cli',
            license: 'GPL-3.0-only',
            reason: 'downloaded and run as a separate program by the installer, never bundled',
            expires: '2027-06-01',
        },
    ],
});
```

The gate is not legal advice, and it does not check what its pass message lists as not
machine-checked: copied-in code, fonts and icons, whether two copyleft licences are compatible, and
the notices that permissive licences still require you to ship.

`overrides` holds package.json's `overrides` to a record in `larry.config.ts`. An override forces
a version on packages that never tested it, usually to take a security fix their range refuses, and
package.json takes no comments. So each key needs an entry: what it fixes, which package pulls in the
old version, what lets you delete it, and a date to look again. The gate fails on an override with
no entry, an entry with no override, and an entry past its date.

It also fails a stale override, one whose deletion would change nothing npm installs. The lockfile
keeps each package's own range, not the overridden one, so the gate reads it offline: an override
is live while some package asks for a range that admits a version the override does not. Once the
package that pulled in the old version drops it or asks for a fixed range itself, the gate says so.
Nested overrides, `name@range` keys, `"."` and `$name` references are read as npm reads them. A
value that is not a range, such as an alias or a git URL, is listed as not judged.

```ts
checkOverrides({
    allowlist: [
        {
            package: 'left-pad',
            reason: 'GHSA-xxxx: old-parent 3 asks for left-pad 1, fixed only in 2. Delete when old-parent asks for 2.',
            expires: '2027-03-01',
        },
    ],
});
```

The date is there for what the gate cannot see: whether a newer release of the package that pulls
in the old version has already moved past it.

`publish` packs the package with `npm pack`, which runs `prepack` and so the build. It unpacks the
tarball under a real `node_modules`, links the dependencies in from the project's own install, then
imports every entry point in Node and type-checks them all with `skipLibCheck` off. The test suite
runs the sources, and a `file:` install is a symlink, so neither of them sees a copy that only breaks
once published: a `.ts` file Node refuses to strip under `node_modules`, a file `exports` names that
`files` left out, a `bin` with no `#!` line, or a declaration that can't resolve. With `skipLibCheck`
on, as a project runs, that last one quietly becomes `any`.

**Styles.** A Vue component's styles are `<style scoped lang="scss">`. Under `styling: 'tailwind'` a
component has none, which `tailwind-standards` checks. The comment rules that cover an SCSS app's
`.scss` stylesheets cover a Tailwind app's `.css` ones.

**Headers.** Each of `code-style`'s `headers` rules matches files by their repo-relative path and says
what their opening comment must be: `jsdoc` (a `/** */` block), `comment` (any comment), `none` (no
header, for components), `rustdoc` (a `//!` block), or `owns`. The first rule that matches a file wins, so
list narrower rules first. A `.ts` or `.rs` module inside a `services/` directory is business logic,
and owes `owns` with no rule naming it; a rule asking one for less fails, as an entry in
`larry.config.ts`. Point `owns` at any other business logic too. The file's first `/** */` block then
needs an `Owns:` line and a `Does NOT own:` line, each spelled exactly that way at the start of a line
and followed by text on the same line:

```ts
/**
 * Watch history: which media each user has watched.
 *
 * Owns: recording views, paginated retrieval, deletion.
 * Does NOT own: view counting (services/engagement.ts).
 */
```

On a `.rs` file, `owns` reads the opening `//!` lines (or a `/*! */` block) the same way. Put the
labels after the summary and a blank `//!`, because the summary is held to one sentence:

```rust
//! Watch history: which media each user has watched.
//!
//! Owns: recording views, paginated retrieval, deletion.
//! Does NOT own: view counting (engagement.rs).
```

**Rust.** `code-style` and `declaration-order` read `.rs` files too, never under `target/`. Name the
crate's sources in `scan` or `sourceRoots` (`src-tauri/src`, and `src-tauri/build.rs`: a file is read
as itself). `declaration-order` checks a fixed item order (`mod`, `use`, constants, public
types each followed by its `impl`s, public functions, then the private ones, the tests last) and the
`use` groups: std, external crates, this
crate through `crate::`. `--fix` leaves Rust to rustfmt. `code-style` requires `//!` on `lib.rs`, and
elsewhere where a `headers` rule says `rustdoc` or `owns`, or the file is a service; it also checks that a doc comment's first
paragraph is one sentence, and that there are no section labels, `get_` getters or acronyms in
capitals.

`testing` holds every `.test.ts` and `.test.tsx` to its `layout`, because Vitest finds only the suites its
`include` names. A suite that another runner finds, such as the tests each exercise in a course
ships with, goes in `otherRunners`, mapped to the runner and the reason:
`otherRunners: { 'lessons/**': 'npm run lessons runs each one with node --test' }`. Those suites are
still held to the hygiene rules (`.only`, `.skip`, commented-out cases), and a glob that matches no
suite fails. `e2e` names the E2E suite's folder and config, and its runner: Playwright by default,
or `runner: 'vscode-test'` for an editor extension, whose specs run inside a real editor through
the VS Code test CLI and its `.vscode-test.mjs`.

`thresholds` holds the coverage floors as they stand: the config's may rise, never fall below them.
Each path the config excludes from coverage needs an entry in `excludes`, with the reason. After a
coverage run, a file with no covered statement fails. That check reads the summary the
`json-summary` reporter writes, and Vitest's default reporters leave it out, so the coverage
`reporter` list must name it: `reporter: ['text-summary', 'html', 'json-summary']`. With no coverage
report on disk the check is skipped, and the gate says so.

A file that makes an MSW server (`setupServer` from `msw/node`) must make a request no handler
answers fail its test, all in that file: it starts the server with `onUnhandledFrame: 'error'`
(`onUnhandledRequest` before MSW 3), pushes each `request:unhandled` event into a list, and throws
from an `afterEach` when the list holds anything. With MSW's default, `warn`, the request goes out
to the real network. With `'error'` alone it fails, but an app that catches the failure, with a
toast or an error state, carries on, and the test passes without its request ever being answered.

```ts
const unanswered: string[] = [];

server.events.on('request:unhandled', ({ request }) => {
    unanswered.push(`${request.method} ${request.url}`);
});

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => {
    server.resetHandlers();
    const found = unanswered.splice(0);
    if (found.length > 0) throw new Error(`No handler answered: ${found.join(', ')}`);
});
```

`refactoring` refuses Claude Code's config (`CLAUDE.md`, `CLAUDE.local.md`, `.claude/`) in
anything git would commit. With `claudeCode: true` it also holds the gitignored copies to one
layout where they exist. Those files never reach CI, so this part runs only on the machine that has
them, and a pass in CI says so. It is off by default because it suits a project whose maintainer
works this way:

- `CLAUDE.md` is under 200 lines and opens with `# <project name>` and a paragraph.
- Its `##` sections come in this order, each optional and at most once: `Commands`, `Git`,
  `Things the code doesn't tell you`, the repo's own topic sections, `Decided, don't reopen`,
  `Open, as of YYYY-MM-DD`. A heading that reads like a standard one but is spelled differently
  (`Current state (2026-11-13)`, `Product decisions (settled, don't reopen)`) fails.
- The `Open, as of` date is a real date, not in the future and at most 31 days old.
- No section is empty, no `<placeholder>` is left unfilled, and every `@path` import exists.
- Each `.claude/skills/<name>/SKILL.md` has a `---` header whose `name` is the folder's and that
  has a `description`.
- There is no `CLAUDE.local.md`: its lines go in `CLAUDE.md`, so each rule has one place.

`changelog` reads `CHANGELOG.md` at the repo root. It opens with `# Changelog` and an intro that
links [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project's version scheme
([semver.org](https://semver.org/spec/v2.0.0.html) or [calver.org](https://calver.org/), see
[Versioning](#versioning)), then `## [Unreleased]`, once, then one `## [version] - YYYY-MM-DD` per
release: the version without a `v` and in the project's scheme, a real day that isn't after today,
no version twice, newest first. Under calver a release's year and month are the ones in its date,
so a `2026.11.0` dated in October fails. A heading inside a fenced code block is quoted, not read.
`larry init` writes one with only `[Unreleased]`, under an intro for the project's scheme. A changelog under another name (`changelog.md`, `CHANGES.md`) is told to move.
What goes in each section is for its reader; the shape is what lets a bump move `[Unreleased]`
under the new version without anyone re-reading the file.

`package-json` holds the root's `version` to the scheme too: semver, or under calver
`YYYY.M.PATCH`, with `0.0.0` until the first release, when there is no month to name yet. Under
calver every workspace that has a `version` has the root's. A deployed project ships as one
release, so one number names all of it, and the bump commit sets it in every `package.json`.

`dead-code` takes the same list as `publicApi` in a library: `checkDeadCode({ publicApi: packageEntries() })`.
A published package's exports are used outside the repository, so with it the gate reports neither
an entry export that only the tests import nor a public type that only its own file names.

`/** @public */` is the only knip tag `dead-code` accepts for hiding an export. It fails an export,
or an enum, class or namespace member, tagged `@internal` (which knip leaves out of its production
run, so a test-only export goes unreported) or `@beta` (which knip leaves out of every run). Both
are comments any export can carry, so code written for the tests is named by its folder instead.

`dead-code` and `duplication` accept `--all`, which prints the tool's own full report instead of
pass or fail. List `vue` in `.jscpd.json` and jscpd reports template markup as `html` on its own.
Don't list `html` there, because jscpd rejects it.

`gates/lib/repo-root`, `gates/lib/strip-comments`, `gates/lib/source`, `gates/lib/files`,
`gates/lib/report`, `gates/lib/swallowed-errors` and `gates/lib/rust` are the helpers the gates are built from, and
they are exported for your own gates.

### Versioning

**Each family fixes how its releases are numbered**, from one question: can someone be running
an old copy?

| Family                              | Old copies?                             | Versioning                     |
| ----------------------------------- | --------------------------------------- | ------------------------------ |
| `electron`, `tauri`, `vs-extension` | Yes, until they update                  | semver: `MAJOR.MINOR.PATCH`    |
| `library`                           | Yes, pinned in someone's `package.json` | semver                         |
| `api`, `fullstack`, `spa`           | No, everyone gets the deployed one      | calver: `YYYY.M.PATCH`         |
| `base`                              | Only the project knows                  | the project names it, required |

The number tells its reader what they need to decide. Someone on 2.1.0 of an installed app has to
know, before they update, that 3.0.0 changes something they rely on, and the first number warns
them. Nobody can stay on an old version of a website, so a major number there would never mean
anything, and the version says how recent a release is instead: the year and month it shipped,
then how many releases came before it that month (`2026.11.0`, then `2026.11.1`). The month has no
leading zero and there are always three numbers, so npm still reads it as a valid semver version.
What a calendar-versioned release asks of whoever runs it goes in its changelog, under
`### Upgrading`.

The scheme is fixed rather than an option because outside base, the other one is only ever a
mistake:

- **An installed app can't take a calendar version.** Tauri requires semver, and Windows Installer,
  which builds the `.msi`, caps the first two numbers at 255, so `2026` is not a version it accepts.
- **A library on calendar versions breaks its consumers' ranges.** `^2026.11.0` accepts
  `2026.12.0`, because npm reads the first number as where a breaking change goes, and a calendar
  version never moves it for that reason.
- **A web app on semver works**, but projects of one kind would then number their releases two
  ways, and its major number would still never mean anything.

Base is for a kind of project none of the families describes, so only its author knows whether
old copies run. A base project names its scheme, and since there is no family default to fall back
on, leaving it out is an error, as leaving out its paths is in `eslint.config.js`:

```ts
export default defineConfig({
    family: 'base',
    // 'semver' if someone can stay on an old copy, 'calver' if everyone gets the latest.
    versioning: 'calver',
    // See Node major, below.
    nodeMajor: 26,
    gates: {
        'code-style': { scan: ['src'] },
        'duplication': { scan: ['src'], ceilings: { typescript: 2 } },
        'licenses': { distribution: 'open' },
    },
});
```

`versioning` on any other family is a type error in the editor, and `larry check` refuses it.
`larry check` gives the scheme to the two gates that read it, `changelog` and `package-json`
(see above), so a gate run from a script of its own takes it as an option:
`checkChangelog({ versioning: 'semver' })`.

### Node major

**Each family fixes the Node major its code is written for.** `package-json` holds `engines.node`
and `@types/node` to it, `pipeline` holds CI's `node-version` to `engines.node`, and `docker` holds
every `FROM node:` to it, so one number decides all four.

| Family                             | Node major | Why                                                   |
| ---------------------------------- | ---------- | ----------------------------------------------------- |
| `api`, `fullstack`, `spa`, `tauri` | 26         | the newest LTS                                        |
| `library`                          | 24         | the LTS before it, so consumers get a year to move up |
| `electron`                         | 24         | the Node that Electron 45 bundles                     |
| `vs-extension`                     | 24         | the Node that VS Code 1.134 bundles                   |
| `base`                             | 26 or 24   | the project names it, required                        |

`engines.node` is a floor, `">=26"`, so a newer Node still installs the project; `"^26"` fails, and
so does a floor on another major. `@types/node` is held to the same major, because newer types
offer APIs the runtime lacks, and code that uses one compiles and then fails when it runs. In a
monorepo only the root declares `engines` and `packageManager`: one `npm install` there installs
every workspace, so a workspace's own copy could only drift, and it fails.

Node promotes a new LTS each October, and a release of this package raises the majors with it.
Electron's and VS Code's move when they bundle a newer Node. Until a project moves, `package-json`
fails and says what to change: `engines.node` first, then
`npm install --save-dev @types/node@<major>`. `pipeline` and `docker` then name CI's
`node-version` and each `FROM node:` that still installs the old one.

A base project names its major beside `versioning`, as in the example above: 26, unless it is a
package, which names 24 so its consumers get a year to move. `larry init base` takes the major its
`engines.node` declares when it is one of the two, and 26 otherwise. `larry check` gives the major
to `package-json`, so the gate run from a script of its own takes it as an option:
`checkPackageJson({ versioning: 'semver', nodeMajor: 24 })`.

### Frontend

**An app names the framework its frontend is built with**, here and nowhere else: ESLint's
`larry()` reads it from this file too, so write it as a string. Every app names it, a Vue app
included, and `larry check` and `larry()` both fail a config that leaves it out:

```ts
export default defineConfig({
    family: 'spa',
    frontend: 'react',
    styling: 'scss',
    database: 'none',
    gates: {/* … */},
});
```

The families that ship a frontend take it: `electron`, `fullstack`, `spa` and `tauri`. So does a
`base` project with code in a browser, with no default: it names the framework, and React's rules
then cover what its `paths.browser` lists (`larry()` fails a React one that lists nothing there).
On any other family it is a type error in the editor, and `larry check` refuses it, as it refuses a
framework other than `'vue'`, `'react'` or `'angular'`. `larry init` writes the one it is given, and
points `duplication` at a React app's `.tsx`, or at an Angular app's `.html` templates as jscpd's
`markup`, rather than `.vue`.

**An Angular app keeps in angular.json what a Vite app keeps in its Vite config and `main.ts`**,
and the gates read it there, from the nearest angular.json above the folder they are given.
`html-standards` takes the entry module from the build target's `browser`, wants no `<script>` in
`index.html` (the builder adds it), and asks for `<app-root>` where `appMount` asks a Vue or React
app for `<div id="app">`. `scss-standards` wants the build target's `styles` to list the entry
stylesheet alone, `stylePreprocessorOptions.includePaths` to hold the styles folder, and each
component stylesheet to load `variables` and nothing else, since Angular compiles each on its own
and anything a module emits would ship once per component; `viteConfigs` is `[]`. `testing` takes
`config: 'angular.json'` and reads the `test` target of `@angular/build:unit-test`, which runs
Vitest: `coverageThresholds`, `coverageExclude`, `coverageReporters`, the DOM from `browsers` or
the `runnerConfig`, and the summary under `coverage/<project>/`.

**`i18n` reads the library the framework uses.** A Vue app's is vue-i18n: the gate holds the
locale file names, the plurals, placeholders and arrays, and `createI18n`'s options. A React app's
is react-i18next, whose own CLI, [i18next-cli](https://github.com/i18next/i18next-cli), checks the
keys and placeholders, so the gate holds the arrays and `i18next.init`'s options
(`interpolation: { escapeValue: false }`, `fallbackLng`, `supportedLngs`), and makes sure the CLI
runs. That takes an `i18next.config.ts` (or `.js`, `.mjs`, `.cjs`) beside the package.json of
the app it reads: the root of an SPA, `frontend/` in a full-stack app, the nearest folder above the
`configFile` with a package.json:

```ts
import { defineConfig } from 'i18next-cli';

export default defineConfig({
    locales: ['en', 'it'],
    extract: {
        input: ['src/**/*.{ts,tsx}'],
        ignore: ['src/**/__tests__/**'],
        output: 'src/i18n/locales/{{language}}.json',
        defaultNS: false,
        // As Prettier writes them, in the order the keys were written
        indentation: 4,
        sort: false,
        // Keys the code builds rather than writes, such as an error code the API sends
        preservePatterns: ['errors.*'],
    },
    lint: { checkTranslationPlaceholders: 'error' },
});
```

and both checks in `ci:check`, directly or through a script:

```json
"i18n:check": "i18next-cli extract --ci --dry-run && i18next-cli lint",
"ci:check": "npm run lint && npm run i18n:check && …"
```

In a full-stack app the script is the frontend's, and the root's `ci:check` runs it with
`npm -w frontend run i18n:check`; the gate follows `npm -w` into that workspace's scripts.

`extract --ci --dry-run` fails on a key missing from a locale file, or one no code uses, and writes
nothing. `lint` fails on text written into a component rather than through `t()`, and, with
`checkTranslationPlaceholders: 'error'`, on a translation whose `{{placeholders}}` differ from the
first locale's. On its default, `'warn'`, that one prints and passes.

An Angular app's is [Transloco](https://jsverse.gitbook.io/transloco), with a transpiler of the
app's own on [intl-messageformat](https://formatjs.github.io/docs/intl-messageformat) for plurals
(`larry/angular-imports` refuses `@jsverse/transloco-messageformat`: its `new Function` fails under the
CSP). The gate holds what it holds for Vue, with ICU
messages in place of `|` segments, read as that transpiler reads them: each `{{name}}` becomes the
ICU argument `{name}`, and intl-messageformat's own parser reads the rest. Each message parses, has
an `other`, uses only the plural forms its language has, and keeps no placeholder between ICU quotes
(`'{{name}}'` shows as written); each translation uses the same `{{name}}` placeholders and ICU arguments as
the first locale's. It holds `provideTransloco`'s options too: `availableLangs`, `fallbackLang`,
`missingHandler: { useFallbackTranslation: true }` (without it a single missing key shows the key,
not the fallback language's text) and `reRenderOnLangChange: true`. Its keys are checked by
[transloco-keys-manager](https://github.com/jsverse/transloco-keys-manager), whose config is a
`transloco.config.ts` (or `.js`, `.mjs`, `.cjs`, `.json`) beside the app's package.json:

```ts
import type { TranslocoGlobalConfig } from '@jsverse/transloco-utils';

const config: TranslocoGlobalConfig = {
    rootTranslationsPath: 'src/i18n/locales/',
    langs: ['en', 'it'],
    keysManager: { input: ['src/app'], unflat: true, sort: false },
};

export default config;
```

and its `find` in `ci:check`, with `--emit-error-on-extra-keys` so a key no code uses fails too:

```json
"i18n:check": "transloco-keys-manager find --emit-error-on-extra-keys",
"ci:check": "npm run lint && npm run i18n:check && …"
```

A key the code builds rather than writes, such as an error code the API sends, is listed for it in
a comment: `/** t(errors.NOT_FOUND, errors.VALIDATION_FAILED) */`.

### Styling

**An app names how its frontend is styled**, beside `frontend` and for the same families: SCSS
modules and tokens, or Tailwind's utility classes. ESLint's `larry()` reads it from this file too,
so write it as a string. Like `frontend`, every app names it:

```ts
export default defineConfig({
    family: 'spa',
    frontend: 'vue',
    styling: 'tailwind',
    database: 'none',
    gates: {/* … */},
});
```

It decides which styling gate runs: `scss-standards` under `'scss'`, `tailwind-standards` under
`'tailwind'`. `larry init` writes the one it is given; with Tailwind it also writes
`tailwindPrettierConfig` in `prettier.config.js` and `styling: 'tailwind'` in `.stylelintrc.mjs`.
A styling gate the project doesn't run is a type error under `gates`, and `larry check` refuses it
with the reason. A `base` project that names a `frontend` names its styling too, and the other
families have none to name.

Under `'tailwind'`, `larry()` reads every class list with
[eslint-plugin-better-tailwindcss](https://github.com/schoero/eslint-plugin-better-tailwindcss),
against the entry in the `tailwind-standards` gate's `styles`, so `styles` must be written there as
a string. While the gate is skipped, as `larry init` writes it, the class rules are off too: they
read the same entry, and the skip is what `larry check` lists as left to set up. The project's tokens are the classes that exist, and the palette `@theme` reset is not:
`bg-blue-500` is an unknown class. A class built from pieces, two that set the same property, a
repeat and a deprecated or non-canonical spelling fail too. So does what the Tailwind standard
refuses: a `dark:` variant, a ring on `focus:` (fixed to `focus-visible:`), a `max-*` or bracketed
breakpoint, and a bracketed colour, font size, radius, spacing, line height, letter spacing or
shadow. A bracket for one-off layout (`grid-cols-[14rem_1fr]`, `max-w-[60ch]`) passes. An Angular
app's templates are read as well as its code, and a component's inline `styles` fail, since under
Tailwind a component has none. Class order is Prettier's.

`tailwind-standards` reads the four files a Tailwind styles folder holds: `index.css`, the entry,
imports Tailwind first and then `tokens.css`, `themes.css` and `base.css`, and nothing else.
`tokens.css` holds the one `@theme`, which resets Tailwind's palette with `--color-*: initial` and
names each colour by its role (`--color-accent`, never `--color-indigo` or `--color-accent-500`).
`themes.css` holds a `:root` block and one `[data-theme]` block per other theme, each setting
`color-scheme`, and every theme overrides the same colours. `@apply` is for `base.css` alone, and a
component has no styles of its own: no Vue `<style>` block and no stylesheet beside it (ESLint
refuses an Angular component's inline `styles`). The entry reaches the build through
`main.ts` and `@tailwindcss/vite`, or in an Angular app through angular.json `styles` and
`@tailwindcss/postcss` in `.postcssrc.json`; `viteConfigs` is then `[]`. A `var(--…)` resolves to a
token or to Tailwind's own default theme, minus what the project reset. Prettier loads
`prettier-plugin-tailwindcss` last, with `tailwindStylesheet` naming the entry, which
`tailwindPrettierConfig` does (see [Config files](#config-files)):

```ts
'tailwind-standards': {
    styles: 'src/styles',
    src: 'src',
    mainScript: 'src/main.ts',
    viteConfigs: ['vite.config.ts'],
    html: ['index.html'],
},
```

### Database

**A project names what it stores its data in**, here and nowhere else: ESLint's `larry()` reads it
from this file too, so write it as a string. Every family that can store data names it, a Mongo
backend included, and one with no database says `'none'`. `larry check` and `larry()` both fail a
config that leaves it out:

```ts
export default defineConfig({
    family: 'api',
    database: 'none',
    architecture: 'layered',
    gates: {/* … */},
});
```

The families with an Express backend take `'mongo'`, `'postgres'` or `'none'`: `api` and
`fullstack`. An `spa` takes `'supabase'`, a browser app whose database is reached through
Supabase's API, or `'none'`. On any other family it is a type error in the editor, and
`larry check` refuses it, as it refuses a database the family doesn't take. `larry init` writes
the one it is given. The setting decides whether `db-drift` runs: under `'none'` the gate is a
type error under `gates`, and `larry check` refuses it with the reason. ESLint drops the Mongo
rules (the ODM ban, typed collections, one client in `src/lib/db.ts`, indexes in the manifest, forward-only
migrations) from the api, its services and `db/migrations/`, and no longer needs the api's
`dbModule` to exist.

Each database's rules are a stack of groups: on a backend, the ones every backend database
shares, then its own. ESLint,
`db-drift` and `security-drift` run the groups of the database named here. The shared group holds the checks
that name no database: every process drains on SIGTERM and SIGINT, in the order its `drain` lists
in `services` (one stage per server, consumer and connection it opens), no migrate-down script, the ops scripts' safety, a test and a recorded checksum per migration, and the
restore-drill log. The restore must clear Redis before it re-queues: with `flushdb()`, or, where
Redis also holds state the backup does not restore (a stream), with the call `ops.restore.clear`
names, such as `clear: /clearKeys\(redis, CACHE_PATTERNS\)/`, and then no `flushdb()` at all.
ESLint's shared group bans `uuid`. Called directly rather than by `larry check`,
`checkDbDrift()` takes the database as an option: `checkDbDrift({ database: 'mongo', … })`.
`checkDeadCode()` takes it too, `null` for a project with no database: `dead-code` reports no
export in a file the database's tools write, such as Postgres's `types.generated.ts`, though the
file itself unused still fails.

`security-drift`'s shared group holds what every backend has, whatever it stores: helmet, CORS,
trust proxy and the timeouts, the request sanitizer (`auth.sanitizer`) refusing the prototype keys
(`__proto__`, `constructor`, `prototype`) in `req.body` and `req.query`, Argon2 and the dummy hash, the password schema, the refresh cookie, the
login throttle, a timing-uniform login, the session ceiling carried through rotation, the reset
token's lifetime, and the edge (nginx, Traefik, the open mounts, the file routes). A backend with
`'none'` runs it alone. MongoDB's group adds the sanitizer's `$` and dotted keys, the token
writes as the driver makes them (a `findOneAndUpdate` claim, `deleteMany` of the family on reuse,
hashed `insertOne`s, `deleteOne` of a used reset token) and no `$regex` built from input. Called
directly, `checkSecurityDrift()` takes the database: `checkSecurityDrift({ database: 'mongo', … })`.
A hexagonal backend makes these writes in store adapters: name them with `auth.tokenStore` and
`passwordReset.store`, and each method a use case calls on one (`deps.refreshTokens.claim(…)`) is
read as though it were written at the call. The reuse branch is then `if (record === null)` or
`=== undefined`, whichever the port returns, and the request hands its store `tokenHash: sha256(…)`.

#### PostgreSQL

`database: 'postgres'` is a backend that writes SQL through Kysely over one `pg` pool, with
node-pg-migrate running the migrations. ESLint, in the api and its services:

- bans an ORM (`@prisma/client`, `typeorm`, `sequelize`, `@mikro-orm/core`), `drizzle-orm` and the
  `postgres` driver;
- allows `pg`, and `Kysely` and `PostgresDialect` from `kysely`, in the db module only
  (`src/lib/db.ts`), which creates the pool and closes it. Anywhere else they are type imports;
- refuses `selectAll()`, and a query on `db` inside a function whose first parameter is `trx`;
- refuses SQL, a name or a value the source doesn't spell out: `sql.raw()` and `CompiledQuery.raw()`
  of anything but fixed text (a literal, or a template with nothing in it), a column or table in
  `sql.ref()`, `sql.id()`, `sql.table()` or `db.dynamic` that isn't, and a value in `sql.lit()`.
  Values go in as parameters (`` sql`… ${value}` ``), and a column a request chooses is mapped to one
  the query builder knows, which refuses a plain string when it compiles;
- refuses a `down` export in `db/migrations/`, and leaves `db/types.generated.ts` unlinted (in a
  hexagonal backend, the file beside its database adapter: `packages/adapters/src/postgres/`).

`db-drift` parses every migration with Postgres's own parser (libpg-query) and replays them into
the schema they build, so nothing needs a running database:

```ts
'db-drift': {
    migrationsDir: 'db/migrations',
    testsDir: 'db/__tests__',
    checksums: 'db/migrations/.checksums.json',
    architecture: 'db/docs/architecture.md',
    examplesDir: 'db/docs/examples',
    typesFile: 'db/types.generated.ts',
    dbModules: ['src/lib/db.ts'],
    services: [
        {
            name: 'api',
            entry: 'src/index.ts',
            drain: [
                { what: 'closing the server', pattern: /server\.close\(/ },
                { what: 'closing the pool', pattern: /closeDb\(\)/ },
            ],
        },
    ],
    backups: { drills: 'docs/ops/restore-drills.md', latest: 'backups/latest.json', dir: 'backups' },
    ops: { backup: { file: 'scripts/backup.ts' } },
},
```

- **Migrations** are named `<17-digit UTC time>_<kebab-name>.sql`, which is what
  `node-pg-migrate create --migration-filename-format utc` writes. Each starts with
  `SET lock_timeout`, has no `-- Down Migration` section and no `IF [NOT] EXISTS`, names tables and
  columns in snake_case, and uses none of `timestamp`, `json`, `varchar`, `char`, `money`, `serial`,
  an identity column, an enum type, or a float for a money-named column. A `.ts` migration exists
  only to call `pgm.noTransaction()` (for `CREATE INDEX CONCURRENTLY`), with its SQL in
  `pgm.sql('…')` literals.
- **Keys**: every table has a primary key, and every foreign key writes out its `ON DELETE` and
  leads some index or key.
- **The schema agrees with what describes it**: a `#### <table>` section in the architecture doc
  listing exactly its columns, the table count, one history row per migration, one
  `examples/<table>.json` with exactly its columns, and kysely-codegen's `typesFile` with exactly
  its tables and their camelCased columns.
- **Each pool** in `dbModules` sets `statement_timeout` and `idle_in_transaction_session_timeout`,
  unless a migration sets them on the role or the database, and each service calls `closeDb()` (or `closeDb(db)`, where it holds the pool and hands it in).
- **The backup script** dumps in the custom format, counts rows in the dump's own snapshot, records
  the server's version, writes `manifest.json` and `latest.json`, and fails on zero rows.

`security-drift` reads the token writes as Kysely makes them. Rotation claims the old token in one
`updateTable(…).set({ used: true }).where('tokenHash', …).where('used', '=', false).returning(…)`,
so of two refreshes racing on one token only one gets a row back. The `if (record === undefined)`
branch deletes the token's family with `deleteFrom(…).where('familyId', …)`. Refresh and reset
tokens are inserted hashed, and completing a reset deletes its row. A value handed to a regex
operator (`~`, `~*`, `!~`, `!~*`, `similar to`) is a literal or goes through `escapeRegex(…)`, inline
or where it is bound. `RegExp.escape(…)` doesn't count: it writes `,` as `\x2c`, and a Postgres
pattern reads that together with any hex digits after it, so `a,b` escaped matches something else.
The sanitizer refuses the prototype keys every backend refuses, and isn't asked for `$` or dotted
keys: Kysely passes every value as a parameter, so a key in a body never becomes part of the query.

kysely-codegen formats the generated types its own way, so `larry init` lists
`db/types.generated.ts` in `.prettierignore` (a hexagonal backend's
`packages/adapters/src/postgres/types.generated.ts`); add the line to a project set up before. They declare
a type per table whether the code names it yet or not, which `dead-code` leaves alone. knip needs
only the client tools the backup and restore scripts run:

```js
export default knip({ ignoreBinaries: ['pg_dump', 'pg_restore'] });
```

#### Supabase

`database: 'supabase'` is an `spa` that reads and writes its data through Supabase's API, with
Edge Functions (Deno) for what the browser must not do itself. The browser holds the publishable
key, so row level security is the whole of the access control, and `db-drift` holds the migrations
to it. The CLI fixes every path, so the gate takes no options: it reads `supabase/config.jsonc`,
`supabase/migrations/`, `supabase/tests/`, `supabase/functions/` and the generated types in
`supabase/types/database.generated.ts`.

- **Migrations** are named `<14-digit UTC time>_<snake_name>.sql`, as `supabase migration new`
  writes them, and each starts with `SET lock_timeout`. A table in a schema the API serves
  (`api.schemas`, `public` and `graphql_public` by default) enables row level security in the
  migration that creates it, and no later migration disables it.
- **Policies** name their role (`to authenticated`), call `auth.uid()`, `auth.jwt()` and
  `auth.role()` inside a subquery (`(select auth.uid())`), so Postgres runs them once per query,
  and never read `user_metadata`, which every user can write about themselves.
- **Views** in a served schema are `with (security_invoker = true)`, and a materialized view stays
  out of one: neither has row level security of its own. A `security definer` function sets
  `search_path = ''` and its migration revokes `execute` from `public` and `anon`.
- **Each served table** has `supabase/tests/<table>.test.sql`, a pgTAP test that sets a role
  (`set local role authenticated;`): the tests run as `postgres`, which row level security never
  stops. The generated types declare the table.
- **The functions** share one `supabase/functions/deno.json` that pins every import to an exact
  `jsr:` or `npm:` version and repeats the base checking flags, beside a committed `deno.lock`.
  `config.jsonc` sets `verify_jwt` for each function, and each one's entry passes `withSupabase()`
  (`@supabase/server`) an object that names its `auth` mode and a CORS origin other than `*` (or
  `cors: 'disabled'`). A function that takes an API key sets `verify_jwt` to false: the gateway
  refuses anything that isn't a JWT.
- **`ci:check`** runs `supabase test db`, and with functions, `deno fmt --check`, `deno lint`,
  `deno check` and `deno test`.
- **Auth** hands out access tokens that live at most 15 minutes (`auth.jwt_expiry` ≤ 900) and
  rotates refresh tokens. supabase-js keeps the session in localStorage, where any script on the
  page can read it, so the token's lifetime is what bounds a theft. Passwords are held to the
  baseline: `minimum_password_length` at least 8 and `password_requirements` naming all four
  character classes, since Auth, not the app's form, is what refuses one.

The CLI writes the types, so ESLint leaves them unlinted and `dead-code` reports no export in them.
Deno formats the functions and resolves their imports from `deno.json`, so knip leaves
`supabase/functions/` alone, and doesn't report the `supabase` CLI, which no npm package provides.
ESLint still lints the functions, beside `deno lint`. Prettier would fight both tools, so
`larry init` lists them in `.prettierignore`; add the lines to a project set up before:

```
supabase/types/database.generated.ts
supabase/functions
```

### Architecture

**A backend names how it is built**, here and nowhere else: ESLint's `larry()` reads it from this
file too, so write it as a string. Every backend names it, a layered one included, and
`larry check` and `larry()` both fail a config that leaves it out:

```ts
export default defineConfig({
    family: 'fullstack',
    frontend: 'vue',
    styling: 'scss',
    database: 'mongo',
    architecture: 'hexagonal',
    gates: {/* … */},
});
```

- **`layered`**: routes, middleware and the gateway call services, services call `lib/`, and
  nothing imports upwards. Every backend in `api` and `fullstack` can be built this way.
- **`hexagonal`**: a core package that knows no technology, with the ports it needs, and adapters
  around it that plug a technology into each port. The core is a workspace of its own, so only
  `fullstack` takes it: an `api` project is one package.

On any other family the line is a type error in the editor, and `larry check` and `larry()` both
refuse it, as they refuse an architecture the family doesn't take. `larry init fullstack` writes
the one it is given.

**A layered backend's layers are gated by ESLint**, in the api and in each `services` workspace.
`import type` crosses every layer line, since it is erased before anything runs; a module ban
refuses it as it always did:

| Folder                               | May not import (values)                                                                                                                                    |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `routes/`, `middleware/`, `gateway/` | `lib/` beyond `config`, `logger`, `metrics`, `app-error`, `send`, `rate-limiters`, `token-bucket` and `push`; `mongodb`, `ioredis`, `bullmq`, `@aws-sdk/*` |
| `services/`                          | `routes/`, `middleware/`, `gateway/`; `express` and `socket.io`, types included                                                                            |
| `lib/`                               | `services/`, `routes/`, `middleware/`, `gateway/`                                                                                                          |
| `utils/`                             | `lib/`, `services/`, `routes/`, `middleware/`, `gateway/`                                                                                                  |

Beside the bans, `larry/domain-entry` holds every file to a domain's `index.ts`, `larry/reexport-only`
holds that index to re-exports, and `larry/connections-in-lib` keeps connections in `lib/` and the
entry file. A worker's `src/` folders, other than `lib/` and `utils/`, are its jobs, held to their
`index.ts` like a domain.

**The folder layout is the `architecture` gate's**, since ESLint only sees files that exist. Every
service module sits in a domain folder with an `index.ts`, and every job folder has one; a file
directly in a backend's `src/` is `index.ts` or a command a package.json script runs (the
workspace's or the root's); and no module is named `helpers`, `misc` or `common`, in the backend or
the shared package. It reads `api/src`, then `worker/src` and `packages/shared/src` where they
exist. An `api` project names its own folder, and a backend with more services names them all:

```ts
// an api project
'architecture': { apiDir: 'src', serviceDirs: [], sharedDirs: [] },
// a full-stack project with two services
'architecture': { serviceDirs: ['worker/src', 'ingestor/src'] },
```

A folder named there that does not exist fails the gate.

A hexagonal backend's layout is read too, from `packages/core/src` and `packages/adapters/src`
(`coreDir` and `adaptersDir` move them). The core's `src/` holds `domain/`, `application/`, `utils/`
and its `index.ts`; every domain of either half is a folder with an `index.ts`, beside which sit
only `domain/errors.ts` and `application/ports.ts`, and every module of `application/` opens with
`Owns:` and `Does NOT own:`, as a layered service does. The core's package.json names no framework,
store client or database driver in any dependency list, and its `exports` is its entry alone; an
import it doesn't list is the `dead-code` gate's. Each adapter folder is one outside system, with
only the package's entry beside them, and the database's opens its connection in `<database>/db.ts`.
A process's `src/` holds `adapters/` and `utils/`, and its loose files are `index.ts`, `config.ts`
or a command a script runs. The in-memory adapters in `packages/adapters/src/memory/` exist for the
tests, so `dead-code` never calls their exports "used only by tests" (its `adaptersDir` moves the
folder); one that no test uses either is still reported. The gate goes by the folder, not knip's
`@internal` tag, because any export can carry a tag.

**A hexagonal backend is laid out like this**, and ESLint's api rules follow it there:

| Path                                      | Holds                                                                             |
| ----------------------------------------- | --------------------------------------------------------------------------------- |
| `packages/core/src/domain/`               | types and pure rules; the errors in `domain/errors.ts`, `AppError(code, message)` |
| `packages/core/src/application/`          | the use cases, and the ports they need                                            |
| `packages/adapters/src/<system>/`         | one outside system each; the database's connection in `<database>/db.ts`          |
| `<process>/src/adapters/http/routes/`     | the routes, held to the api's route rules                                         |
| `<process>/src/adapters/http/middleware/` | the middleware, and `error-handler.ts` with each code's status                    |
| `<process>/src/adapters/socket/`          | the websocket gateway                                                             |
| `<process>/src/index.ts`, `src/config.ts` | the composition root, and the one module that reads `process.env`                 |

The database's driver loads only in its adapter's folder (`packages/adapters/src/postgres/`), and
`larry/no-caught-message-leak` reads AppError's message as its second argument, since the core's
error has no status.

`error-handling/fullstack` reads the same layout. The core's `AppError` takes `(code, message,
options)` and has no `status` field. The error handler maps each code to its status in one
`const …: Record<ErrorCode, number> = { … }` table, so a code without a status doesn't compile, and
the gate holds each status in it to the policy. Throws are read in the api, the core and the driven
adapters (`coreDirs` moves the last two), and a worker may throw AppError, since it runs the same
use cases. The handler is built by a factory that receives the logger port,
`app.use(createErrorHandler(deps.logger))` in `api/src/adapters/http/app.ts` (the default `entry`),
and the gate counts the four arguments of the function it returns.

**Its parts are gated by ESLint too**, and every arrow points at the core. `larry/import-within`
holds each part's relative and `@/` imports to its folders, so another workspace is reached through
its package name, never a path. Nothing lets `import type` into the core: a port that names a
driver's type is that driver's port.

| Part                        | Imports by path only from                                       | May not import                                                                                               |
| --------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `packages/core/src/`        | itself                                                          | the database's drivers, `express`, `socket.io`, `mongodb`, `ioredis`, `bullmq`, `@aws-sdk/*`, types included |
| `packages/core/src/domain/` | itself and the core's `utils/`                                  | the same, and it never waits: no `async`, `await`, `for await` or `Promise`                                  |
| `packages/adapters/src/`    | itself, never another adapter folder                            | the database's drivers as values, outside the database's folder                                              |
| `<process>/src/adapters/`   | itself and the process's `utils/`, never another adapter folder | `mongodb`, `ioredis`, `@aws-sdk/*` and the database's drivers, as values                                     |
| `<process>/src/`            | itself                                                          | the database's drivers, as values                                                                            |
| any of their `utils/`       | itself                                                          |                                                                                                              |

In the core, `larry/domain-entry` holds `domain/` and `application/` to each domain's `index.ts`,
and `larry/reexport-only` holds those to re-exports. A file directly in the adapters' `src/`, the
package's entry, may import every adapter folder. A driving adapter loads its own technology (`bullmq` in
`queue/`); a client it needs comes from the composition root, so only its type crosses.

## Response schemas

An API response should carry only the fields the frontend uses. The reliable way to get that is
an allowlist that runs on every response: a Zod schema per response, parsed just before the data
is sent. A Zod object drops every key it does not declare, so a whole database document passed by
mistake, or a field added to the collection next month, never reaches the wire. The frontend
infers its types from the same schemas, so the two sides cannot drift.

The project owns the helper, because it runs in production and this package is a dev dependency:

```ts
// api/src/lib/send.ts
export function send<TSchema extends z.ZodType>(res: Response, schema: TSchema, data: z.input<TSchema>): void {
    const parsed = schema.safeParse(data);
    // A server bug, not a bad request: never let it reach a ZodError → 422 handler.
    if (!parsed.success) throw new AppError(500, 'INTERNAL', 'Response did not match its schema');
    // A field the schema does not declare is a bug too. Off the wire either way; the question is
    // who finds out: outside production the answer fails, in production it is logged by name.
    const dropped = droppedKeys(data, parsed.data);
    if (dropped.length > 0) {
        if (config.isDev) throw new AppError(500, 'INTERNAL', 'Response carried undeclared fields');
        res.req.log.error({ dropped }, 'Response carried undeclared fields');
    }
    res.json(parsed.data);
}

// a route
send(res, videoMetaSchema, video);
send(res.status(202), uploadAcceptedSchema, result);
```

`api-standards` enforces it once the project states `responses`:

```ts
checkApiStandards({
    // ...the other paths
    responses: {
        helper: 'api/src/lib/send.ts',
        schemasDir: 'packages/shared/src/responses',
        devFlag: 'config.isDev',
        pending: {
            'api/src/routes/admin.ts': 'moderation shapes not migrated yet',
        },
    },
});
```

- **No raw responses in route files.** `res.json(…)`, `res.send(…)` and `res.end(…)` with a payload
  fail, each at its line. `{ error: CODE }` bodies and an empty `res.status(204).end()` are fine,
  since they carry no data.
- **The helper parses.** It must exist and call `.parse(` or `.safeParse(`.
- **No loose response schemas.** Every file under `schemasDir` is checked for `z.looseObject`,
  `.passthrough()`, `.loose()`, `.catchall()`, `z.any()`, `z.unknown()`, `z.json()`,
  `z.custom()` and a record of strings. Each of these lets through a field nobody declared.
- **A dropped field is loud** (`devFlag`). The helper must call `droppedKeys(`, throw when the
  stated expression holds (outside production), and log at error level otherwise. Without it a
  schema that is quietly wrong stays wrong: nothing leaks, but nobody learns the mapper hands over a
  field nobody listed.
- **`pending` only shrinks.** It lists the route files not migrated yet, each with a reason. A
  listed file with no raw response left fails, and so does an entry naming no route file. When the
  list is empty, delete the key.

A project adopting this lists every route file with a raw response in `pending` on day one, so the
gate passes. It then migrates one area at a time. With `exactOptionalPropertyTypes`, declare
optional fields with `.exactOptional()`: `.optional()` infers `?: T | undefined`.

The gate reads text, so it does not see a response parameter named something other than `res`,
or a schema helper imported under another name.

## The API contract

Response schemas stop the API sending a field it should not. They do not stop the frontend and
the API disagreeing about what a route takes or answers: the frontend's mocks, its request types
and its socket listeners are each a second, hand-written copy of the API, and any of them can
drift while every test stays green. The contract is one table in the shared package, one entry
per route, naming the schemas the router validates and answers with:

```ts
// packages/shared/src/contract.ts
export const API_ROUTES = {
    'GET /api/videos/:id': { response: videoMetaSchema },
    'PUT /api/videos/:id': { body: updateVideoBody, response: videoMetaSchema },
    'GET /api/videos': { query: ownVideosQuery, response: ownMediaPageSchema },
    'DELETE /api/videos/:id': { response: null }, // no body
    'GET /api/videos/:id/download': { response: 'raw' }, // a file
} as const satisfies Record<string, Endpoint>;
```

Everything else reads it: the frontend's one caller types the body, query and answer from the key
(`call('PUT /api/videos/:id', { params: { id }, body })`); the frontend's test server checks every
mocked exchange against it, and the API's route tests check every answer a router gives. Both
sides are strict: a key a schema does not declare is a problem, and the API's validator refuses it
with a 422 rather than dropping it.

`api-standards` enforces the parts a test cannot, once the project states `contract`:

```ts
checkApiStandards({
    // ...the other paths
    requestId: 'requestId',
    contract: {
        file: 'packages/shared/src/contract.ts',
        sharedPackage: '@acme/shared',
        caller: { instance: 'api', dir: 'frontend/src' },
        validator: 'api/src/middleware/validate.ts',
        testChecks: ['frontend/src/__tests__/server.ts', 'api/src/__tests__/test-app.ts'],
        handlers: { validate: 'validated', send: 'send', objects: ['api/src/lib/schemas.ts'] },
    },
});
```

- **The keys are the served routes, both ways.** Each router's `mounted at` header plus its
  declared paths must match the contract's keys exactly: a route missing from the table fails, and
  so does a key no router serves.
- **Request schemas come from the shared package.** A `params:`, `body:` or `query:` handed to the
  validator must be an identifier imported from `sharedPackage`; a schema written in the router is a
  second definition the frontend and the contract never see.
- **The frontend calls through its typed caller.** Outside `apiClient` and tests, a direct
  `api.get(…)` (or any method) on the axios instance fails at its line.
- **The validator refuses unknown keys** (`validator`). It must import `droppedKeys` from
  `sharedPackage` and call it: a Zod object alone strips the key and the request answers 2xx, which
  tells a client sending a renamed or stale field that its change was saved.
- **Each route uses exactly what its entry names** (`handlers`). Read from each route declaration:
  the `params`, `body` and `query` it hands `handlers.validate` (an object literal, a spread, or a
  named object declared in the router or in one of `objects`) must be the ones the entry names. A
  route that checks its path itself, to answer a bad one as a probe rather than a 422, passes when
  it calls the entry's `params` schema's `.safeParse(` or `.parse(`. Every schema it answers
  through `handlers.send` with (second argument, in the route or in the handler it names) must
  appear in the entry's `response`, a `null` response must never call `send`, and the multer
  fields (`.single`, `.array`, `.fields`) must be the entry's `files`, by name and by count. Without it a router can validate or answer with a schema the contract does not name, and
  only a test that happens to send the difference notices.
- **The test setups check against the contract** (`testChecks`). Each listed file, typically the
  frontend's mock server and the API's test app, must import and call `requestProblems`,
  `responseProblems` and `errorProblems` from `sharedPackage`. Unchecked, a mock is a second API
  that drifts from the real one while every test stays green; a mock refusing with a code the API
  does not have tests a path no user can reach.
- **The request id comes before the body parser** (`requestId`). A body that will not parse
  otherwise reaches the error handler with no logger, crashes it, and becomes a bare 500.

The checks only see the exchanges a suite makes, so a route no test calls is never checked and
its schemas can be wrong while every test stays green. `contract.coverage` closes that: each test
setup records the routes it held to the contract, and a full run with coverage fails on the routes
nobody did, with the list.

```ts
contract: {
    // ...as above
    coverage: {
        module: '@acme/shared/contract-coverage',
        suites: [
            { config: 'api/vitest.config.ts', setup: 'api/src/__tests__/contract-coverage.ts' },
            { config: 'frontend/vitest.config.ts', setup: 'frontend/src/__tests__/contract-coverage.ts' },
        ],
    },
},
```

- **Every test setup records.** Each `testChecks` file must import and call `recordCheckedRoute`
  from `module`, with `inject('<key>')` as its log, and sit inside a listed suite.
- **Every suite reads it back and fails.** Each `setup` must call `openCoverageLog` and
  `uncheckedRoutes`, `provide` the key its suite's recorders inject, and `throw` on what is left;
  its `config` must register it as a `globalSetup`.

A route the frontend never calls (a webhook, a file URL the browser loads, an admin route called
from a shell) goes in the frontend setup's exemption map with the reason, never quietly.

The mock server can only check what reaches it. `testing` takes
`apiClient: { module: '@/api/client', exports: ['call', 'api'] }`, the exports every request
goes through, and fails a suite that replaces any of them: a `vi.mock`/`vi.doMock` of the module
with no factory or with a factory returning that name, or a `vi.spyOn` on it. A stand-in answers
whatever the test hands it, so the code under test is never held to the API. Replacing the
module's other exports, around the real request path, is fine.

Both suites test against doubles. `contract.fuzz` holds the third check, a fuzz run against the
real API: [Schemathesis](https://schemathesis.readthedocs.io) reads an OpenAPI document built from
the contract, sends thousands of generated requests, and fails on a 5xx or an answer the contract
refuses. The run is only as good as the document it reads and the exceptions its config allows, so
the gate checks both:

```ts
contract: {
    // ...as above
    fuzz: {
        document: { file: 'packages/shared/src/openapi.ts', name: 'openApiDocument' },
        runner: 'e2e/fuzz/run.ts',
        config: 'e2e/fuzz/schemathesis.toml',
        requirements: 'e2e/fuzz/requirements.txt',
        outputs: ['e2e/fuzz/.venv', 'e2e/fuzz/report'],
        isolate: ['S3_ENDPOINT', 'S3_ACCESS_KEY', 'S3_SECRET_KEY', 'REDIS_HOST', 'REDIS_PORT', 'REDIS_URL'],
    },
},
```

- **The document is built from the contract.** `document.file` exports `document.name`, reads the
  contract table, and writes no route string of its own. Each operation's id is its contract key
  (`'GET /api/videos/:id'`), which is how the config names one.
- **Every run builds it afresh and hands the fuzzer its config.** The runner calls `document.name`
  and passes `--config-file` with `config`. Schemathesis otherwise looks for `schemathesis.toml`
  only where it starts and above, and started anywhere else it runs with no exceptions at all,
  fuzzing the routes the config kept out.
- **Every exception says why, and none forgives a crash.** Each `[[operations]]` group and each
  setting turned off carries a comment directly above it, or at the end of its line.
  `not_a_server_error` and `response_schema_conformance` stay on everywhere, and no
  `expected-statuses` lists a 5xx.
- **Every route the config names exists.** An operation id, a path or a path pattern that matches
  nothing in the contract is a route that was renamed under its exception. A pattern only Python's
  `re` can read is left to Schemathesis.
- **Everything the run installs is pinned with `==`.** Every line of `requirements` (the fuzzer,
  and a stand-in such as moto), each unpinned one reported at its line. A new release changes how
  requests are generated or answered, so an unpinned run changes colour for a reason in no diff,
  and a printed seed no longer replays it.
- **The API it starts gets the run's own services** (`isolate`). The runner must set each listed
  env key itself (`KEY: …` in an env object, or `process.env['KEY'] = …`). The API fills a key it
  is not given from its dev env file, so a run that leaves one out stores its uploads in the dev
  buckets and queues its jobs in the dev Redis, where they outlive it. The run's own services
  (moto, a `redis-server` that saves nothing) start and stop with it.
- **What a run writes is git-ignored.** Each of `outputs`, and the `.schemathesis/` crash cache at
  the root and beside `config`: its manifest records the absolute path of the document it read.

Socket pushes have the same problem and the same fix: `ws-standards` takes
`events: { file, table }`, the shared table of outbound events and their payload schemas, and fails
when an event is sent that the table does not list, the table lists one nothing sends, or the
gateway never reads the table. An event is sent when the gateway emits it by name, or a service
pushes it through `lib/push.ts` with `pushToUser(userId, 'event:name', payload)`.

## The job contract

A job crosses a process boundary and waits in Redis, so a type shared between the API and the
worker proves nothing at run time: a job queued by an older API can reach a newer worker. The
registry is one table in the shared package, each job's queue name beside the schema of the data it
carries, and both ends parse against it:

```ts
// packages/shared/src/jobs.ts
export const JOBS = {
    transcode: { queue: 'transcode', data: z.object({ videoId, rawObjectKey }) },
    accountCleanup: { queue: 'account-cleanup', data: z.object({ userId }) },
} as const satisfies Record<string, { queue: string; data: z.ZodObject }>;
```

The producer is strict and the worker tolerant: the API refuses a field the schema would drop,
and the worker ignores one it does not know, so an API that adds a field can deploy before the
worker that reads it. `api-standards` checks it once the project states `jobs`:

```ts
jobs: {
    file: 'packages/shared/src/jobs.ts',
    table: 'JOBS',
    producer: 'api/src/lib/queue.ts',
    processor: { file: 'worker/src/lib/jobs.ts', name: 'jobProcessor' },
    workers: ['worker/src/index.ts'],
},
```

- **The registry pairs every queue with a schema, and none is strict.** `.strict()` or
  `z.strictObject` would fail every job a newer API queued during a rolling deploy.
- **The producer parses and refuses.** It reads `table`, calls `.safeParse`/`.parse`, and calls
  `droppedKeys`. No other file in its workspace builds a `new Queue(`.
- **The processor parses and gives up once.** `processor.name` must parse the job's data and throw
  an `UnrecoverableError` when it does not fit: a retry would read the same bytes.
- **Every worker uses both.** In each `workers` file, a `new Worker(` or `new Queue(` names its
  queue from `table`, never a string, and a `Worker` runs its jobs through `processor.name(`.

## Response-leak tripwire

`@larrydarko/lint-config/response-leaks` checks every JSON response an E2E suite receives from the
API for fields that must never leave the server. The project lists those fields per collection,
and every response is checked two ways:

- **by key**: a property with one of those names, at any depth.
- **by value**: a string equal to what one of those fields holds in the test database at that
  moment, under any name. `{ ref: user.stripeCustomerId }` passes the key check and fails this one.

It is a test fixture, not a gate, because it needs the real API and database running: route tests
that mock the service layer only ever see the data the test made up. Plug it into the Playwright
fixtures every test imports:

```ts
// e2e/support/fixtures.ts
import { createLeakRecorder, type LeakRecorder } from '@larrydarko/lint-config/response-leaks';

const SENSITIVE_FIELDS = {
    Users: ['password', 'totpSecret', 'emailEncrypted', 'stripeCustomerId'],
    Media: ['rawObjectKey'],
};

export const test = base.extend<{ noResponseLeaks: void }, { leaks: LeakRecorder }>({
    leaks: [
        async ({}, use) => {
            const client = await new MongoClient(MONGO_URI).connect();
            await use(createLeakRecorder({ sensitive: SENSITIVE_FIELDS, db: client.db(MONGO_DB) }));
            await client.close();
        },
        { scope: 'worker' },
    ],
    noResponseLeaks: [
        async ({ leaks }, use) => {
            await use();
            expect(await leaks.drain(), 'API responses carried server-only fields').toEqual([]);
        },
        { auto: true },
    ],
    context: async ({ context, leaks }, use) => {
        leaks.watch(context);
        await use(context);
    },
});
```

A failure names the route, the JSON path and how it matched:
`GET /api/profile/alice → $.user.emailIndex (key of Users.emailIndex)`. A dotted field name
(`billing.customerId`) reaches into a subdocument. Values are read when `drain()` runs, so a user
the test registered is covered. Strings shorter than `minValueLength` (default 8) are not
value-matched, since they collide with ordinary text. Leave out `db` and only names are checked.

Leave out any field that is sent on purpose to one audience, such as recovery codes shown once,
or a ban reason shown to staff. Both checks are denylists, so [response schemas](#response-schemas)
are still the real defence. The tripwire catches what a schema cannot: a secret under a field
name the schema does list, on the routes the suite visits.
The module has no dependencies. It accepts any object shaped like a MongoDB `Db` and a Playwright
`BrowserContext`.

## Server-error tripwire

`@larrydarko/lint-config/server-errors` fails an E2E test that received a 5xx from the API, and
says why. A test that checks what it came to check walks straight past a 500 on the side: the page
still renders, a spinner just never stops. The recorder watches every API response; on a 5xx it
reads the API's JSON log (the API writes one when `LOG_FILE` is set) for the lines carrying the
response's `x-request-id`, so the failure arrives with its cause:

```
POST /api/auth/login → 500 (request 4892a4bd-…)
    error: Unhandled error {"requestId":"4892a4bd-…","err":"TypeError: x is undefined (at load (/app/src/a.ts:3:1))"}
```

```ts
// e2e/support/fixtures.ts
import { createServerErrorRecorder, type ServerErrorRecorder } from '@larrydarko/lint-config/server-errors';

serverErrors: [async ({}, use) => use(createServerErrorRecorder({ logFile: API_LOG })), { scope: 'worker' }],
noServerErrors: [
    async ({ serverErrors }, use) => {
        await use();
        expect(await serverErrors.drain(), 'API requests failed with a server error').toEqual([]);
    },
    { auto: true },
],
context: async ({ context, serverErrors }, use) => {
    serverErrors.watch(context);
    await use(context);
},
```

Point the API the suite boots at the log (`webServer.env: { LOG_FILE: API_LOG }`), empty it in the
global setup, and read it once more in the global teardown with `logErrors(API_LOG)`: every
error-level line of the run, including the ones no response showed, such as a socket push its
schema refused, a job that died in the background, or an error logged inside a request that still
answered 2xx. The logger may write a line after the response leaves, so `drain()` waits up to
`logWaitMs` (default 2000) for it. Without `logFile`, an entry still names the route, the status
and the request id.

`testing` checks the wiring once the project states `serverErrors` (next to `e2e`):

```ts
checkTesting({
    // ...the other options
    e2e: { dir: 'e2e', config: 'e2e/playwright.config.ts' },
    serverErrors: { fixtures: 'e2e/support/fixtures.ts', teardown: 'e2e/support/global-teardown.ts' },
});
```

- **The fixtures record and drain.** `fixtures` must call `createServerErrorRecorder(` with a
  `logFile`, `.watch(` a context and `.drain(` the recorder.
- **The teardown reads the log.** `teardown` must call `logErrors(`.
- **The config wires both.** The Playwright config must name the teardown as its
  `globalTeardown` and pass `LOG_FILE` to the API it boots.
- **Every spec takes `test` from the fixtures.** A spec importing `test` from `@playwright/test`
  runs none of the project's `auto` fixtures, so no tripwire watches it. It fails at its line;
  importing only `expect` from Playwright is fine.

## The toolchain

Every tool and plugin this package uses is one of its dependencies, pinned to an exact version:
ESLint, Prettier, Stylelint, commitlint, lint-staged, husky, knip, jscpd and their plugins. This
means:

- **Don't install any of them yourself.** In a project that depends on this package, the
  `package-json` gate fails if the project lists one of them. It also fails if a CLI is missing
  from the top of `node_modules` or is a different version from the one pinned here.
- **Pins are exact on purpose.** In a project, ranges are right, because the lockfile pins the
  tree. A published package's lockfile never reaches the projects that install it, so an exact
  pin is the only way to give every project the same version. The `package-json` gate fails an exact pin
  unless the field is listed in `exactFields` with the reason. This package lists `dependencies`,
  so there a `^` fails instead.
- **TypeScript stays in the project too, on `~`.** The project's code is compiled with it, so it
  may list it. A new TypeScript minor brings new type errors, and the typescript-eslint pinned here
  supports it only in a later release: the `package-json` gate takes `typescript` on `~` in every
  project, with no `tildeAllowed` entry, and fails a `^`.
- **A tool upgrade is a release of this package.** Newer tools find new problems. When you update,
  run the linters and gates and read what changed. New findings are usually real, not a
  regression.

The plugins are resolved from inside this package, so they can sit anywhere in `node_modules`.
The CLIs can't: scripts, git hooks and editors look for `eslint`, `prettier`, `stylelint` and the
rest in the project's own `node_modules`. A registry install puts them there. `larry doctor`
checks the same things as the `package-json` gate, together with the rest of the install.

## Working on this package

```bash
npm run build          # src/*.ts → dist/, with declarations
npm run typecheck
npm test
npm run check          # every library gate, from larry.config.ts, by the CLI's own source
npm run check:package  # packs the tarball, installs it, then imports and type-checks every export
npm run presets:record # re-records test/presets/ after a rule change you meant
npm run ci:check       # everything CI runs: the above, ESLint, Prettier and every library gate
```

This package is a library, and it checks itself the way the library family checks one:
`eslint.config.js` and `knip.config.js` import `larry()`, `libraryStandards()` and `knip()` from
`./src`, and `larry.config.ts` holds every gate's options, run by `npm run check` (the `larry` CLI
from `src/`), which is wired into `ci:check` and `.github/workflows/ci.yml`. ESLint passes on the
whole repo with no suppressions file, so any finding fails. `code-style`'s `baseline` is the one
ratchet: a file over the line softcap is listed at its size, and may shrink but never grow.

`test/presets/` holds, for every preset, the rules ESLint resolves on one file per area, with the
family's standards at their defaults. `npm test` compares them, so a change to a shared block that
moves a rule in one family fails and names the rule and the files. When the change is meant,
re-record the snapshots, read their diff, and commit them with it.

**Adding or removing a gate option.** Change the gate's options type and its list in
`OPTION_NAMES` in `src/cli/options.ts`, which `larry check` uses to refuse any option a gate
doesn't take. `npm run typecheck` fails until the list matches the type, and names the option that
differs.

**Renaming a gate option.** Rename it in the gate's options type and in `OPTION_NAMES`, and add
the rename to `RENAMED_OPTIONS` in `src/cli/renames.ts`, with the release that makes it. There is
no grace version: from that release `larry check` stops on the old name and points at `larry
upgrade`, which makes the rename in `larry.config.ts`. Never remove an entry, since a project may skip releases. A
change that a rename can't express needs a migration of its own in `src/cli/migrations/`, listed in
`src/cli/upgrade.ts`.

The source is TypeScript and the package ships compiled `dist/`. Node will not strip types from
files under `node_modules`, so a `.ts` export would fail once installed. `check:package` runs with
`skipLibCheck` off, because with it on a declaration that fails to resolve silently becomes
`any`. `prepublishOnly` runs the typecheck, the tests and this check.

**Testing a local checkout in a project.** A `file:` dependency is a symlink by default, and
a symlinked package's dependencies never reach the project's `node_modules`, so the CLIs are
missing. Add this to the project's `.npmrc`:

```ini
install-links=true
```

npm then installs a packed copy, laid out like a registry install. Plain `npm i` does not refresh
that copy after you change this package, so reinstall it:

```bash
npm uninstall @larrydarko/lint-config && npm i -D file:../lint-config
```

This is for trying a change, not for committing. A `file:` dependency ties the project's lockfile
to your folder layout, so CI and fresh clones cannot install it. Switch back to the published
version, and remove `install-links` from `.npmrc`, before you commit. `npx --no larry doctor` in the
project notes the local copy, and fails on a symlinked one or a leftover `install-links`:

```bash
npm i -D @larrydarko/lint-config
```

## License

MIT
