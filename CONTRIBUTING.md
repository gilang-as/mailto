# Contributing

Issues and pull requests are welcome, in English or Indonesian.

1. For anything larger than a small fix, open an issue first so we can agree on the approach.
2. Read [AGENTS.md](AGENTS.md) (Indonesian). It has the code map and the rules that must not break, for people and AI agents alike. The most important ones:
   - An email must never be lost. The copy in Cloudflare is deleted only after the server confirms the same id and size.
   - When in doubt, accept. Mail is rejected only if the server clearly says the address does not exist.
   - Permissions are checked on the server. Hiding a button is not protection.
   - Never edit an existing database migration. Add a new one.
3. The interface has two languages. Write the Indonesian text in the code as `tr("...")` and add the English in `web/src/lib/en.ts`; messages from the server go in
   `SERVER` in the same file. `bun test tests/i18n.test.ts` fails if one is missing. Code comments and commit messages are in Indonesian.
4. Run the checks for the part you changed. They are listed under Development in the [README](README.md#development). `bun run lint` has one known error in `web/src/hooks/use-mobile.ts`.
5. After changing `worker/src/`, run `bun run manual` in `worker/` and commit the result.

Never commit real domains, email addresses, tokens, `.env`, `config.toml` or anything from `data/`. Use `example.com` or `domainku.com`.

By contributing, you agree that your work is released under the [MIT license](LICENSE).
