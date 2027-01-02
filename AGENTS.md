# Guide for agents

Mailto is a **receive-only** inbox: Cloudflare Email Routing → Worker → R2 + D1 (temporary) → Tunnel → Rust server →
RustFS + SQLite. The full picture and the installation steps are in [README.md](README.md), with an Indonesian version in
[README.id.md](README.id.md). When the way people use Mailto changes, update both.

## Start here

1. Read this file to the end.
2. Read `docs/handoff.md` if it exists (Indonesian): what is done, what comes next, and the decisions already made.
3. Read `HANDOFF.local.md` if it exists: the state of the live installation and who is working on what.
   Neither this file nor the guides in `docs/` are in git (only `docs/images/` is). They exist only in the main checkout, so read and edit them there.
   From a worktree: `cd "$(git rev-parse --path-format=absolute --git-common-dir)/.."`.
4. Run `git status` and `git log --oneline -10`. If they disagree with the handoff notes, trust the code and git, then
   correct the notes.

## Rules

- **Answer the project owner in Indonesian**, briefly and without unnecessary jargon. The guides in `docs/` are also
  Indonesian. Everything in git is in English: code, comments, logs, tests, scripts, and workflows. The only exceptions are `README.id.md`, the Indonesian
  dictionary `web/src/lib/id.ts`, and the Indonesian prompts in `install.sh`.
- **Commit messages are in English**, and never credit an AI tool: no `Co-Authored-By` or "Generated with" lines.
- **Secrets never go into git, logs, or answers:** `.env`, `config.toml`, `data/`, `worker/wrangler.jsonc`,
  `worker/wrangler.akun*.jsonc`, `worker/targets*.json`, `HANDOFF.local.md`. Real domains, email addresses, and account IDs must not
  appear in tracked files either; use `domainku.com`. This repo is public.
- **Ask first** before: pushing, deploying the Worker, `wrangler secret put`, D1 `--remote` migrations, changing DNS or Email Routing,
  reinstalling the live container, and deleting any data. Permission for one action does not carry over to the next.
- **Never** run `docker compose down -v`. It deletes every email.
- Do not test with the live `data/` or RustFS. Create another `config.toml` with its own ports, `data_dir`, and bucket.
- Stop only the processes and containers you started yourself.

## Code map

