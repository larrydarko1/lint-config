# Changelog

All notable changes to `@larrydarko/lint-config` are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).
Before 1.0, a minor version may break, and each one that does says how to upgrade.

## [Unreleased]

### Added

- `db-drift`'s restore rule takes a scoped clear. A project whose Redis also holds state the backup
  does not restore (a stream and its consumer group) names its prefix-clearing call in
  `ops.restore.clear`, and the gate holds that call before any re-queue, and refuses a `flushdb()`
  beside it, instead of demanding the flush that would delete the stream. Such a project no longer
  has to leave `restore` out.

### Changed

- The lint-staged preset formats and lints staged `.js`, `.mjs` and `.cjs` files, as it does `.ts`.
  CI's `prettier --check .` and `eslint .` read them, so an unformatted config file used to pass the
  commit hook and fail CI.

## [0.5.0] - 2026-12-20

### Upgrading

Run each step, then `npm run ci:check` at the end.

1. In `larry.config.ts`, make every code-style `headers` rule that matches a `services/` directory
   `require: 'owns'`, or narrow it so it no longer matches one: `/^src\/main\/(lib|services)\//`
   becomes `/^src\/main\/services\//` with `owns` and `/^src\/main\/lib\//` with `jsdoc`.
2. Give each `.ts` and `.rs` module under `services/` an `Owns:` and a `Does NOT own:` line in its
   opening `/** */` block (or `//!` header): what it is responsible for, and the neighbouring concern
   a reader would look for there, with the module that has it. `npx larry check code-style` lists
   the ones missing.
3. In an app whose `App.vue` mounts no `<NotificationCenter>`, add the two files the notification
   standard describes: `composables/ui/useNotifications.ts`, exporting `notify` (`error` and
   `dismiss`) and `useNotifications()`, and `components/NotificationCenter.vue`, which renders the
   queue. Mount `<NotificationCenter />` at the root of `App.vue`'s template, outside every `v-if`.
4. Where `larry/catch-reports` names an `if` on a result's `success`, show the failure in that
   branch (`notify.error(…)`, or the ref the template reads) or pass it on (`return` it, `throw`).
   An `if (r.success)` with no `else` gets one. Where dropping it is safe, put
   `// eslint-disable-next-line larry/catch-reports -- <reason>` on the line above the `if`.
5. If package.json has `overrides`, run `npx larry check overrides`. Give each key it names an
   entry in the `overrides` gate's `allowlist` in `larry.config.ts`: `{ package, reason, expires }`,
   where the reason says what the override fixes, which package pulls in the old version and what
   lets you delete it. Delete each override it calls stale, then `npm install`.
6. Where a tsconfig's `types` lists `"*"`, replace it with the packages that project uses:
   `["node"]`, `["vite/client"]`, or `[]` for none. `npx larry check tsconfigs` names each one.
7. Delete `engines` and `packageManager` from each workspace's package.json: the root's cover
   every workspace. `npx larry check package-json` names each one.
8. In a base project's `larry.config.ts`, add `nodeMajor` beside `versioning`: `26`, or `24` for a
   package whose consumers need a year to move. Then run `npx larry check package-json`: set each
   `engines.node` it names to the `">="` floor it gives, and run the `npm install` it gives for each
   `@types/node`. Last, `npx larry check pipeline docker` names each CI `node-version` and
   `FROM node:` still on the old major: move them to the new one.
9. In an Electron project whose `larry.config.ts` gives `electron-security` a `sanitizers` list,
   move the list to `eslint.config.js` as `electronStandards({ security: { sanitizers } })`.
   `npx larry check` names it.
10. Run `npx eslint .` and fix each `larry/no-unsanitized-html` problem. Text goes in `textContent`,
    or through `escapeHtml(…)` when it sits inside markup. A function of the project's own whose
    output is safe goes in `security.sanitizers` with its `why`. Markup the project writes itself
    can stay in a literal or a `const` holding one; where the rule cannot see that it is (a lookup
    in an object of SVG strings), the line gets
    `// eslint-disable-next-line larry/no-unsanitized-html -- <reason>`.
11. In `larry.config.ts`, delete `typescript` from the `package-json` gate's `tildeAllowed`, with
    any comment explaining it, and `tildeAllowed` itself if nothing is left. The gate gives the
    reason now. `npx larry check package-json` names it.
12. In each file `npx larry check testing` names for its MSW server, start the server with
    `server.listen({ onUnhandledFrame: 'error' })` (`onUnhandledRequest` before MSW 3). Push each
    `request:unhandled` event's method and URL into a list, from
    `server.events.on('request:unhandled', …)`, and in an `afterEach` empty the list and throw when
    it held anything. The README's `testing` section shows the three together.
13. In the coverage config `npx larry check testing` names, add `'json-summary'` to the coverage
    `reporter` list, or add the list: `reporter: ['text-summary', 'html', 'json-summary']`.
14. Run `npx eslint .` and fix each `larry/no-unescaped-regexp` problem. Text that goes into a
    RegExp goes through `RegExp.escape(…)`, which needs `es2025` in the tsconfig's `lib`, or the
    project's own `escapeRegex(…)`. Where the text is meant to be a pattern (a search box that takes
    a regex), the line gets `// eslint-disable-next-line larry/no-unescaped-regexp -- <reason>`.
15. Run `npx eslint .`. Where it refuses a UI framework's import in an Electron app's main process
    or shared schemas (`vue-router`, `pinia`, `vue-i18n` were allowed in main), or in a full-stack
    app's backend or shared code, move the code that needs it into the frontend.
16. Run `npx larry upgrade`. In `larry.config.ts`, it renames the `html-standards` gate's
    `baseScss` to `baseStylesheet`, and deletes the options whose job the family or ESLint does now:
    `security-drift`'s `frontendDirs`, `frontend` in `error-handling/fullstack` and
    `ws-standards`, and `ws-standards`' `emitHelpers`.
17. In `larry.config.ts`, give each process in the `db-drift` gate's `services` a `drain`: its
    shutdown stages in the order its entry file runs them, one `{ what, pattern }` for each server,
    consumer and connection it opens. A `drainOrder` you already have moves into the service whose
    `entry` is its `file`, as that service's `drain`. `npx larry check db-drift` names a stage the
    shutdown is missing: close that connection there, or it stays open at exit.
18. In an API whose `eslint.config.js` passes `apiStandards({ mongo: false })`, delete `mongo` there
    and add `database: 'none'` to `larry.config.ts`, then delete the `db-drift` entry from its
    `gates`. `npx eslint .` names the first, `npx larry check` the second.
19. A script that calls `checkDeadCode` itself passes the database: `checkDeadCode({ database: null })`
    in a project without one, `'mongo'` in a MongoDB API.
20. A script that calls `checkSecurityDrift` itself passes the database the same way:
    `checkSecurityDrift({ database: 'mongo', … })`, or `null` for a backend without one.
21. In an api or a layered full-stack project, run `npx eslint .` and fix what the layered rules name:
    - a route, a middleware or the gateway that imports `lib/` beyond its request plumbing, or a
      driver's value (`ObjectId`, `new Redis`): move the call into a service, and pass ids on as
      strings for the service to parse;
    - a service that imports a route, a middleware or the gateway: push to a socket through
      `lib/push.ts`, which the gateway registers its send function with at startup
      (`setPusher(send)`). The service calls `pushToUser(userId, 'event:name', payload)` without
      `await`, with the event's name written out: `npx larry check ws-standards` reads the events
      the socket sends from those calls as well as from the gateway's own `.emit('event:name'`;
    - a service that imports `express` or `socket.io`: read what it needs off the request in the
      route, and pass that in;
    - `larry/domain-entry`: export the name from the domain's `index.ts` and import it from there,
      or, inside the domain, import the file itself;
    - `larry/reexport-only`: move the code into one of the domain's files and re-export it;
    - `larry/connections-in-lib`: open the connection in a `lib/` module and hand it out from there.
22. Run `npx larry check architecture` in an api or a layered full-stack project. An api project
    first names its folder under `gates` in `larry.config.ts`:
    `'architecture': { apiDir: 'src', serviceDirs: [], sharedDirs: [] }`, and a project with
    services beyond `worker/` names them all: `'architecture': { serviceDirs: ['worker/src', 'ingestor/src'] }`.
    Then fix what it names:
    - a service module directly in `services/`, or a domain or job folder with no `index.ts`: move
      the file into its domain's folder and export what others use from the `index.ts`;
    - a loose file in `src/` that no script runs: move it into its job's or layer's folder, or add
      the script that runs it;
    - a module named `helpers`, `misc` or `common`: split it by what each function does, and name
      each file after that.
