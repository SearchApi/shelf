// Markdown summary of the latest sweep (or one by id). Reads from disk, no requests.
//
//   npm run report
//   npm run report -- --project=us-300 --sweep=<id> --top=20

import path from "node:path";
import { fileURLToPath } from "node:url";
import { Store } from "../server/store.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, "").split("=")));
const store = new Store({ dataDir: path.join(root, ".data"), projectsFile: path.join(root, "projects.json") });
const top = Number(args.top) || 15;

let projects = await store.loadProjects();
if (args.project) projects = projects.filter((p) => p.id === args.project);

const pct = (n, d) => (d ? `${Math.round((n / d) * 100)}%` : "0%");
const day = (iso) => (iso || "").slice(0, 10);
const money = (v) => (v === null || v === undefined ? "—" : v.toLocaleString("en-US", { maximumFractionDigits: 2 }));
const int = (v) => (v === null || v === undefined ? "—" : Math.round(v).toLocaleString("en-US"));
const short = (s, n = 60) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

for (const p of projects) {
  console.log(`# ${p.name} (${p.id})\n`);
  const sweeps = await store.listSweeps(p.id);
  const id = args.sweep || sweeps[0]?.id;
  if (!id) {
    console.log("No sweeps yet.\n");
    continue;
  }
  const s = await store.loadSweep(p, id);
  const m = s.manifest;
  const t = s.totals;
  console.log(`${p.keywords.length} keywords on ${p.amazonDomain}, up to ${p.pages} pages each · sweep ${day(m.startedAt)} · ${m.status}${m.error ? ` (${m.error})` : ""}\n`);
  console.log(`- ${int(t.organicProducts)} unique organic products (${int(t.products)} with sponsored-only listings) across ${t.keywords} keywords after ${s.requests} requests; ${int(t.inMoreThanOneKeyword)} appear under more than one keyword.`);
  console.log(`- ${int(t.rows)} listings read; ${int(t.sponsoredRows)} sponsored (${pct(t.sponsoredRows, t.rows)}).`);
  console.log(`- ${int(t.withSales)} of the organic products (${pct(t.withSales, t.organicProducts)}) carry a "bought in past month" number. Added up as floors: ${int(t.salesFloor)} units a month, at least.`);
  console.log(`- Page depth (by the page a product was first seen on): ${s.pageDepth.map((d) => `page ${d.page} ${d.share ?? 0}% of the floor (${int(d.products)} products)`).join(" · ")}.`);
  console.log(`- The first organic listing is the biggest seller in ${t.firstIsTop} of ${t.keywords} keywords and the cheapest in ${t.firstIsCheapest}.`);
  console.log(`- ${int(t.withDiscount)} products (${pct(t.withDiscount, t.organicProducts)}) show a struck-through "list" price; ${int(t.overallPick)} carry the Overall Pick badge.\n`);

  if (s.groups.length > 1 || s.groups[0]?.group) {
    console.log(`## Groups\n`);
    console.log("| group | keywords | products | with a sales number | sales floor / month | median price | sponsored share |");
    console.log("|---|---|---|---|---|---|---|");
    for (const g of s.groups) console.log(`| ${g.group || "(no group)"} | ${g.keywords} | ${int(g.products)} | ${pct(g.withSales, g.products)} | ${int(g.salesFloor)} | ${money(g.medianPrice)} | ${pct(g.sponsoredRows, g.rows)} |`);
    console.log("");
  }

  const concentrated = s.keywords.filter((k) => k.topShare !== null).sort((a, b) => b.topShare - a.topShare).slice(0, top);
  console.log(`## Most concentrated keywords (share of the keyword's sales floor held by one product)\n`);
  console.log("| keyword | products | sales floor | top product | top share | #1 on the page is top? |");
  console.log("|---|---|---|---|---|---|");
  for (const k of concentrated) console.log(`| ${k.q} | ${k.products} | ${int(k.salesFloor)} | ${short(k.topTitle, 50)} | ${k.topShare}% | ${k.firstIsTop ? "yes" : "no"} |`);

  const best = s.organic.filter((x) => x.salesFloor !== null).sort((a, b) => b.salesFloor - a.salesFloor || (b.reviews || 0) - (a.reviews || 0)).slice(0, top);
  console.log(`\n## Top ${best.length} products by the sales number Amazon shows\n`);
  console.log("| product | bought / month (floor) | price | rating | reviews | best rank | keywords |");
  console.log("|---|---|---|---|---|---|---|");
  for (const x of best) console.log(`| ${short(x.title, 60)} | ${int(x.salesFloor)} | ${x.priceText || money(x.price)} | ${x.rating ?? "—"} | ${int(x.reviews)} | ${x.bestRank} | ${new Set(x.appearances.map((a) => a.keyword)).size} |`);
  console.log("\nRead these as observations with a date. \"10K+\" is a floor Amazon rounds down; a product without the number is not a product without sales.\n");
}
