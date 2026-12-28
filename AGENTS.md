# Game's Up!: Agent Instructions

Game's Up! is a friends-first game-discovery PWA: people sign in with Discord, keep a game library, see which friends share their games, and send calls to play that a Discord bot delivers as DMs and server posts. It is a web-only npm-workspaces monorepo (React web app, Express API, shared contracts package) deployed with Docker Compose to a self-hosted server, and it builds on devkit for the local development stack.

## Standards

This repo follows the shared standards at https://github.com/Dynamic-Solutions-Canada/app-standards. Read the index for this stack, https://github.com/Dynamic-Solutions-Canada/app-standards/blob/main/stacks/web.md, then the topic file for the area you are changing. Where this file differs from the standards, this file wins and says why.

## Architecture

- `apps/web` is the PWA and the only client. It is the source of truth for the user experience.
- `apps/api` is the Express API and the Discord bot. Product rules for discovery, friends and calls to play live here, explicitly, not in frontend-only logic.
- `apps/api/prisma` owns the PostgreSQL schema and migrations.
- `packages/shared` holds every HTTP contract (Zod schemas and types), used by both the API and the web app. Request and response shapes are never duplicated.
- Layers, data flow, the play-intent model and the Discord DM lifecycle are in [ARCHITECTURE.md](ARCHITECTURE.md).

Nested `AGENTS.md` files hold area rules. List them with `git ls-files '*AGENTS.md'` and read the ones for the folders you touch.

## Behaviour

- Discovery is friends-first by default. Do not make profiles fully public.
- A play intent targets a selected subset of one to five games. Keep clients and shared contracts aligned with that limit.
- Title-only play-intent edits are quiet changes. Do not re-notify recipients unless the audience, timing, or other substantive call-to-play details changed.
- There is no user-to-user chat; do not add it unless the task explicitly calls for it. Automated Discord notifications and call-to-play DMs are established product surfaces.
- Setup follows one order everywhere: sign in, servers (Network), games (Library), friends, Discover, then calls to play. The app's tabs, the Quick Start checklist, the getting-started guide's steps and the Game's Up! post's buttons all use it; change them together.

## Conventions and gotchas

- TypeScript everywhere, with strict typing intact.
- ASCII in source unless a file already needs Unicode, so generated and copied text stays predictable.
- Every non-trivial module opens with a short JSDoc header saying what it owns and any non-obvious invariants (cooldowns, retention windows, dedup keys, locking).
- If a route starts mixing transport, validation and business rules, split it; route handlers stay thin.
- When the Prisma schema changes, keep the shared contracts and the seed and placeholder data aligned in the same change.
- Root `typescript` is aliased to `@typescript/typescript6` (the TS 6 JS API that typescript-eslint and tsup's dts build need), while `@typescript/native` supplies the TypeScript 7 `tsc` that every build and typecheck script runs. Do not change `typescript` to a plain `^7` range until TS 7.1+ ships a programmatic API and the tooling supports it.
- `.npmrc` sets `engine-strict`, so npm on a host with another Node version fails with `notsup`. Run npm through devkit's pinned toolchain: `npx devkit run npm <args>`.
- A CLI dependency the development container needs goes in `docker/dev/Dockerfile`.
- The `effect` and `mysql2` entries under `overrides` in the root `package.json` replace the vulnerable versions that Prisma 7.10.1 pins exactly (GHSA-7589-6fvf-x4pw, GHSA-f763-mv98-7rv9). When bumping Prisma, remove each one its new version no longer needs. To change an override, run `npm update <package>` afterwards, because `npm install` keeps the locked version.
- The `glob` override under `workbox-build` and the `domutils` one under `htmlparser2` replace vulnerable versions in build tools (GHSA-g3hv-75wg-m249, GHSA-c859-jr93-m5j4, GHSA-42h4-gpjh-8xhf, GHSA-qx47-vpjg-465w, GHSA-pvqx-4ghw-x6gp). Remove each once `workbox-build` or `htmlparser2` allows the fixed version itself. Never override `minimatch` under `glob` 11 instead: it then matches no files, and the build still passes with almost nothing cached for offline use. After changing anything under `vite-plugin-pwa`, check that the build's `precache` line still lists every built file (55 on 2026-12-27), not 1.
- npm 11 runs a package's install scripts only when `allowScripts` in the root `package.json` approves that exact version. Prisma and esbuild need theirs (Prisma's fetch the engines migrations use), and lefthook's is denied because `dev:postprepare` installs the hooks. After bumping one of those packages, run `npx devkit run npm install-scripts ls` and approve the new version, or the image builds without its engines.

## Shared helpers (do not duplicate)