23. Where `npx larry check metrics` says `/healthz` awaits a dependency with no timeout and the
    call passes `{ timeoutMS: 5000 }`, pass `{ signal: AbortSignal.timeout(5000) }` instead.
24. Where `npx larry check metrics` says a readiness probe gives up before `/healthz`'s timeout,
    set its `timeoutSeconds` one second longer than that timeout: `6` for `AbortSignal.timeout(5000)`.
25. Where `npx larry check metrics` says a liveness probe gives up after less than 5 s, set its
    `timeoutSeconds` to `5`.
26. Where `npx larry check env-drift` says a service loads its env file itself, delete the
    `import 'dotenv/config'` (or `dotenv.config()`, `process.loadEnvFile()`) from its entry and
    config module, and run the entry with Node's flag in its dev script:
    `"dev": "node --env-file=.env --watch src/index.ts"` (`tsx watch --env-file=.env src/index.ts`
    under tsx: `watch` comes first, or tsx looks for a file named watch). Leave `start` without
    the flag. Then `npm uninstall dotenv` in that workspace if nothing else imports it.
27. Where `npx larry check dead-code` lists an export hidden by a knip tag, delete the `@internal`
    or `@beta` from its comment and run the gate again. Fix what it reports then, as its message
    says; tag the export `/** @public */` only if code outside the repository uses it.
28. Run `npx larry upgrade`, then read each line it says to check. It names every choice the
    family has in `larry.config.ts`, beside `family`: an `electron`, `fullstack`, `spa` or `tauri`
    app gets `frontend` (`'vue'`, `'react'` or `'angular'`) and `styling` (`'scss'` or
    `'tailwind'`); an `api` or `fullstack` project gets `database` (`'mongo'`, `'postgres'` or
    `'none'`) and `architecture` (`'layered'`, or `'hexagonal'` in `fullstack`); an `spa` gets
    `database` (`'supabase'` or `'none'`). It writes what the project shows, such as a dependency
    on `react`, or else what a line left out used to mean: `'vue'`, `'scss'`, `'mongo'` in a
    backend and `'none'` in an spa, and `'layered'`. A `base` project that names a `frontend` adds
    `styling` by hand. Change any line the project is not; `npx larry check` names any still
    missing.
29. A script or CI job that runs `larry init` for a family with choices passes each one as a flag:
    `--frontend` and `--styling` for an app, `--database` for an `api`, `fullstack` or `spa`, and
    `--architecture` for `fullstack`, as in
    `larry init spa --distribution closed --frontend vue --styling scss --database none`. Run
    without them, it lists the ones missing.

### Added

- `architecture` in `larry.config.ts`, for a backend: `'layered'`, the default, or `'hexagonal'`,
  which only a `fullstack` project takes because its core is a workspace of its own. ESLint's
  `larry()` reads it from there, written as a string, and `larry check` gives it to the gates that
  read it, so a project names it once.
- **Breaking:** a layered backend's layers, gated by ESLint in the api and every `services`
  workspace. Transport takes only lib's request plumbing and no driver's value; nothing imports a
  layer above it; a service sees no Express or Socket.IO, types included; backend `utils/`
  imports no `lib/` or service. `import type` crosses the layer lines. Three rules come with it:
  `larry/domain-entry` (another domain only through its `index.ts`), `larry/reexport-only` (that
  index only re-exports) and `larry/connections-in-lib` (Redis, BullMQ and S3 clients open in `lib/`
  or the entry file).
- A hexagonal full-stack backend's two workspaces, `core` and `adapters` (`packages/core` and
  `packages/adapters` unless `larry({ workspaces })` moves them), held to `package.json` like the
  rest. The api's rules follow it into `src/adapters/http/routes/`, `http/middleware/` and
  `adapters/socket/`, each process reads the environment in `src/config.ts`, the database's driver
  loads in its adapter's folder, and AppError takes its message second.
- `error-handling/fullstack` reads a hexagonal backend. The core's `AppError` takes its code first
  and carries no status; the error handler maps each code to its status in one
  `Record<ErrorCode, number>` table, which the gate holds to the status policy; throws are read in
  the core and the driven adapters too, and a worker may throw AppError, since it runs the same use
  cases.
- A hexagonal backend's parts may import only what its arrows allow, all pointing at the core.
  The core names nothing outside itself, not even a driver's type; the domain never imports the
  application and never waits (`async`, `await`, `Promise`); adapters never import each other; a
  driving adapter never loads a database, cache or storage client; and no workspace reaches another
  by a path. The new `larry/import-within` holds each part to its folders, and `larry/domain-entry`
  now takes `roots`, so the core's `domain/` and `application/` are each reached through a domain's
  `index.ts`.
- **Breaking:** the `architecture` gate, in `api` and `fullstack`, for a layered backend's folder
  layout: service modules in domain folders, each with an `index.ts`; worker jobs as folders with
  one; a file directly in `src/` is the entry or a command a script runs; no module named
  `helpers`, `misc` or `common`. On a hexagonal backend it reads the core's two halves, each
  domain a folder with an `index.ts`, `Owns:` and `Does NOT own:` atop every module of
  `application/`, the core's package.json (no technology in any dependency list, `exports` its
  entry alone), one outside system per adapter folder with the database's connection in `db.ts`,
  and a process holding only its driving adapters and `utils/`.
- **Breaking:** the `overrides` gate, in every family. Each key of package.json's `overrides` needs an entry in
  `larry.config.ts` saying why it is there and when to look again. The gate fails an override
  whose deletion would change nothing npm installs, because the package that needed it moved on.
  Before, a stale override stayed until someone happened to check, still forcing its version.
- `security.sanitizers` in every standards function with a frontend: the functions whose output may
  reach an HTML sink, each with the reason it is safe.
- `frontend: 'react'` in `larry.config.ts`, for an app built with React in the `electron`,
  `fullstack`, `spa` or `tauri` family. ESLint's `larry()` reads it from there, written as a string,
  and `larry check` gives it to the gates that read the frontend, so a project names its framework
  once. ESLint keeps every rule that isn't Vue's own, expects `notify` from
  `@/hooks/ui/useNotifications`, drops the Vue and vue-i18n rules, and lets a property holding a
  component be PascalCase. `larry/catch-reports` counts a `useState` setter or a reducer's
  `dispatch` as showing a failure, as it counts a write to a Vue ref. A React SPA has been linted
  with it, and so have trial React frontends in the other three families, but no real project of
  theirs uses React yet. `larry/notify-usage` takes the folder as `{ folder: 'hooks' }`, and the store and toast library bans name the React
  libraries too (Redux, Zustand, react-toastify, …). Vue stays the default.
- A React app's browser code gets React's own ESLint rules, every one an error: the React team's
  `eslint-plugin-react-hooks` (the rules of hooks, effect dependencies, and the React Compiler's
  purity and ref checks) and `@eslint-react`'s strict type-checked set (keys, unused props, `rel`
  on `target="_blank"`, ref names). Each hooks rule is reported once, by the React team's plugin.
- `larry/no-inline-svg` and `larry/icon-component` read JSX, and `duplication` compares the icons in
  `components/icons/*.tsx`, so a React app keeps its icons in one place as a Vue app does. Before,
  they read Vue templates only, and a React icon pasted inline passed.
- A React full-stack app's frontend is held to the same backend contract as a Vue one:
  `error-handling/fullstack` reads the interceptor's i18next calls (`i18next.exists(…)`, the
  `i18next.t('errors.INTERNAL')` fallback), and `ws-standards` accepts a socket listener removed in
  the cleanup its `useEffect` returns. Before, both looked for Vue's calls only.
- `larry/no-unsanitized-html` checks React's `dangerouslySetInnerHTML`, in JSX and in a
  `createElement` props object: the `__html` it is given must be markup the project wrote or a
  sanitizer's output, as for `innerHTML`.
