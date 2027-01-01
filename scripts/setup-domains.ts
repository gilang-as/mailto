#!/usr/bin/env bun
// Points the catch-all of many domains to the Worker. Without --apply it only shows the plan.
import { parseArgs } from "node:util";

const { values: opt, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    all: { type: "boolean" },
    apply: { type: "boolean" },
    "replace-mx": { type: "boolean" },
    "replace-catch-all": { type: "boolean" },
    account: { type: "string" },
    worker: { type: "string", default: "mailto-inbound" },
  },
});
const token = process.env.CLOUDFLARE_API_TOKEN;
if (!token || (!opt.all && positionals.length === 0)) {
  console.error(`Pemakaian: CLOUDFLARE_API_TOKEN=... bun scripts/setup-domains.ts <domain...> | --all
  --account <id>        limit to one account
  --worker <name>       default mailto-inbound
  --apply               make the changes (without this it only shows the plan)
  --replace-mx          continue even if the domain uses another mail service
  --replace-catch-all   replace a catch-all that already points somewhere else`);
  process.exit(2);
}

type Zone = { id: string; name: string; account: { name: string } };
type CatchAll = { enabled: boolean; actions: { type: string; value?: string[] }[] };

async function cf<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<{ result: T; pages: number }> {
  const res = await fetch(`https://api.cloudflare.com/client/v4${path}`, {
    method: init.method,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  const json: any = await res.json().catch(() => null);
  if (!json?.success) {
    throw new Error(json?.errors?.map((e: any) => `${e.code} ${e.message}`).join("; ") || `HTTP ${res.status}`);
  }
  return { result: json.result, pages: json.result_info?.total_pages ?? 1 };
}

const zones: Zone[] = [];
for (let page = 1, pages = 1; page <= pages; page++) {
  const account = opt.account ? `&account.id=${encodeURIComponent(opt.account)}` : "";
  const r = await cf<Zone[]>(`/zones?status=active&per_page=50&page=${page}${account}`);
  zones.push(...r.result);
  pages = r.pages;
}

const wanted = new Set(positionals.map((d) => d.toLowerCase()));
const chosen = opt.all ? zones : zones.filter((z) => wanted.has(z.name));
let failed = 0;
for (const name of wanted) {
  if (!zones.some((z) => z.name === name)) {
    console.log(`✗ ${name}: not found, or the token has no access`);
    failed++;
  }
}

for (const zone of chosen) {
  try {
    const { result: mx } = await cf<{ content: string }[]>(`/zones/${zone.id}/dns_records?type=MX&name=${zone.name}&per_page=100`);
    const foreign = mx.map((r) => r.content).filter((c) => !c.toLowerCase().replace(/\.$/, "").endsWith(".mx.cloudflare.net"));
    if (foreign.length && !opt["replace-mx"]) {
      console.log(`- ${zone.name}: SKIPPED, still uses another mail service (${foreign.join(", ")})`);
      continue;
    }
    // Zones that do not use Email Routing yet can answer with an error here.
    const rule = await cf<CatchAll>(`/zones/${zone.id}/email/routing/rules/catch_all`).then((r) => r.result, () => null);
    const action = rule?.enabled ? rule.actions[0] : undefined;
    const ours = action?.type === "worker" && action.value?.[0] === opt.worker;
    if (action && !ours && !opt["replace-catch-all"]) {
      console.log(`- ${zone.name}: SKIPPED, the catch-all is already active (${action.type} ${action.value?.join(", ") ?? ""})`);
      continue;
    }
    if (!opt.apply) {
      console.log(`→ ${zone.name} [${zone.account.name}]: turn on Email Routing, catch-all → ${opt.worker}`);
      continue;
    }
    const { result: routing } = await cf<{ enabled: boolean }>(`/zones/${zone.id}/email/routing`);
    if (!routing.enabled) await cf(`/zones/${zone.id}/email/routing/enable`, { method: "POST", body: {} });
    await cf(`/zones/${zone.id}/email/routing/rules/catch_all`, {
      method: "PUT",
      body: {
        enabled: true,
        name: "mailto",
        matchers: [{ type: "all" }],
        actions: [{ type: "worker", value: [opt.worker] }],
      },
    });
    console.log(`✓ ${zone.name}`);
  } catch (e) {
    failed++;
    console.log(`✗ ${zone.name}: ${(e as Error).message}`);
  }
}
if (!opt.apply) console.log("\nThis is only the plan. Add --apply to make the changes.");
process.exit(failed ? 1 : 0);