| File | Contents |
|---|---|
| `worker/src/index.ts` | Entry point: email and cron handlers |
| `worker/src/relay.ts` | All Worker logic: limits, blocking, address checks, queue, delivery, deletion after the ACK, and the D1 tables (`SCHEMA`) |
| `worker/manual/worker.js` | Build output, do not edit by hand. Mailto fills `BUILT_IN` with the address and secret when it is copied (`web/src/lib/cloudflare.ts`) |
| `server/src/main.rs` | Startup order: database, ports, S3, tunnels, setup code |
| `server/src/ingest.rs` | Port 8787, where the tunnel points: `/ingest`, `/check`, `/health` |
| `server/src/ui.rs` | Port 8788: inbox API, web files, Host check, login, and admin |
| `server/src/account.rs` | Routes for the wizard, login, invitations, passwords, addresses, `/api/admin/*` (`admin()` for both admin roles, `owner()` for the super admin only) |
| `server/src/users.rs` | Schema versions 2 and 3, roles, and every query for users, sessions, domains, addresses, and activity |
| `server/src/sql.rs` | One layer over SQLite and PostgreSQL: parameters, rows, transactions, reconnecting |
| `server/src/postgres.sql`, `import.rs` | The full PostgreSQL schema, and `import-sqlite` for moving to it |
| `server/src/stats.rs` | Schema version 8, per-domain monitoring figures, groups, rejected email |
| `server/src/mcp.rs` | `/mcp` for AI (read only) and its keys at `/api/keys` |
| `server/src/db.rs` | SQLite migrations, email, search, block rules |
| `server/src/update.rs` | The running version, the check for a newer release, and the request file behind the update button. The server cannot update itself: systemd does it as root (`mailto-update` in `install.sh`) |
| `server/src/totp.rs` | Schema version 6, two-step verification, backup codes, and the `reset-2fa` command |
| `server/src/tags.rs` | Schema versions 7 and 8, nested tags and automatic filters owned by each person |
| `server/src/auth.rs` | argon2, tokens, login rate limiting |
| `server/src/connections.rs` | Schema versions 4 and 5, tunnels and Cloudflare accounts from the UI, token encryption, import from `config.toml`, Overview figures |
| `server/src/tunnel.rs` | One `cloudflared` process per tunnel; can be added, replaced, and stopped while running |
| `server/src/{mail,spam,store,config}.rs` | Email parsing, spam score, S3, `config.toml` and the `MAILTO_*` variables |
| `install.sh` | VM installation with systemd. Its packages come from the `packages` target in `Dockerfile` |
| `deploy/docker/` | Compose for users, all through `.env`. The `compose.yml` in the root folder builds from source |
| `.github/workflows/release.yml` | Packages and images, only when a `v*` tag is pushed |
| `web/src/root.tsx` | Chooses between the wizard, login, invitation page, and inbox |
| `web/src/App.tsx` | The inbox |
| `web/src/components/settings.tsx`, `settings-*.tsx` | Manage workspace (Overview, People, Block rules, and others) and My account (Profile, Security, Language & appearance). The list of sections and their roles is in `web/src/lib/sections.ts` |
| `web/src/components/two-step.tsx` | Two-step verification in My account > Security and on the login page |
| `web/src/components/workspace.tsx`, `workspace-map.tsx`, `workspace-detail.tsx` | Cards per domain, the Map, and monitoring for one domain |
| `web/src/components/charts.tsx` | Bar charts, with details on touch, by keyboard, and as a table |
| `web/src/components/settings-cloudflare.tsx`, `settings-groups.tsx`, `settings-ai.tsx` | Cloudflare (each account with its tunnel, Worker, and domains), Groups, AI access |
| `web/src/components/workspace-dialogs.tsx`, `person-form.tsx`, `address-form.tsx`, `connection-forms.tsx` | All dialogs. Open them from anywhere with `useWorkspace().open()` |
| `web/src/components/connect-domain.tsx` | Adding a Cloudflare account or a domain, and which guide to show |
| `web/src/components/app-sidebar.tsx`, `command-palette.tsx` | The menus (inbox and manage) and the ⌘K search |
| `web/src/components/settings-tags.tsx`, `tag.tsx` | Tags and automatic filters in My account |
| `web/src/components/site-header.tsx`, `status-menu.tsx` | One search for everything, and the Status button (super admin) |
| `web/src/hooks/use-workspace.ts`, `use-route.ts` | Shared data for the manage pages, and the page address after `#` |
| `web/src/lib/health.ts` | The "Needs your attention" rules and problem messages in plain language |
| `web/src/components/account-guide.tsx`, `domain-guide.tsx`, `step-guide.tsx`, `guide-scene.tsx` | The 5 steps for an account, the 3 steps for a domain, the step page they share, and the animated illustrations |
| `docs/images/` | Diagrams and screenshots for the README. The data in them is made up |
| `tests/` | Tests for accounts, roles, two-step verification, and connections over HTTP, with a real server and a fake `cloudflared` |
| `web/src/components/message-view.tsx`, `message-details.tsx`, `message-cards.tsx`, `attachments.tsx` | The page for one email: invitation, contact, and video cards, attachment previews, and the Details dialog |
| `web/src/components/email-frame.tsx`, `web/src/lib/email-html.ts` | The HTML email body: cleaned, with its own CSP, in an iframe without scripts, centred, and scaled down when wide |
| `web/src/lib/{invite,headers,zip,attachments}.ts` | Reads invitations, contacts, and headers, creates ZIP files, and lists the attachment types that may be shown. Tests are in `tests/reader.test.ts` |
| `web/src/lib/face.ts`, `web/src/components/face.tsx`, `face-editor.tsx`, `web/src/hooks/use-reactions.ts` | The face (`boopface` package): options, display, editor, and the events it reacts to through `feel()` |
| `web/src/components/settings-updates.tsx` | The Updates page: a button on a VM, commands for Docker |
| `web/src/components/credits.tsx`, `settings-about.tsx` | Copyright and links on the sign-in and settings pages, and My account > About Mailto |
| `web/src/lib/i18n.ts`, `id.ts` | Two languages: `tr()`, `fromServer()`, and the Indonesian dictionary |
| `web/src/lib/api.ts` | Every API call and its types |
| `web/src/components/ui/` | shadcn/ui components |

## What must not break

1. **Email is never lost.** The Worker deletes from R2 and D1 only after a 200 answer with exactly the same `id` and `size`. The server gives
   that answer only after both RustFS **and** the database have stored the email. The only exception: unknown addresses, which are ACKed and then discarded.
2. **When in doubt, accept.** The Worker rejects with `Address not found` only if the server clearly answers `known: false`. If the server is down,
   times out, or answers strangely, the email goes into the queue. Until an admin has been created, every address is accepted.
3. **Redelivery is safe.** The pair `(source, id)` is unique; the same ID with a different size is answered with 409.
4. **The email delivery address never shows the inbox.** The ingest port and the UI port are separate, with different addresses. The inbox answers on
   any address, but requests through Cloudflare (`cf-connecting-ip`) must use HTTPS and their admins must use two-step verification (`guard` and `require_user` in `ui.rs`).
5. **Permissions are checked on the server.** A user sees only email whose address is in `address_users`, including in
   search, `.eml` files, and attachments. Hiding a button in the UI is not protection.
6. **The super admin wizard runs only once.** There is no sign-up; accounts are created only by an admin.
7. **A domain admin cannot reach outside their domains.** Every change goes through `can_manage` and `check_input` in `users.rs`, inside the
   same transaction. They must not reset a user who also has access in another domain.