- The gates read a React app's `.tsx` files: `declaration-order` (parsing JSX as JSX), `testing`
  (a `.test.tsx` is a suite), `duplication`'s exported types, and the frontend checks of
  `error-handling`, `ws-standards` and `api-standards`. Before, they read `.ts` and `.vue` only,
  so a React component passed them unread. `code-style`'s reason for a `none` header names a
  React component's `Props` type beside Vue's `defineProps`.
- A `base` project with code in a browser can name its framework in `larry.config.ts`, as an app
  does. With `frontend: 'react'`, React's own rules cover its `paths.browser`; with `'vue'`, `.vue`
  files are parsed without `larry({ vue: true })`. Left out, it has none, as before.
- `larry check` and `larry()` refuse a `frontend` on a family without one, or other than `'vue'`
  `'react'` or `'angular'`. `larry init` writes the one it is given, and has `duplication` read a
  React app's `.tsx` instead of `.vue`.
- The `i18n` gate reads a React app's react-i18next setup: `i18next.init` sets
  `interpolation: { escapeValue: false }`, `fallbackLng` and `supportedLngs`, and `ci:check` runs
  i18next-cli's `extract --ci --dry-run` and `lint`, with `checkTranslationPlaceholders: 'error'`
  in its `i18next.config.ts`, beside the package.json of the app (a full-stack app's
  `frontend/`, followed through `npm -w frontend run …`). The README's `frontend` section shows the
  config. Before, the gate read vue-i18n's `createI18n` only, and failed every React app.
- `knip()` makes `i18next.config.ts` (or `.js`, `.mjs`, `.cjs`) an entry point of the workspace
  that holds it, as it does `larry.config.ts` at the root: i18next-cli loads it, so nothing imports
  it, and `dead-code` called it unused.
