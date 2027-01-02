<p align="center"><img src="web/public/icons/android-chrome-192x192.png" width="88" alt=""></p>
<h1 align="center">Mailto</h1>
<p align="center">A self-hosted, receive-only inbox for all your domains.<br>Cloudflare receives the mail. Your own server keeps it.</p>
<p align="center">English · <a href="README.id.md">Bahasa Indonesia</a></p>

![Mailto inbox with three domains in the sidebar, a list of emails and an open message](docs/images/screenshots/inbox.png)

Mailto collects email for many domains, across many Cloudflare accounts, into one inbox that runs on your hardware. You do not run a mail server or
open a port. If your server is offline, mail waits in Cloudflare and arrives when it is back.

It **cannot send or reply**. Use it for the addresses you only need to read: `sales@`, `support@`, sign-ups, invoices, side projects.

> The app is available in English and Indonesian. It follows your browser, and you can switch in **My account > Language & appearance** or on the sign-in page.

## Features

- **Many domains, one inbox.** Group domains by Cloudflare account, and share an address such as `sales@` between people.
- **Accounts like a workplace.** No sign-up. An admin adds a person and their email address is created with them.
- **Three roles.** Super admin, domain admin and user. Everyone reads only the addresses assigned to them.
- **No lost mail.** Cloudflare's copy is deleted only after your server has stored the message in two places.
- **Unknown addresses are rejected** before anything is stored, and there are daily limits to keep usage in check.
- **Groups.** One address such as `tech@` or `cs@`, read by several people. Rename it or change its members at any time.
- **Monitoring for each domain:** received, spam, rejected, delivery time, busy hours, storage, and the state of every part of the mail route.
- **AI access through MCP.** Each person can create keys that let an assistant search and read their own mail, and nothing else.
- **Two-step verification,** required for admins who sign in over the internet.
- **SQLite or PostgreSQL, RustFS or any S3.** Install with Docker or directly on a VM.
- **Tags and automatic filters.** Each person groups their own mail by sender, address or words. Tags can be nested, and new mail is tagged as it arrives.
- **Spam scoring and block rules.** Remote images stay blocked until you allow them.
- **Guided setup.** Step-by-step Cloudflare instructions inside the app, with animated illustrations and Worker code that is ready to paste.
- Email bodies are cleaned, sandboxed and centred. Event invitations, contacts and YouTube or Vimeo links become cards; images, PDF, video, audio and text attachments open in a preview. Download the original, all attachments as a zip, or print to PDF.
- **Details** on every email: SPF, DKIM and DMARC results, the route with delays, all headers with search, and the source.
- An animated face as your avatar ([BoopFace](https://github.com/CX-ArtLab/BoopFace)): generated or made by you, follows the cursor and reacts to what you do. Each reaction can be changed or turned off.
- English and Indonesian, keyboard shortcuts, light and dark mode without color or in 6 colors, phone layout, installable as an app.

## Screenshots

| Overview | Workspace |
|---|---|
| ![Overview: mail flow status and a 14-day chart](docs/images/screenshots/overview.png) | ![Workspace: one card per domain with a chart, spam and storage](docs/images/screenshots/workspace.png) |
| **Monitoring for one domain** | **Groups** |
| ![Charts for received mail, busy hours, security and storage](docs/images/screenshots/detail.png) | ![Shared addresses and their members](docs/images/screenshots/groups.png) |
| **Map of who reads what** | **People** |
| ![Map linking accounts, domains, addresses and people](docs/images/screenshots/map.png) | ![People with their roles and addresses](docs/images/screenshots/people.png) |
| **Guided setup** | **Cloudflare** |
| ![Guided steps for setting up a Cloudflare account](docs/images/screenshots/connect.png) | ![Each Cloudflare account with its tunnel, Worker and domains](docs/images/screenshots/cloudflare.png) |
| **Two-step verification** | **Dark theme** |
| ![Setting up two-step verification with a QR code](docs/images/screenshots/two-step.png) | ![Inbox in the dark theme](docs/images/screenshots/dark.png) |

<p align="center">
  <img src="docs/images/screenshots/phone-list.png" width="30%" alt="Email list on a phone">
  <img src="docs/images/screenshots/phone-mail.png" width="30%" alt="Reading an email on a phone">
  <img src="docs/images/screenshots/phone-overview.png" width="30%" alt="Overview on a phone">
</p>

All names, domains and emails shown are made up.

## How it works

![Email flows from senders through Cloudflare Email Routing, a Worker and a Tunnel to your server, which stores it in RustFS and SQLite by default](docs/images/architecture.png)

```mermaid
flowchart LR
  A["Email arrives"] --> B{"Address<br/>registered?"}
  B -- "no" --> R["Reject"]
  B -- "yes, or server offline" --> C["Copy in R2 and D1"]
  C --> D{"Server<br/>reachable?"}
  D -- "no, retry every minute" --> C
  D -- "yes" --> E["Store the message and its index"]
  E --> F["Confirm, then delete the copy"]
```

While your server is offline, Mailto cannot check whether an address exists, so it accepts everything. Mail to unknown addresses is dropped, without notice to
the sender, once the server is back.

| Folder | What it is |
|---|---|
| `worker/` | Cloudflare Worker in TypeScript: limits, blocking, queue, delivery |
| `server/` | Rust server: ingest, accounts and permissions, inbox API, tunnel manager |
| `web/` | React and shadcn/ui interface, embedded in the server binary |
| `tests/` | HTTP tests against the real server |
| `deploy/docker/`, `install.sh` | The two ways to install a release |
| `scripts/` | `init.sh` creates random keys, `setup-domains.ts` configures many domains |

## Getting started

You need a server and a Cloudflare account with at least one domain. Cloudflare asks for a payment method to enable R2; limits in the Worker help keep you
within the free allowances, but check your own usage.

### 1. Run the server

Pick one. Both options start with SQLite and RustFS, which suits most people.

<details open>
<summary><b>Docker</b></summary>

```sh
mkdir mailto && cd mailto
curl -fsSL https://github.com/gilang-as/mailto/releases/latest/download/mailto-docker.tar.gz | tar xz
sh init.sh                         # creates .env with random keys
docker compose up -d
docker compose exec mailto cat /data/setup-code.txt   # one-time code for the first admin
```

Everything is configured in `.env`:

| You want | Change |
|---|---|
| Bundled PostgreSQL | `COMPOSE_PROFILES=rustfs,postgres`, and uncomment the first `MAILTO_DATABASE_URL` |
| Your own PostgreSQL | `MAILTO_DATABASE_URL=postgres://user:password@host:5432/name?sslmode=require` |
| Your own S3 | Remove `rustfs` from `COMPOSE_PROFILES`, then set `MAILTO_S3_ENDPOINT`, `_REGION`, `_BUCKET`, `_ACCESS_KEY` and `_SECRET_KEY` |

</details>

<details>
<summary><b>Ubuntu or Debian VM, without Docker</b></summary>

```sh
curl -fsSL https://github.com/gilang-as/mailto/releases/latest/download/install.sh | sudo bash
```

Choose a database (SQLite, PostgreSQL on this server, or your own) and a storage (RustFS or your own S3), then confirm. Run the same command again to update.

</details>

<details>
<summary><b>Docker, built from source</b></summary>

```sh
git clone https://github.com/gilang-as/mailto.git && cd mailto
./scripts/init.sh                  # creates .env and config.toml with random keys
docker compose up -d --build       # the first build takes a few minutes
cat data/setup-code.txt
```

</details>

Open <http://localhost:8788> and create the super admin. This page works only once. On a remote server, forward the port first:
`ssh -N -L 8788:127.0.0.1:8788 user@server`.

### 2. Connect Cloudflare

Everything is under **Manage workspace > Cloudflare**, from top to bottom: an account, then the tunnel, Worker and domains inside it.

```
Cloudflare account      set up once, 5 steps
├─ Tunnel               the way to your server
├─ Worker               receives mail and passes it on
└─ Domains              3 steps for each one
```

**First, click Add Cloudflare account.** The guide shows every step with pictures and prepares the values to paste:

1. **Add a tunnel.** Create one in Cloudflare and paste its install command into Mailto **instead of running it**.
2. **Open the route.** Create a VPC Service named `mailto` for that tunnel, host `localhost`, HTTP port `8787`.
3. **Create the storage.** An empty R2 bucket, `mailto-pending`, and an empty D1 database, `mailto-queue`.
4. **Create the Worker.** Name it `mailto-inbound` and add three bindings: `BUCKET`, `DB` and `MAILTO`.
5. **Deploy the Worker.** Paste the code Mailto prepared and add two schedules. Mailto shows when the Worker is connected.

**Then click Add domain** inside that account, and repeat this for every domain:

1. **Add addresses.** Mail to an address that is not in Mailto is rejected, so do this first.
2. **Turn on the domain.** Enable Email Routing and send the catch-all to the Worker. This moves **all** mail of the domain, so do not do it on a domain that still uses another mail provider.
3. **Send a test email.**

The tunnel has **no public address**: the VPC Service is a private route that only your Worker can use. [Workers VPC](https://developers.cloudflare.com/workers-vpc/) is in beta and
free for now. If you prefer a public address, choose **Use a public address instead** in step 2 and publish `mail-in.example.com` to `http://127.0.0.1:8787`. Only mail
delivery answers there, and only with the secret; your inbox does not. One tunnel can then serve several accounts.

<details>
<summary>Set up the Worker with Wrangler instead of the dashboard</summary>

```sh
cd worker && bun install
cp wrangler.example.jsonc wrangler.jsonc
bunx wrangler login
bunx wrangler r2 bucket create mailto-pending
bunx wrangler d1 create mailto-queue                # copy database_id into wrangler.jsonc
bunx wrangler deploy
bunx wrangler secret put TARGETS
```

`TARGETS` is a JSON list, tried from top to bottom. The address and secret are in the code Mailto prepares, on the `BUILT_IN` line:

```json
[{ "url": "https://mail-in.example.com/ingest", "secret": "..." }]
```

For the private route, add the VPC Service as `MAILTO` in `wrangler.jsonc` and use `{ "url": "http://mailto.internal/ingest", "vpc": true, "secret": "..." }`.
If you protect the hostname with Cloudflare Access, add `accessClientId` and `accessClientSecret` to the entry.
For another Cloudflare account, use a second config file and pass `-c wrangler.akun2.jsonc` to every command.

</details>

### 3. Read mail from anywhere (optional)

Turn on two-step verification in **My account > Security**. Then add a second hostname to the same tunnel in Cloudflare: `inbox.example.com` to
`http://127.0.0.1:8788`. That is all. To close it again, remove the hostname.

### 4. Let an AI assistant read your mail (optional)

Create a key in **My account > AI access**. The page shows the address and a ready-made command for Claude Code. Other clients need support for HTTP MCP servers with an
`Authorization` header. Access is read-only, limited to the mail you can read, and can be revoked at any time. Mail the assistant reads is sent to the AI service you use.

## Security

- Passwords are hashed with Argon2. Sessions, invites and account secrets are stored only as hashes.
- Tunnel tokens and two-step secrets are encrypted with a key derived from your S3 secret key, so a copy of the database alone does not reveal them.
- Permissions are checked on the server for lists, search, raw messages and attachments.
- HTML email is shown in a sandboxed frame without scripts. Only images, PDF, video, audio and text can be previewed; other attachments can only be downloaded.
- The ingest port never serves the inbox, and sign-in attempts are limited.
- Email is stored **unencrypted** on your server. Use disk encryption if you need it, and remember that an admin can reassign addresses. Those changes appear in the activity log.

Lost your phone and your recovery codes as the only super admin? Run this on the server:

```sh
docker compose run --rm mailto mailto-server /etc/mailto/config.toml reset-2fa you@example.com   # Docker
sudo mailto reset-2fa you@example.com                                                          # install.sh
```

Found a vulnerability? See [SECURITY.md](SECURITY.md).

## Maintenance

- **Update:** **Manage workspace > Updates** shows your version and whether there is a newer one. In Docker, back up first, then run `docker compose pull && docker compose up -d`. On a VM, press **Update now** there or run `sudo mailto update`: it backs up a local database first, and goes back to the old version if the new one does not start. Update the server before the Worker.
- **Back up:** the database, the stored messages and your settings. With `install.sh`, they are in `/etc/mailto`, `/var/lib/mailto` and `/var/lib/mailto-rustfs`; stop
  `mailto` and `mailto-rustfs` before you copy them. With Docker, keep `.env` and run the commands below. Add `postgres_data` if you use the bundled PostgreSQL, and use
  `pg_dump` for other PostgreSQL servers. New mail waits in Cloudflare meanwhile.

  ```sh
  docker compose stop
  for v in mailto_data rustfs_data; do docker run --rm -v mailto_$v:/v:ro -v "$PWD":/b alpine tar czf /b/$v.tgz -C /v .; done
  docker compose start
  ```
- **Never run `docker compose down -v`.** It deletes every stored email.
- **Limits:** add variables such as `MAX_EMAILS_PER_DAY` to the Worker. Defaults are 25 MB per email and 3000 emails per day.

## Development

You need [Bun](https://bun.sh) and Rust. Build the web app first, because it is embedded in the server.

```sh
(cd web && bun install && bun run build && bun run lint)
(cd server && cargo test && cargo build) && bun test tests   # also checks that no translation is missing
(cd worker && bun install && bun test && bun run typecheck)
```

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE) © 2026-2027 [Gilang Adi S](https://github.com/gilang-as) · [apps.gilang.dev](https://apps.gilang.dev)