8. **The database stores only hashes** of session tokens, invitations, and account secrets. Tunnel tokens and two-step secrets are encrypted (`Vault`). A two-step
   secret is returned only once, during setup; a tunnel token never is.
9. **The update request carries nothing.** Root never reads what the server wrote, and it only installs the latest official release. An update never restores an old database, because mail may have arrived.
10. **AI keys are read only** and follow their owner's permissions. A key stops working when an admin resets the password or the account is disabled.
11. **Two databases, one behaviour.** Every query goes through `sql.rs` and passes the tests on both SQLite and PostgreSQL.

### The contract between the Worker and the server

The two sides are deployed separately, so changes must stay compatible with the older version. Install the server first, then the Worker.

- `POST /check`, body `{"to"}` → `{"ok": true, "known": bool}`. Every minute the Worker also sends `{"ping": true}` without `to`, so Mailto knows it is connected
- `POST /ingest`, the body is the `.eml`, header `x-mail-meta` (percent-encoded JSON: `id`, `from`, `to`, `received_at`, `size`,
  `rules_version`) → `{"ok": true, "id", "size", "rules"?}`. `rules` carries changes to the block list.
- Both use `Authorization: Bearer <secret>`. The secret determines the `sources` row in the database, usually one per Cloudflare account.

### Text and interface

The UI has two languages. Write the English text in the code with `tr("Delete {0}?", name)`, then add the Indonesian in `web/src/lib/id.ts`. Messages from the server are in
English and are translated in the web app through `SERVER` in the same file, which also translates Indonesian notes stored by older versions. `tests/i18n.test.ts` fails if
anything is missing. Do not compare the result of `tr()` with a fixed text.

The project owner wants a UI that non-technical people understand:

- Use everyday words: "jalur masuk", not tunnel; "orang", not user. Use Cloudflare terms only when people have to find them in its dashboard.
- Every problem says what it means for their email and has a button that leads to the fix. Raw messages go under "Detail teknis" (technical details).
- A state is always an icon **and** text, never colour alone.

## Commands

| Part | Check |
|---|---|
| Worker | `cd worker && bun install && bun test && bun run typecheck` |
| Web | `cd web && bun install && bun run build && bun run lint` |
| Server | `cd server && cargo test` |
| Accounts, roles, connections | `cd server && cargo build && cd .. && bun test tests` |
| Accounts, roles, connections on PostgreSQL | the same, with `MAILTO_TEST_POSTGRES=postgres://...` pointing to a test database (also for `cargo test`) |
| Translations | `bun test tests/i18n.test.ts` |
| Everything | `docker compose build` (only builds the image, does not install it) |
| VM packages | `docker build --target packages --output packages .`, then try `install.sh --from packages` in a container with systemd |

- Build the web app before the server. `web/dist` is embedded in the binary, so the server does not compile without that folder.
- For the web app use `build`, not `typecheck`: the `typecheck` script does not check project references.
- `lint` has one old error in `web/src/hooks/use-mobile.ts`. Everything else must be clean.
- After changing `worker/src/`, run `bun run manual` and commit the result.
- The Cloudflare steps live in `account-guide.tsx` and `domain-guide.tsx`, in section 2 of both READMEs, and in `docs/cloudflare-manual.md` if you have it. Change them together.
- Wrangler: `bunx wrangler`. For any account other than the main one, **always** add `-c wrangler.akunN.jsonc`.

## Changing the schema

- SQLite: add an `if version < 9` block in `db.rs` with `PRAGMA user_version = 9`. Do not change existing migrations,
  because they have already run on real installations. Back up `data/` before installing.
- PostgreSQL: update `postgres.sql` for new installations, add a migration for existing ones, and update the table list in `import.rs`.
- D1: `SCHEMA` in `worker/src/relay.ts` only creates missing tables. A new column in an existing table needs an `ALTER TABLE` that is safe to run repeatedly.

## Working with other agents

- One task, one branch, one worktree: `git worktree add ../mailto-<task> -b <task>`. Do not edit the same checkout at the same time.
- Before you start, record the task and the files you will touch in the "Sedang dikerjakan" (in progress) table in `HANDOFF.local.md`. If another agent
  already has the same files, pick another task or ask the project owner.
- Only one agent at a time for: the SQLite or D1 schema, the contract between the Worker and the server, `Cargo.lock`/`bun.lock`, and anything that
  touches the live installation.
- Do not discard or overwrite changes that are not yours.

## Before you finish or stop midway

1. Run the checks for the part you changed. If something fails or was not tried, say so plainly.
2. Update `docs/handoff.md` in the main checkout (status and decisions), and the READMEs if usage changed.
3. In `HANDOFF.local.md`, remove your row from "Sedang dikerjakan", update the installation state if it changed, and fill in the handoff
   note if the work is unfinished.
4. Check `git diff --staged` for secrets and personal data before committing.