- `frontend: 'angular'` in `larry.config.ts`, for an app built with Angular in the `electron`,
  `fullstack`, `spa` and `tauri` families. Its code and its `.html` templates get
  [angular-eslint](https://github.com/angular-eslint/angular-eslint)'s rules, every one an error,
  and an inline `template` is linted as the `.html` file it would otherwise be. The shared rules
  read it too: `notify` is the `Notifications` service from `@/app/shared/ui/notifications`
  (`larry/notify-usage` takes `{ folder: 'shared' }`), `notify.error`'s message is Transloco's
  `translate`, `app.html` renders `<app-notification-center>` once outside every `@if`, `@for`,
  `@switch`, `@defer` and `<ng-template>`, `larry/catch-reports` counts `set` or `update` on a
  signal and follows `this.method()` calls, and icons live in `shared/icons/` as components whose
  host is the `<svg>`, where `duplication` finds two that draw one picture. ESLint skips the CLI's
  `.angular/` cache, where `ng serve` keeps the dependencies it bundled. An Angular SPA has been linted with it; no real project uses Angular yet.
- Three rules for Angular: `larry/no-raw-text` (a template writes no copy, in text or in an
  attribute a person reads), `larry/no-html-binding` (no `[innerHTML]` or `[outerHTML]`, unless
  `security.vHtmlAllowed` names the template) and `larry/angular-imports` (no `@Injectable`,
  `NgModule`, zone.js, `@angular/forms` or `HttpTestingController`, which the standard replaced, nor
  `@jsverse/transloco-messageformat` or `@messageformat/core`, whose `new Function` the CSP refuses,
  leaving the app blank).
- `larry/no-unsanitized-html` checks Angular's `DomSanitizer.bypassSecurityTrust*`: the value it
  is given must be markup the project wrote or a sanitizer's output, as for `innerHTML`.
- The gates read an Angular app's angular.json, where a Vite app keeps what they need in its Vite
  config and `main.ts`. `html-standards` takes the entry from the build target's `browser`, and asks
  for `<app-root>` and no `<script>` in `index.html`. `scss-standards` wants the entry stylesheet
  alone in `styles`, the styles folder in `stylePreprocessorOptions.includePaths`, and each
  component stylesheet to load the tokens and nothing else. `testing` takes `config: 'angular.json'`
  and reads the `@angular/build:unit-test` target's coverage thresholds, excludes, reporters and
  DOM.
- The `i18n` gate reads an Angular app's Transloco setup: each ICU message parses with
  intl-messageformat's parser, each `{{name}}` read as the argument `{name}`, has an `other` and
  only its language's plural forms, and keeps no placeholder between ICU quotes; each translation keeps the first locale's `{{name}}`
  placeholders; `provideTransloco` sets `availableLangs`, `fallbackLang`,
  `missingHandler: { useFallbackTranslation: true }` and `reRenderOnLangChange: true`; and
  `ci:check` runs `transloco-keys-manager find --emit-error-on-extra-keys`. The README's
  `frontend` section shows the config.
- The `error-handling/fullstack` and `ws-standards` gates read an Angular frontend: the interceptor
  translates codes through Transloco, and a socket listener is removed in `DestroyRef.onDestroy`
  or `ngOnDestroy`.
- `knip()` makes `transloco.config.ts` (or `.js`, `.mjs`, `.cjs`, `.json`) an entry point of the
  workspace that holds it, as it does i18next-cli's config.
- `larry init` has `duplication` read an Angular app's `.html` templates as `markup`.
- `prettierConfig` formats an Angular template with Angular's parser, which keeps the contents of
  an `@if` or `@for` block indented; `index.html` keeps the HTML parser. `lintStaged()` formats and
  lints staged `.html` files, and passes over one no ESLint config reads.
- The `licenses` gate accepts the Unicode data licences (`Unicode-3.0`, `Unicode-DFS-2016`), which
  the CLDR plural rules an i18n library ships carry.
- The `contrast` gate reads a Tailwind theme, `themes: { source: 'tailwind', … }`: `@theme` and each
  `[data-theme]` block laid over it. Its `scan` reads class lists there, and fails text dimmed by
  a modifier (`text-text-muted/70`) or an `opacity-*` class, except on a disabled control.
- `styling` in `larry.config.ts`, beside `frontend`: `'scss'`, the default, or `'tailwind'`. It
  decides which styling gate runs, so a Tailwind app no longer has to skip `scss-standards`.
- A `tailwind-standards` gate for an app styled with Tailwind: the four files of the styles folder
  and how the entry reaches the build, one `@theme` resetting the palette with colours named by
  role, `@apply` in `base.css` alone, no styles in a component (no Vue `<style>` block, no
  stylesheet beside one), theme parity and `color-scheme`, every `var(--…)` resolving, self-hosted fonts, and Prettier's Tailwind plugin.
- Under `styling: 'tailwind'`, `larry()` checks class lists against the project's entry stylesheet
  with eslint-plugin-better-tailwindcss: unknown, built, conflicting, repeated and deprecated
  classes fail, and so do `dark:`, a ring on `focus:`, a `max-*` breakpoint and a bracketed value
  where `@theme` has a token. The plugin needs `tailwindcss`, so installing this package now
  installs it too, in every project. While `tailwind-standards` is skipped, the class rules are
  off, since they read the entry its `styles` names. An Angular component's inline `styles` fail
  too: under Tailwind a component has none.
- `larry init` for an app styled with Tailwind skips `tailwind-standards` rather than
  `scss-standards`, and writes the Tailwind Prettier and Stylelint configs.
- `tailwindPrettierConfig(stylesheet)` from `@larrydarko/lint-config/prettier`: the Prettier config
  with `prettier-plugin-tailwindcss`, which sorts each class list against the project's entry
  stylesheet, so a token's class sorts among Tailwind's own.
- `stylelint({ styling: 'tailwind' })` lints the plain CSS of an app styled with Tailwind: Tailwind
  v4's at-rules and functions are known, a v3 `@tailwind` directive and the deprecated `theme()`
  fail, and the SCSS-only options are a type error beside it.
- Under `styling: 'tailwind'`, `code-style` leaves a Vue component's `<style>` block to
  `tailwind-standards`, which refuses one, and checks the comments in the app's `.css` stylesheets.
- **Breaking:** `database` in `larry.config.ts`, for the `api` and `fullstack` families: `'mongo'`,
  the default, or `'none'` for a backend with no database. It replaces `apiStandards({ mongo })`,
  so the database is named once, and `larry check` reads it too: under `'none'`, `db-drift` doesn't
  run. A full-stack app can now leave out the Mongo rules as well, in its api and its services.
  Called directly rather than by `larry check`, `checkDbDrift()` takes the database as
  `checkChangelog()` takes `versioning`: `checkDbDrift({ database: 'mongo', … })`.
- `database: 'postgres'`, for a backend that writes SQL through Kysely over one `pg` pool and runs
  node-pg-migrate. ESLint bans an ORM, keeps the driver to the db module, and refuses
  `selectAll()`, a query on `db` inside a transaction, and SQL, a column or a value the source
  doesn't spell out (`sql.raw()`, `sql.ref()`, `sql.lit()`, `db.dynamic` and the like). `db-drift`
  replays the migrations with Postgres's own parser into the schema they build, and holds it to the
  architecture doc, the example rows and kysely-codegen's types; it also checks each migration's
  name, lock timeout and column types, every foreign key's `ON DELETE` and index, each pool's
  timeouts and the backup script. `larry init` for a backend on Postgres lists the generated types in
  `.prettierignore`. `dead-code` reports no export in the generated types, so knip needs no
  `ignoreIssues` for them. The README's Database section lists every rule.
- **Breaking:** `security-drift` runs the rules of the backend's database. Under
  `database: 'postgres'` it holds rotation's atomic claim, the family revoked on reuse and the
  hashed tokens as Kysely writes them, and refuses a value handed to a regex operator (`~`, `~*`,
  `similar to`) unless it is a literal or goes through `escapeRegex(…)`. Under `'none'` it runs
  the rules every backend shares, which include the request sanitizer (`auth.sanitizer`) refusing
  prototype keys: they pollute the process whatever stores the data, so only the `$` and dotted
  keys are MongoDB's own. Before, it read MongoDB's calls only, so a Postgres backend could only
  skip it. A Mongo backend is checked
  exactly as before. Called directly, `checkSecurityDrift()` takes the database, as
  `checkDbDrift()` does.
- `database: 'supabase'`, for an `spa` whose data is reached through Supabase's API, with Edge
  Functions in Deno. The browser holds the publishable key, so `db-drift` holds the migrations to
  row level security: on in the migration that creates each table the API serves, never turned off,
  every policy naming its role, calling `auth.uid()` in a subquery and never reading
  `user_metadata`, views running as their caller, no materialized view the API can read, and each
  `security definer` function fixing its search path and revoked from `anon`. Each served table
  has a pgTAP test that switches role and an entry in the generated types. The functions share one
  `deno.json` that pins every import and repeats the base checking flags, beside a committed
  `deno.lock`; the config sets `verify_jwt` for each, and each one's `withSupabase()` names who may
  call it and an origin other than `*`. `ci:check` runs `supabase test db` and Deno's own tools.
  The CLI fixes every path, so the gate takes no options and need not be named in
  `larry.config.ts`. An `spa` that names no database has none, as before.
- Under `database: 'supabase'`, ESLint leaves the generated types unlinted and `dead-code`
  reports no export in them, and the `knip()` wrapper leaves `supabase/functions/` to Deno and
  knows the `supabase` CLI, so knip needs no `ignore` or `ignoreBinaries` for them. The wrapper
  reads the database from `larry.config.ts`, as ESLint does.
- `secrets` fails on a Supabase secret key (`sb_secret_…`), which bypasses row level security.
  The one every local stack gets from `supabase start` passes: it opens nothing but that stack.
- `larry init` for an spa on Supabase lists the generated types and `supabase/functions` in
  `.prettierignore`.
- Under `database: 'supabase'`, `db-drift` holds Auth's settings in `config.jsonc` to the
  security baseline: access tokens live at most 15 minutes, refresh tokens rotate, and passwords
  are at least 8 characters with all four character classes.
- **Breaking:** the `metrics` gate checks that a readiness probe on `/healthz` waits longer than
  the handler's own timeout. Kubernetes gives up after 1 s unless the probe sets `timeoutSeconds`,
  so a handler bounded at 5 s never got to answer 503: a slow database showed up as a probe timeout.
- **Breaking:** the `metrics` gate checks that a liveness probe on `/livez` waits at least 5 s.
  On the 1 s default, a pod slowed down by its CPU limit under load was restarted, and its
  traffic moved to the pods that were already struggling.

### Changed

- **Breaking:** `larry.config.ts` names every choice its family has: `frontend` and `styling` in an
  app, `database` where the family can store data, and `architecture` in a backend. Before, a line
  left out meant Vue, SCSS, MongoDB (none in an spa) and layered, so a config could stay silent on
  the setting that decides which rules and gates run. `larry check` and ESLint's `larry()` fail a
  config that leaves one out and say what to write, `larry()` fails in a project with no
  `larry.config.ts`. `larry init` names every one, and `larry upgrade` writes any an older config
  leaves out, from what the project shows or else the old default, and prints each line to check.
- **Breaking:** `larry init` no longer guesses a choice. At a terminal it asks for each one the
  family has: a value the project shows (a dependency on `react`, a `packages/core/src/`) is
  highlighted with the reason beside it, and where nothing shows one, Enter asks again rather than
  picking the first. In a script or CI each choice needs its flag, `--frontend`, `--styling`,
  `--database` and `--architecture`, and one left out is a usage error that lists the flags still
  needed and what the project shows for each. Before, init wrote Vue, SCSS, MongoDB (none in an
  spa) and layered wherever nothing said otherwise, so a Postgres app set up before its driver was
  installed was written as a MongoDB one, with nothing saying so.
- **Breaking:** `dead-code` fails an export, or an enum, class or namespace member, tagged
  `@internal` or `@beta`. knip leaves an `@internal` export out of its production run, so one only
  tests import was never reported, and a `@beta` one out of every run, as it does `@public`. Either
  tag could sit on any export, so `@public` is now the only way to tell the gate an export is used
  elsewhere. `@alias` stays allowed, and a TSDoc `@internal` on a type's property, which knip never
  reads, is not reported.
- `api-standards` no longer checks where the error handler is mounted: `error-handling/fullstack`
  already does, more strictly (the last `app.use()`, not only after the last route), and the two
  copies disagreed on what counts as the handler.
- **Breaking:** the `env-drift` gate wants Node to load a service's env file, not its code. The
  entry and config module may not import `dotenv` or call `process.loadEnvFile()`, a script in the
  service's package.json must run the entry with `--env-file` (or `--env-file-if-exists`) where
  Node reads it, between `node` (or `tsx watch`) and the entry, and `start` may not pass either. Before, it wanted `dotenv/config` as the entry's first import, which
  held only while nobody moved an import above it, and loaded whatever `.env` sat in the working
  folder in production too, filling the keys a deploy forgot instead of failing on them.
- **Breaking:** the `ws-standards` gate reads a service's pushes through `lib/push.ts`, the design
  the layered standard and its ESLint rules ask for, and drops `emitHelpers`, which required the
  opposite: `emitX` helpers exported from the gateway for services to import. The events a socket
  sends are those the gateway emits by name plus every `pushToUser(userId, 'event:name', payload)`,
  each checked against the header and the event table. A push with an event name built at runtime
  fails, as one awaited does. Before, a project that followed ESLint's advice failed the gate: the
  gateway's one generic `.emit(event, payload)` named no events, so every event in the header and
  the table read as unused.
- **Breaking:** a module inside a `services/` directory owes an `Owns:` and a `Does NOT own:` line
  in its header in every project, whatever its `headers` rules say. A rule asking a service for less
  fails, as an entry in `larry.config.ts`. Before, the rules decided, and a service asked only for a
  JSDoc block or a comment passed with neither line.
- **Breaking:** `larry/notification-center` fails an `App.vue` that mounts no
  `<NotificationCenter>`. Before, it only checked one that was there, so an app with no notification
  system passed, and its failures with no place of their own on screen went only to the log.
- **Breaking:** `larry/catch-reports` reads a failed result as it reads a `catch`. An Electron IPC
  handler or a Tauri bridge answers `{ success: false, error }` instead of throwing, so in those
  apps almost every failure arrived that way, and a branch that only logged it passed.
- **Breaking:** the `tsconfigs` gate fails a project whose `types` lists `"*"`. TypeScript 6 loads
  no `@types` package unless it is listed, and `"*"` is the entry that brings back the old default,
  every package in `node_modules`, so the dependency tree decides what compiles. Before, any `types`
  passed, and the reason given for a missing one described the old default.
- **Breaking:** the `package-json` gate holds `engines.node` and `@types/node` to the project's Node
  major: 26 for apps and services, 24 for libraries, Electron apps and editor extensions, and for a
  base project the `nodeMajor` its `larry.config.ts` now names. `engines.node` is written as a
  floor, `">=26"`. Before, CI and Docker were held to `engines.node`, but nothing held
  `engines.node` itself, so a project could stay on an old Node with every check green. `larry init`
  writes CI with the project's major, and says so when `engines.node` declares another.
- **Breaking:** the `package-json` gate fails a workspace's package.json that declares `engines` or
  `packageManager`. One `npm install` at the root installs every workspace, so the root's cover it,
  and CI and the Docker images are held to the root's. Before, a workspace could keep a copy of its
  own: its `engines.node` was held to the Node major, and the rest of it to nothing.
- **Breaking:** HTML sinks fail ESLint in every app's browser code, through a new rule,
  `larry/no-unsanitized-html`. A value handed to `innerHTML`, `outerHTML`, `srcdoc`,
  `insertAdjacentHTML`, `document.write`, `createContextualFragment` or `setHTMLUnsafe` must be a
  literal, a sanitizer's output, or a `const` holding one, and `import()` takes only a literal path.
  Before, the SPA and Tauri families and base's `browser` paths had no check, and the Electron
  renderer and the full-stack frontend each had a gate of its own that read the text: the full-stack
  one failed every `innerHTML` assignment, a literal included, the Electron one checked nothing but
  `innerHTML`, and neither knew `srcdoc`, `createContextualFragment`, `setHTMLUnsafe` or `import()`.
- **Breaking:** the `package-json` gate gives TypeScript its `~` range itself, in every project:
  `~6.0.2` passes with no `tildeAllowed` entry, and a `^` fails. The typescript-eslint this package
  installs supports a new TypeScript minor only in a later release, so a `^` would install a
  compiler it was never tested with. A `tildeAllowed` that still lists `typescript` fails, since it
  can only repeat the gate's reason.
- **Breaking:** the `testing` gate fails a file that makes an MSW server unless a request no handler
  answers fails its test: the server starts with `onUnhandledFrame: 'error'`, a `request:unhandled`
  listener keeps each such request in a list, and an `afterEach` throws when the list holds
  anything. Before, nothing checked how the server was started. With MSW's default, `warn`, the
  request went out to the real network, and with `'error'` alone an app that caught the failure
  carried on, so the test passed.
- **Breaking:** the `testing` gate fails a coverage config whose `reporter` list has no
  `'json-summary'`, or that has no list. The gate's 0%-file check reads the summary that reporter
  writes, and Vitest's default reporters leave it out. Before, the check was skipped on every run in
  such a project, with a line saying so.
- **Breaking:** a RegExp built from text that isn't escaped fails ESLint in every family's code,
  through a new rule, `larry/no-unescaped-regexp`. The pattern handed to `new RegExp(…)` must be a
  literal, a number in a quantifier's braces, text escaped by `RegExp.escape(…)`, `escapeRegex(…)`
  or the escape written out, or a `const` holding one of these. Before, only the Electron app and
  the API had a check, each in a gate that read the text. Both failed `RegExp.escape(…)`; the
  Electron one also failed an imported `escapeRegex(…)`, and the API one failed a pattern held in a
  `const` but passed anything with `escapeRegex(` somewhere in its arguments. A `$regex` handed to
  Mongo stays in the `security-drift` gate, which now accepts `RegExp.escape(…)` as well.
- knip, which runs the `dead-code` gate, is 6.55.0 (from 6.42.1). Its Angular plugin reads the
  unit-test builder's `setupFiles`, so a test setup file is no longer reported unused.
- **Breaking:** every boundary between a UI and the code that must not import one bans the same
  list of frameworks, Angular included: a full-stack app's backend and shared code, and an
  Electron app's main process and shared schemas. Before, each list was written out on its own,
  and Electron's main process could import `vue-router`, `pinia` and `vue-i18n`.
- **Breaking:** the `html-standards` gate's `baseScss` is called `baseStylesheet`, since a Tailwind
  app's is `base.css`. `larry check` stops on the old name, and `larry upgrade` renames it.
- `lintStaged()` formats staged `.css` files with Prettier, and with `stylelint: true` lints them
  too. Before, a plain stylesheet reached CI unformatted and unlinted.

- **Breaking:** `db-drift` holds every process in `services` to its own `drain`, the shutdown
  stages in order, and refuses a process that lists none. `drainOrder` checked one file, so a
  process that opened Redis, queues or a socket gateway and never closed them passed: an API
  that left them open waited at exit on every connected client.

### Removed

- `electron-security`'s `sanitizers`, now ESLint's `security.sanitizers`, and `security-drift`'s
  `frontendDirs`, which only told it where the frontend's sinks were. `larry check` says where each
  went, and `larry upgrade` deletes `frontendDirs`.
- **Breaking:** the `frontend` option of `error-handling/fullstack` and `ws-standards`. The family
  says whether the frontend is in the repository: a fullstack project's is checked, an api
  project's is not. A second switch for the same fact could disagree with the first.

### Fixed

- `api-standards` accepts a hexagonal HTTP adapter's `cors({ origin: deps.corsOrigin })`, and checks
  the other half in the composition root, which must hand it `corsOrigin: config.corsOrigin`. Name
  the root with `compositionRoot` (default `api/src/index.ts`). Before, the adapter had to read
  `config` itself, which a hexagonal adapter never does.
- `ws-standards` accepts a hexagonal gateway that is handed its origin and hop count
  (`origin === deps.corsOrigin`, `parts.length - deps.trustProxyHops`), and checks that the
  composition root hands over `config.corsOrigin` and `config.trustProxyHops`. It takes the same
  `compositionRoot` option as `api-standards`.
- `ws-standards` follows a handshake verified through a port. `authModule` takes `call`, what the
  gateway calls to reach the verify (`deps.authenticate`), and `fn` may be an object's method or
  arrow property (`verify: (token) => …`). In a hexagonal backend the verify may use the secret it
  is handed (`options.secret`), and then the composition root must build the adapter from
  `config.jwt` (`createJwtAccessTokens(config.jwt)`).
- `ws-standards` reads pushes made through a port. `pushFn` names the call a service pushes
  through (default `pushToUser`); a hexagonal core sets `notifier.push`, reached through any
  receiver (`deps.notifier.push(…)`), and an `await` before that receiver is still reported.
- `security-drift` reads login, rotation and the reset flow written as exported factories
  (`export const makeLoginUser = (ports) => async (…) => …`), each in its own file: name them with
  `auth.rotateFile`, and `passwordReset`'s `resetFn`, `requestFile` and `requestFn`. A missing
  landmark names each form it looked for. Before, it found only `export async function` declarations
  in one file.
- `security-drift` finds `DUMMY_HASH` in a password-hasher adapter, named with `auth.hasherFile`.
  Login must then hand the hasher the user's hash before it branches on the user
  (`hasher.verify(user?.passwordHash ?? null, password)`), and the adapter must verify against
  `DUMMY_HASH` when it is handed none.
- `security-drift` counts a code-first `AppError` from login as a 401 where a status map in the
  backend gives its code 401 (`INVALID_CREDENTIALS: 401`), as a hexagonal core's error carries no
  status and the HTTP adapter maps it. Before, only `new AppError(401, …)` counted.
- `security-drift` reads a login throttle made of an adapter's methods (`isLocked: async (key) => …`),
  named with `auth.throttleFns`, and grades each call's key on its first argument, so
  `throttle.countFailure(email, window)` is reported like a one-argument call. A longer name ending
  in a throttle function's (`unlock(`) and a port's method signature are no longer read as calls.
- `security-drift` accepts a hexagonal HTTP adapter's `cors({ origin: deps.corsOrigin })` and
  `app.set('trust proxy', deps.trustProxyHops)`, and checks the composition root hands over
  `config.corsOrigin` and `config.trustProxyHops`. It reads the server timeouts from the root, which
  creates the server. It takes `compositionRoot` like `api-standards` and `ws-standards`.
- `security-drift` follows a use case into the store adapters it writes tokens through, named with
  `auth.tokenStore` and `passwordReset.store`. A call such as `deps.refreshTokens.claim(tokenHash)`
  is read with the body of the store's `claim`, so the atomic claim, the family revocation and the
  user's sessions deleted on a reset are checked where the adapter writes them, and a store that
  inserts a raw token is reported. Before, these had to be written in the use case itself.
- `security-drift` wants the reuse branch to delete by the family: `familyId` must be the filter's
  key (`deleteMany({ familyId })`, `.where('familyId', …)`). It accepted any delete that mentioned
  `familyId`, so `deleteMany({ tokenHash: familyId })`, which removes nothing of the family, passed.
- `security-drift` reads a reset token's lifetime kept as a constant outside config, as a hexagonal
  core keeps it in its domain (`const RESET_TOKEN_TTL_MS = 60 * 60 * 1000;`): name the file with
  `passwordReset.ttlFile`. A longer name ending in `ttlKey` no longer counts as the key.
- `declaration-order` counts a schema built from another (`const Env = NodeEnv.extend({ … })`) as a
  schema, which may sit with the types, and a value parsed from one (`const env = Env.parse(…)`) as
  state. Before, the first was filed as state and had to move below the constants, and the second,
  when built from `z`, sat with the types.
- `error-handling/fullstack` finds an error handler a factory builds, such as a hexagonal backend's
  `app.use(createErrorHandler(deps.logger))`, and counts the arguments of the function it returns. It
  accepts a namespaced class in a branch (`err instanceof z.ZodError`) and a fallback sent through a
  typed helper (`send(res, 500, { error: 'INTERNAL' })`). On a hexagonal backend `entry` defaults to
  `api/src/adapters/http/app.ts`, where the HTTP adapter assembles the app. Before, it looked only for
  a function named `errorHandler` mounted as `app.use(errorHandler)`.
- `api-standards` wants a `makePaginationQuery` factory only in an API where a request takes `limit`
  or `page`. An API with no list route had to write one, and `dead-code` then reported it as unused.
- `api-standards` finds a route declared inside a function, such as a hexagonal backend's
  `createAuthRouter(auth)`. It read only declarations at the start of a line, so every route a factory
  builds went unseen: the header listed them as routes the file does not declare, and the contract as
  routes nobody serves.
- `db-drift` accepts a shutdown that passes the connection to `closeDb` (`closeDb(db)`), as a
  hexagonal composition root does, which holds the pool and hands it to the database adapter. It
  looked for the text `closeDb()`, which a comment also satisfied; a `closeDb()` left in a comment
  no longer counts.
- `dead-code` no longer reports a hexagonal backend's in-memory adapters
  (`packages/adapters/src/memory/`) as "used only by tests". They exist for the tests: every driven
  port has one, and no process wires it in. One that no test uses is still reported.
- `larry init fullstack` sets up a hexagonal backend: it lists the generated Kysely types beside
  the database adapter in `.prettierignore`. A repository with no `worker/` or `packages/shared/`
  gets `workspaces` naming what is there, where ESLint failed its first run on the missing folder,
  and `code-style` scans a workspace listed through a glob (`packages/*`).
- In a hexagonal full-stack backend on Postgres, ESLint leaves the generated Kysely types beside
  the database adapter unlinted (`packages/adapters/src/postgres/types.generated.ts`), where the
  only code that reads them lives. It skipped only `db/types.generated.ts`, so it reported each
  `interface` kysely-codegen writes.
- The `metrics` gate fails a `/healthz` bounded with `timeoutMS`, and its advice names an
  `AbortSignal` instead. The MongoDB driver ignores `timeoutMS` from 7.8, so a check the gate
  passed as bounded waited on a hung database until kubelet gave up on it.
- An api project whose `dbModule` sits outside `lib/` may import its driver there. ESLint refused
  `pg` in it, because a ban list from the rest of `src/` stayed on beside the db module's own.
- `security-drift` fails a request sanitizer that refuses `__proto__` but not `constructor` and
  `prototype`. A deep merge reaches `Object.prototype` through `{"constructor": {"prototype": …}}`
  as it does through `__proto__`, and the security standard names all three; before, the gate
  looked for `__proto__` alone.
- `larry check` refuses a config that leaves out a gate needing options only the project can give,
  such as `contrast` or `licenses`, and names each one. The editor already refused it, but CI
  never typechecks `larry.config.ts`, so the gate ran with none of its options and crashed with a
  `TypeError`.
- The `licenses` gate no longer reports a build tool's optional packages as shipped. npm flags a
  package `optional` or `devOptional` whether the optional edge starts in the app or in a dev tool,
  so Tailwind's MPL-2.0 `lightningcss` binaries failed every closed project that used it; the gate
  now follows the app's own dependencies to decide.
- `larry()` fails when its `preset` is not the `family` in `larry.config.ts`. ESLint lints by the
  preset and `larry check` runs the family's gates, so a project naming two families was linted as
  one and gated as the other, with nothing saying so.
- The `html-standards` gate's reason for `<div id="app">` names React's `createRoot` beside Vue's
  `.mount`, and no longer says a missing one fails without an error: React throws.
- The `i18n` gate accepts a three-letter locale file, such as `fil.json`. Filipino has no two-letter
  code, so the browser's language part is `fil`, and the gate refused the one name that is selected.
- The `pipeline` gate finds a workspace in a subfolder by its path, as npm does:
  `npm -w packages/shared run build` was reported as naming no workspace.
- The `pipeline` gate finds `larry check` however many scripts deep `ci:check` or CI reaches it
  (`ci:check` runs `npm run verify`, which runs `npm run check`). Before, it followed one script, and
  failed a project that wired it through two.
- A TypeScript `node:test` suite no longer fails `no-floating-promises` on every `describe`, `it`,
  `suite` and `test` call. Each returns a promise, but the runner awaits it, a subtest's included,
  so there was nothing to fix. A promise of your own left un-awaited in a suite still fails.
- The `package-json` gate no longer calls a range like `<27`, `>=24` or `latest` "pinned exactly".
  It fails as a range that is not `^`, and says what that spelling loses: a floor, a ceiling, or the
  reason a `~` range needs. An exact pin keeps its own message.
- The `html-standards` gate no longer calls a `<meta name="description">` under 50 characters
  missing, nor an `og:image` or `canonical` whose URL is relative. It says the tag is there and what
  is wrong with its value.
- `larry init` writes `package.json` with its fields in the order the `package-json` gate holds
  them to. On a template that puts `private` second, as Vite's does, it slotted `engines` in above
  `private`, and the gate failed on field order straight after init.
- The `testing` gate reads the coverage config without its comments. A `thresholds` block left in a
  comment counted as the config's own, so with the real one gone coverage failed nothing and the
  gate still passed, and an exclude left in a comment was reported as a new one.
- A name a gate reads from `larry.config.ts` or from your code is matched as written. Most names
  went into the gate's pattern unescaped, so a `$`, `.` or bracket in one changed what the gate
  looked for: an IPC bridge object named `$api` was reported untyped, a WebSocket `headerPhrase`
  with brackets in it reported the header missing, and a `[` could crash the gate.
- A `.tsx` file in an app (the `electron`, `fullstack`, `spa` and `tauri` families) gets its family's
  rules, and a `.test.tsx` file the test rules. It got only the shared TypeScript rules, so the
  HTML-sink, RegExp and return-type rules missed it. `lintStaged()` formats and lints staged `.tsx`
  files too.
- The `db-drift` gate no longer reports a `backups` directory as committed when the directory is
  not there yet, as on a fresh CI checkout. It happened only with `dir` written without its
  trailing slash (`backups: { dir: 'backups' }`) and `backups/` in `.gitignore`: git could not tell
  a missing path was a directory, so the pattern did not match. `dir: 'backups/'` was never
  affected. The gate now asks about it as a directory, whichever way `dir` is written.
- `error-handling/fullstack` reports an API folder, error handler or entry it cannot find, instead
  of stopping with `ENOENT`. Its paths default to a full-stack app's `api/src/…`, so in an api
  project, where they are under `src/`, it crashed; `larry init api` now skips it until the
  project names them.
- `larry check` refuses an option that only another database's rules read, such as `db-drift`'s
  `manifest` with `database: 'postgres'`, or `security-drift`'s `regexDirs` with
  `database: 'none'`. It accepted any option one of the gate's databases takes, so the gate ran
  and never read the line.
- When `larry check` can't read a `frontend`, `styling` or `database` (`frontend: 'svelte'`), it
  names that setting alone. Before, it also said the options of each gate that setting decides
  would never be read, and that the frontend was "styled with null". An spa that configures
  `db-drift` with no database is told the database is why, as a backend is, not that spa projects
  don't run the gate.
- A setting another family has no use for is refused in plain English: "The api family has none",
  not "A api project has none".
- `larry upgrade` moves a Tailwind project's `tailwind-standards` script, and an spa's `db-drift`
  script, into `larry.config.ts`. It listed the gates as though every app were styled with SCSS and
  every spa stored no data, so it left those scripts in place as gates the project doesn't run. It
  now goes by the `styling` and `database` the config names, or the ones the project depends on.

## [0.4.1] - 2026-11-28

### Upgrading

Every earlier version is deprecated, so install this one whichever version you are on. Run each
step, then `npm run ci:check` at the end.

1. Install it: `npm i -D @larrydarko/lint-config@0.4.1`.
2. Coming from 0.3.0 or older, follow the `### Upgrading` steps of each release you skipped,
   oldest first, leaving out their install step. Those of 0.4.0 bring most of the work.
3. Where an empty catch has `// eslint-disable-next-line larry/catch-reports -- <reason>` above
   it, put that reason in a comment inside the catch, if it is not there already, and delete the
   disable line: `catch { /* the file was already gone */ }`. ESLint warns about a disable line
   left behind as unused, and `npx eslint --fix .` deletes it. A catch that does something, even
   only log, keeps its disable line.

### Fixed

- `larry/catch-reports` accepts an empty catch whose comment says why the failure is dropped
  (`catch { /* the file was already gone */ }`), as `no-empty` and the error-handling gate already
  ask. In 0.4.0 it wanted that reason in a disable comment above, which left an empty block both
  of them refuse. A placeholder (`/* ignore */`) still fails, and a catch that only logs still
  needs the disable comment.

## [0.4.0] - 2026-11-28

### Upgrading

Run each step, then `npm run ci:check` at the end.

1. Install it: `npm i -D @larrydarko/lint-config@0.4.0`.
2. In a project whose `metrics` options set `routeLabel`, have that function look the route up
   in the API's route table, by method and path, instead of joining `req.baseUrl` and
   `req.route.path`. Pass the requested path (`req.originalUrl` without its query) only to that
   lookup, return the template it gives, and keep a `return 'unknown'` for a request it does not
   know. The gate looks for a call to `routeOf`; name another function with
   `routeLabel: { …, lookup: 'findRoute' }`.
3. Move the notification module to `composables/ui/useNotifications.ts` under the app's source,
   and update its imports. A composable for a notifications _feature_ (an inbox) that is also
   called `useNotifications` gets its own name, such as `useInbox`.
4. Where `larry/notify-translated` names a `notify.error` call, translate the message in that
   call: `notify.error(t('errors.export_failed'))`, not a string built elsewhere and passed in.
5. Where `larry/catch-reports` names a `catch`, show the failure (`notify.error(t(…))`, or the
   ref the template reads) or pass it on (`throw`, or return a value the caller checks). Where
   dropping it is safe, put `// eslint-disable-next-line larry/catch-reports -- <reason>` on the
   line above the `catch`. From 0.4.1, an empty catch gives its reason in a comment inside
   instead, and one that already says why passes as it is; `/* ignore */` says nothing, so write
   what makes it safe.

### Changed

- **Breaking:** the `metrics` gate requires the route label to come from the route table, and
  refuses one built from `req.baseUrl`. That label was wrong on the requests that matter most: by
  the time a refused request finishes, Express has left the router and reset `req.baseUrl`, so
  every router's `/:id` shared one series; a mount's own `:param` arrived as its value, one series
  per record; and a 401 or 429 from a mount's middleware was labelled `unknown`.

### Added

- **Breaking:** four ESLint rules on everything that runs in the Vue app, in every family with
  one. `larry/notify-usage`: `notify` comes from `@/composables/ui/useNotifications` and has
  `error` and `dismiss`, nothing else. `larry/notify-translated`: `notify.error`'s message is a
  `t(…)` call, in an app with i18n. `larry/notification-center`: `<NotificationCenter>` is
  mounted once, in `App.vue`, outside every `v-if`, `v-show` and `v-for`. `larry/catch-reports`:
  a `catch` shows the failure or passes it on, or a disable comment says why it does neither; a
  catch that only logs leaves the user watching a button that did nothing.
- The `metrics` gate's `manifests` option may be left out while nothing is deployed. The rules
  that read code still run, and the summary says the scrape chain went unchecked. A directory
  that is configured but empty still fails.

## [0.3.0] - 2026-11-25

### Upgrading

Run each step, then `npm run ci:check` at the end. Lint before and after the upgrade and read the
difference: most of it comes from the brace style.

1. Install it: `npm i -D @larrydarko/lint-config@0.3.0`.
2. If the project has no `CHANGELOG.md`, add one: `# Changelog`, a line saying the format is based
   on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), then `## [Unreleased]`. Rename one
   kept under another name (`changelog.md`, `CHANGES.md`) with `git mv`.
