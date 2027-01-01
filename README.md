<p align="center"><img src="web/public/icons/android-chrome-192x192.png" width="88" alt=""></p>
<h1 align="center">Mailto</h1>
<p align="center">A self-hosted, receive-only inbox for all your domains.<br>Cloudflare receives the mail. Your own server keeps it.</p>
<p align="center">English · <a href="README.id.md">Bahasa Indonesia</a></p>

![Mailto inbox with three domains in the sidebar, a list of emails and an open message](docs/images/screenshots/inbox.png)

Mailto collects email for many domains, across many Cloudflare accounts, into one inbox that runs on your hardware. You do not run a mail server or
open a port. If your server is offline, mail waits in Cloudflare and arrives when it is back.

It **cannot send or reply**. Use it for the addresses you only need to read: `sales@`, `support@`, sign-ups, invoices, side projects.

> The app is available in English and Indonesian. It follows your browser, and you can switch in **My account > Appearance** or on the sign-in page. The detailed guides in
> `docs/` and the server log are in Indonesian, so this README covers the full setup.

## Features

- **Many domains, one inbox.** Group domains by Cloudflare account, and share an address such as `sales@` between people.
- **Accounts like a workplace.** No sign-up. An admin adds a person and their email address is created with them.
- **Three roles.** Super admin, domain admin and user. Everyone reads only the addresses assigned to them.
- **No lost mail.** Cloudflare's copy is deleted only after your server has stored the message in two places.
- **Unknown addresses are rejected** before anything is stored, and there are daily limits to keep usage in check.
- **Two-step verification,** and an optional HTTPS address to read mail from anywhere.
- **Tags and automatic filters.** Each person groups their own mail by sender, address or words. New mail is tagged as it arrives.
- **Spam scoring and block rules.** Remote images stay blocked until you allow them.
- **Guided setup.** Step-by-step Cloudflare instructions inside the app, with animated illustrations and ready-to-paste values.
- English and Indonesian, keyboard shortcuts, light and dark mode in 6 colors, phone layout, installable as an app.

## Screenshots

| Overview | Workspace |
|---|---|
| ![Overview: mail flow status and a 14-day chart](docs/images/screenshots/overview.png) | ![Workspace: accounts, domains, addresses and their readers](docs/images/screenshots/workspace.png) |
| **Map of who reads what** | **People** |
| ![Map linking accounts, domains, addresses and people](docs/images/screenshots/map.png) | ![People with their roles and addresses](docs/images/screenshots/people.png) |
| **Connect a domain** | **Open from the internet** |
| ![Guided steps for connecting a domain](docs/images/screenshots/connect.png) | ![Four steps to give the inbox a public HTTPS address](docs/images/screenshots/internet.png) |
| **Two-step verification** | **Dark theme** |
| ![Setting up two-step verification with a QR code](docs/images/screenshots/two-step.png) | ![Inbox in the dark theme](docs/images/screenshots/dark.png) |

<p align="center">
  <img src="docs/images/screenshots/phone-list.png" width="30%" alt="Email list on a phone">
  <img src="docs/images/screenshots/phone-mail.png" width="30%" alt="Reading an email on a phone">
  <img src="docs/images/screenshots/phone-overview.png" width="30%" alt="Overview on a phone">
</p>

All names, domains and emails shown are made up.

## How it works

![Email flows from senders through Cloudflare Email Routing, a Worker and a Tunnel to your server, which stores it in RustFS and SQLite](docs/images/architecture.png)

```mermaid
flowchart LR
  A["Email arrives"] --> B{"Address<br/>registered?"}
  B -- "no" --> R["Reject"]
  B -- "yes, or server offline" --> C["Copy in R2 and D1"]
  C --> D{"Server<br/>reachable?"}
  D -- "no, retry every minute" --> C
  D -- "yes" --> E["Store in RustFS and SQLite"]
  E --> F["Confirm, then delete the copy"]
```

While your server is offline, Mailto cannot check whether an address exists, so it accepts everything. Mail to unknown addresses is dropped, without notice to
the sender, once the server is back. More diagrams, as images and Mermaid: [docs/diagrams.md](docs/diagrams.md).

| Folder | What it is |
|---|---|
| `worker/` | Cloudflare Worker in TypeScript: limits, blocking, queue, delivery |
| `server/` | Rust server: ingest, accounts and permissions, inbox API, tunnel manager |
| `web/` | React and shadcn/ui interface, embedded in the server binary |
| `tests/` | HTTP tests against the real server |
| `scripts/` | `init.sh` creates random keys, `setup-domains.ts` configures many domains |