- Error messages from API responses: `extractErrorMessage` from `@game-is-up/shared`.
- Call-to-play notes: `normalizePlayIntentNote` and `maximumPlayIntentNoteLength` from `@game-is-up/shared`, applied wherever a note is saved (web API write and the Discord composer).
- How a call repeats: `repeatDays`, `resolveRepeatPick`, `describeRepeat` and `describeRepeatCadence` from `@game-is-up/shared`. Never work out or word a schedule anywhere else.
- Helpers owned by one workspace are listed in that workspace's `AGENTS.md`.

## Commands

The development stack is devkit-managed Docker Compose; setup is in [docs/development.md](docs/development.md).

| Command                                                          | Proves                                                                                                                                                                          | Does not prove                                                                                  |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `npm run validate`                                               | Formatting (`npm run format` fixes it), lint, typecheck of every workspace, all unit tests, and a valid Prisma schema. Run it before finishing a task; CI runs the same script. | That the app builds for production or runs                                                      |
| `npm test`                                                       | Every unit test (`*.test.ts` under `apps/`, `packages/` and `scripts/`) passes                                                                                                  | The database tests, which are `test:integration`                                                |
| `npm run test:integration`                                       | The `*.integration.test.ts` database tests pass against `DATABASE_URL`, which must name a disposable `*_test` database; CI runs them on every push and pull request             | Anything without a database: with none they fail, they never skip                               |
| `npm run typecheck --workspace @game-is-up/<shared, api or web>` | One workspace typechecks; the quick check while working in it                                                                                                                   | Anything about the other workspaces (`shared` must be built for `api` and `web` to see changes) |
| `npm run db:validate`                                            | The Prisma schema is valid                                                                                                                                                      | That migrations apply                                                                           |
| `npm run build`                                                  | The production build of all three workspaces succeeds                                                                                                                           | Runtime behaviour                                                                               |
| `npm run dev`                                                    | The full stack starts locally                                                                                                                                                   | Production configuration                                                                        |

Deployment goes through the `deploy` skill only; it runs `npm run deploy:prod`, which deploys only a clean, pushed `main`.

## Guidance map

| Guide, doc, or skill                                                 | Read or use when                                                         | Governs                            |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------ | ---------------------------------- |
| [ARCHITECTURE.md](ARCHITECTURE.md)                                   | Changing structure, data flow, or Discord DM behaviour                   | Whole repo                         |
| [.agents/guides/ui-conventions.md](.agents/guides/ui-conventions.md) | Building or changing any UI                                              | `apps/web/src/**`                  |
| [docs/development.md](docs/development.md)                           | Setting up, running, testing, or adding a script or environment variable | Developer workflow                 |
| [docs/deployment.md](docs/deployment.md)                             | Changing the production stack, the deploy script, or what data is stored | Production, data handling          |
| [docs/behaviour.md](docs/behaviour.md)                               | Changing user-visible behaviour                                          | Product behaviour                  |
| `commit` skill (shared, user level)                                  | Asked to commit                                                          | Commits                            |
| `deploy` skill                                                       | Asked to deploy                                                          | Commit, push and production deploy |
| `audit-docs` skill                                                   | Asked to check or sync documentation                                     | All docs and agent files           |
| [scripts/hooks/README.md](scripts/hooks/README.md)                   | An agent hook blocks an edit                                             | `.claude/settings.json` hooks      |

## Keeping docs current

| What changed                                                                                                                             | Update                                                                                                                                                                                                      |
| ---------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Structure, data flow, Discord DM lifecycle                                                                                               | `ARCHITECTURE.md`                                                                                                                                                                                           |
| Setup, scripts, environment variables                                                                                                    | `docs/development.md` and the env examples                                                                                                                                                                  |
| Production stack, deploy script, stored data or retention                                                                                | `docs/deployment.md`                                                                                                                                                                                        |
| User-visible behaviour                                                                                                                   | `docs/behaviour.md`, and the README's Features if it is a headline feature                                                                                                                                  |
| Anything the guides show or describe (a page's layout, headings, filters or button labels, a tab, a setup step, a bot message or button) | The guides in the same change: `/getting-started` and `/server-setup` text, their app and Discord mockups, the guide call-card samples, and the Quick Start checklist. See "Guides" in `apps/web/AGENTS.md` |
| A UI pattern or shared web component                                                                                                     | `.agents/guides/ui-conventions.md`                                                                                                                                                                          |
| Area rules for the web app or the API (Prisma included)                                                                                  | That workspace's `AGENTS.md`                                                                                                                                                                                |
| A shared helper added or replaced                                                                                                        | The owning workspace's `AGENTS.md` ("Shared helpers" above for `packages/shared`)                                                                                                                           |
| A workflow an agent repeats                                                                                                              | `.agents/skills/`                                                                                                                                                                                           |
| A devkit version bump                                                                                                                    | Run `npm exec devkit-init` and commit what it regenerates                                                                                                                                                   |