3. Give every release its own `## [version] - YYYY-MM-DD` heading, newest first. A heading that
   groups several versions (`## 1.4.0 – 1.4.9 - …`) becomes one for the last of them, with the
   range said in the text under it.
4. Name the version scheme in the changelog's intro, beside the format: [Semantic
   Versioning](https://semver.org/spec/v2.0.0.html) in an `electron`, `tauri`, `vs-extension` or
   `library` project, [calendar versioning](https://calver.org/) in an `api`, `fullstack` or `spa`
   one. In a calendar-versioned project, set every `package.json` `version` to the root's, in
   `YYYY.M.PATCH` (or `0.0.0` before the first release).
5. In a base project, say how its releases are numbered in `larry.config.ts`: `versioning: 'semver'`
   if someone can stay on an old copy, `versioning: 'calver'` if everyone gets the latest.
6. A script that calls `checkChangelog` or `checkPackageJson` itself passes the scheme:
   `checkChangelog({ versioning: 'semver' })`.
7. Run `npx larry check`. If it names an option a gate does not take, remove that line from
   `larry.config.ts`, or fix its spelling. Before, such an option was ignored without a word, so
   the gate ran on its default.
8. Rename `refactoring`'s `skip` option to `skipFiles`: `npx larry upgrade` does it in
   `larry.config.ts`, and a script that calls `checkRefactoring` itself renames it by hand.
9. Put every tsconfig on ES2025: each project config sets `"target": "ES2025"` and a `lib` that
   starts with `"ES2025"`. A config extending `@vue/tsconfig` sets both itself, because the preset
   types ES2022: `"lib": ["ES2025", "DOM", "DOM.Iterable"]` for a browser or renderer program. Run
   the typecheck after.
10. In each `vite.config.*`, set `build: { target: 'es2025' }`, and set an `oxc.target` to the same
    or remove it. In the `package.json` beside it (or the nearest one above), set `"browserslist"`
    to `["chrome >= 136", "edge >= 136", "firefox >= 134", "safari >= 26", "ios_saf >= 26",
"and_chr >= 136", "and_ff >= 134"]`. This raises the oldest browser the app supports to the
    first of each that runs all of ES2025. Build, and launch the app in the oldest browser you can.
    An `electron.vite.config.*` needs nothing: electron-vite targets the Electron it builds for.
11. In a `vs-extension` project that `larry init` set up, lower `engines.node` to `">=24"` and each
    workflow's `node-version` to `24`.

### Added

- This changelog, with the steps to upgrade to each release that breaks something. The README's
  upgrade section points to it.
- **Breaking:** the `changelog` gate, in every family. `CHANGELOG.md` opens with `# Changelog` and
  an intro naming Keep a Changelog, then `## [Unreleased]`, then one `## [version] - YYYY-MM-DD`
  per release: a real date that isn't after today, no version twice, newest first. `larry init`
  writes one.
- **Breaking:** each family fixes how its releases are numbered: semver for `electron`, `tauri`,
  `vs-extension` and `library`, calendar versioning (`YYYY.M.PATCH`) for `api`, `fullstack` and
  `spa`. A base project names its own with `versioning`, and must. The README's Versioning section
  says why.
- **Breaking:** the `changelog` gate checks that the intro names the scheme and that every release
  is numbered by it. Under calendar versioning, a release's year and month are the ones in its date.
- **Breaking:** the `package-json` gate holds the root's `version` to the scheme, and under calendar
  versioning every workspace's to the root's. A semver version with a leading zero (`1.08.0`) now
  fails too.
- `larry init base` takes `--versioning semver` or `calver`, and asks for it at a terminal. The
  changelog init writes names the project's scheme.
- **Breaking:** `larry check` refuses a gate option the gate does not take, such as one a release
  removed (`refactoring`'s `tracker`) or a misspelt one, and lists the options it does take. It
  used to pass the option to the gate, which never read it.
- **Breaking:** `tsconfigs` reads every `vite.config.*` as a build for a browser: `build.target`
  is `'es2025'`, an `oxc.target` matches it, and the nearest `package.json` declares the browser
  floor as its `browserslist`. Vite's own default target moves with each Vite release.

### Changed

- **Breaking:** `tsconfigs` holds every project to one ES year, ES2025, the newest that Node 24,
  Electron, the VS Code extension host and the browser floor all run in full. Each project sets
  its `target` and the first entry of its `lib` to it in the repo's own configs, since a published
  preset's year moves when the preset is upgraded, and no `lib` entry reaches past it. This
  replaces the rule that only made a declared `target` match its `lib`.

### Fixed

- `electron-security` accepts `resolveInsideBoundary()` (or `resolveInside()`) as a custom protocol's
  boundary check. A check that follows symlinks has to read the disk, so it is async, and the
  `is…` names the gate knew are kept for pure functions.
- **Breaking:** `refactoring`'s extra file names to leave unread can be set in `larry.config.ts`.
  The option is called `skipFiles` now: as `skip`, the config took it for skipping the gate, and
  refused it as a skip with no reason.
- `larry init vs-extension` writes `engines.node` as `>=24` and has CI install Node 24, the Node
  VS Code runs extensions on. It wrote 26, so CI tested on a newer Node than the extension ran on.

## [0.2.0] - 2026-11-19

A new family for VS Code extensions, one brace style, and three things the `refactoring` gate
now refuses.

### Upgrading

Run each step, then `npm run ci:check` at the end. Lint before and after the upgrade and read the
difference: most of it comes from the brace style.

1. Install it: `npm i -D @larrydarko/lint-config@0.2.0`.
2. Apply the brace style: `npx eslint . --fix`, then `npx prettier --write .`, then `npx eslint .`
   to confirm nothing is left. A second run changes nothing. Most files get shorter, so lower their
   `code-style` `baseline` entries and remove the ones now under the softcap.
3. If a `todo.md` is committed, move its items to wherever you track work outside the repo and
   delete the file. Remove `tracker` and `requireCheckboxes` from the `refactoring` options: they
   are no longer read.
4. If `CLAUDE.md`, `CLAUDE.local.md` or anything in `.claude/` is committed, untrack it with
   `git rm --cached <file>` and add it to `.gitignore`. The file stays on your disk.
5. If a workflow publishes a GitHub release, give it `cancel-in-progress: false`, and group its
   `concurrency` by `github.workflow` (or by `github.ref` for a tag-triggered release), not by commit.
6. In the `spa` and `fullstack` families, delete the `overrides` blocks that set
   `no-restricted-syntax` or `no-restricted-imports` for an area the family now covers. A later
   block replaces the family's list instead of adding to it, so keeping yours switches the family's
   rules off. If you need an extra selector, spread the exported ones into your block.
7. Rename single-letter variables in test suites (`$` included; `i`, `j` and `_` stay allowed),
   and replace `fileURLToPath(import.meta.url)` there with `import.meta.dirname`.
8. In the `fullstack` family, move each service's `new MongoClient` into that service's
   `src/lib/db.ts`.

### Added

- The `vs-extension` family, for a VS Code extension: `preset: 'vs-extension'`,
  `vsExtensionStandards()` from `/eslint/vs-extension`, and `larry init` can set one up. The
  source may not make a blocking `fs` or `child_process` call (`larry/no-sync-io`) or drop a
  Disposable (`larry/no-floating-disposable`), and `src/lib/` never loads `vscode`, so Vitest can
  run it.
- The `extension-manifest` gate: an extension's `package.json` agrees with its source (commands,
  views, settings), and its activation, workspace trust and packaging are declared.
- `testing` options: `otherRunners`, for suites another runner finds and runs, and
  `e2e.runner: 'vscode-test'`, for an E2E suite that runs inside a real editor.
- `code-style` headers of kind `owns`: the file's opening comment names what it owns
  (`Owns:`) and what it doesn't (`Does NOT own:`). In TypeScript and in Rust.
- `pipeline` rule 20: a workflow that publishes a GitHub release is one queue that never cancels
  and isn't grouped by commit.
- `refactoring` refuses `CLAUDE.md`, `CLAUDE.local.md` and `.claude/` in anything git would
  commit. With `claudeCode: true`, it also holds the local, gitignored copies to one layout.
- At a terminal, `larry check` shows a spinner with the running gate, its progress and the time
  taken. In a pipe or CI the output is unchanged.

### Changed

- **Breaking:** `larry/curly-inline` sets one brace style, and `--fix` applies it. A body that is
  one plain statement goes beside its `if` or loop without braces when the line fits in Prettier's
  width; every other body gets braces, and the branches of one `if` match. It comes last, so
  `overrides` can't switch it off.
- **Breaking:** `refactoring` refuses a committed `todo.md`, in any casing, and its `tracker` and
  `requireCheckboxes` options are gone. Deferred work is tracked outside the repo.
- **Breaking:** the `spa` family wires `no-restricted-syntax` and `no-restricted-imports` for each
  area (the app's source, `utils/`, the tests), and `fullstack` is now composed from the `spa` and
  `api` areas, so neither needs hand-written `overrides` to be complete.
- **Breaking:** test suites get the source's naming rules: no single-letter variables and no
  `fileURLToPath`.
- **Breaking:** in `fullstack`, each service builds its one database client in its own
  `src/lib/db.ts`, and a shared package loads no Vue, server framework or driver.
- A layering ban (a shared package on a driver, `utils/` on `lib/`, `lib/` on `services/`) now
  lets `import type` through, because a type import is erased before anything runs.
- lint-staged runs Prettier, then `eslint --fix`, then Prettier again on `.ts` and `.vue` files,
  so the brace rule measures the line Prettier laid out, as CI does.

### Fixed

- `larry doctor` names the config file the project actually has when it suggests leaving the
  `base` family, instead of always saying `larry.config.ts`.

## [0.1.0] - 2026-11-02

The first stable release, after eleven pre-releases (0.1.0-beta.0 to 0.1.0-beta.10, published as
`latest` from 2026-09-28 to 2026-10-26).

### Added

- `larry()`, a flat ESLint config built from a family preset: `fullstack`, `api`, `electron`,
  `library`, `spa`, `tauri`, or `base` for anything else. Each family exports its standards blocks,
  and the selectors and banned-import lists they are built from.
- Shared configs for Prettier, Stylelint, commitlint, lint-staged and knip.
- The `larry` CLI: `check` runs the CI gates named in `larry.config.ts`, `init` sets up a project,
  `doctor` explains what is wrong with a setup, and `upgrade` moves an older setup to the current
  one.
- The CI gates, from `audit`, `secrets` and `licenses` to the family-specific ones for the API
  contract, the database, Electron, Tauri and the pipeline. The README lists them all.
- Response schemas, the API and job contracts, and the response-leak and server-error tripwires.
- Every tool and plugin is a dependency pinned to an exact version, so projects don't install
  their own. Node 24 or later.

[Unreleased]: https://github.com/larrydarko1/lint-config/compare/v0.5.0...HEAD
[0.5.0]: https://github.com/larrydarko1/lint-config/compare/v0.4.1...v0.5.0
[0.4.1]: https://github.com/larrydarko1/lint-config/compare/v0.4.0...v0.4.1
[0.4.0]: https://github.com/larrydarko1/lint-config/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/larrydarko1/lint-config/compare/0.2.0...v0.3.0
[0.2.0]: https://github.com/larrydarko1/lint-config/compare/0.1.0...0.2.0
[0.1.0]: https://github.com/larrydarko1/lint-config/releases/tag/0.1.0