## Getting started

You need Docker with Compose, and a Cloudflare account with at least one domain. Cloudflare asks for a payment method to enable R2; limits in the Worker help keep you
within the free allowances, but check your own usage.

### 1. Run the server

```sh
git clone https://github.com/gilang-as/mailto.git && cd mailto
./scripts/init.sh                  # creates .env and config.toml with random keys
docker compose up -d --build       # the first build takes a few minutes
cat data/setup-code.txt            # one-time code for the first admin
```

Open <http://localhost:8788> and create the super admin. This page works only once. On a remote server, forward the port first:
`ssh -N -L 8788:127.0.0.1:8788 user@server`.

### 2. Connect a domain

Click **Connect your first domain**. The app walks you through each step and prepares the values to paste:

| Step | In Cloudflare | How often |
|---|---|---|
| Tunnel | Create a tunnel. Paste its install command into Mailto **instead of running it**. Publish `mail-in.example.com` to `http://127.0.0.1:8787` | Once |
| Account | Create the R2 bucket, D1 database and Worker, and set the `TARGETS` secret | Once per Cloudflare account |
| Domain | Enable Email Routing and send the catch-all to the Worker | Once per domain |

Register your addresses in Mailto before you switch on the catch-all, because mail to unregistered addresses is rejected.
Changing a domain's MX records moves **all** of its mail, so do not do this on a domain that still uses another mail provider.

<details>
<summary>Set up the Worker with Wrangler instead of the dashboard</summary>

```sh
cd worker && bun install
cp wrangler.example.jsonc wrangler.jsonc
bunx wrangler login
bunx wrangler r2 bucket create mailto-pending
bunx wrangler d1 create mailto-queue                # copy database_id into wrangler.jsonc
bunx wrangler d1 migrations apply mailto-queue --remote
bunx wrangler deploy
bunx wrangler secret put TARGETS
```

`TARGETS` is a JSON list, tried from top to bottom. Mailto shows the exact value in the guide:

```json
[{ "url": "https://mail-in.example.com/ingest", "secret": "..." }]
```

If you protect the hostname with Cloudflare Access, add `accessClientId` and `accessClientSecret` to the entry.
For another Cloudflare account, use a second config file and pass `-c wrangler.akun2.jsonc` to every command.

</details>

### 3. Read mail from anywhere (optional)

By default the inbox opens only on the server itself. To give it an HTTPS address, turn on two-step verification in **My account > Security**, then follow
**Open from the internet**. It uses the same tunnel with a second hostname, `inbox.example.com` to `http://127.0.0.1:8788`.
Admins must use two-step verification there, and you can require it for everyone.

## Security

- Passwords are hashed with Argon2. Sessions, invites and account secrets are stored only as hashes.
- Tunnel tokens and two-step secrets are encrypted with a key derived from `config.toml`, so a copy of the database alone does not reveal them.
- Permissions are checked on the server for lists, search, raw messages and attachments.
- HTML email is shown in a sandboxed frame without scripts. Attachments are always downloaded, never opened in the page.
- The ingest port never serves the inbox, and sign-in attempts are limited.
- Email is stored **unencrypted** on your server. Use disk encryption if you need it, and remember that an admin can reassign addresses. Those changes appear in the activity log.

Lost your phone and your recovery codes as the only super admin? Run this on the server:

```sh
docker compose run --rm mailto mailto-server /etc/mailto/config.toml reset-2fa you@example.com
```

Found a vulnerability? See [SECURITY.md](SECURITY.md).

## Maintenance

- **Update:** back up first, then `git pull && docker compose up -d --build`. Update the server before the Worker.
- **Back up:** `data/`, the Docker volume `rustfs_data`, `.env` and `config.toml`. Keep the last two private.
- **Never run `docker compose down -v`.** It deletes every stored email.
- **Limits:** set in `vars` in `worker/wrangler.jsonc`. Defaults are 25 MB per email and 3000 emails per day.

## Development

You need [Bun](https://bun.sh) and Rust. Build the web app first, because it is embedded in the server.

```sh
(cd web && bun install && bun run build && bun run lint)
(cd server && cargo test && cargo build) && bun test tests   # also checks that no translation is missing
(cd worker && bun install && bun test && bun run typecheck)
```

See [CONTRIBUTING.md](CONTRIBUTING.md). Detailed guides, in Indonesian: [install on a server](docs/pasang-di-server.md),
[Cloudflare dashboard](docs/cloudflare-manual.md), [project status](docs/handoff.md).

## License

[MIT](LICENSE)
