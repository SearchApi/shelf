// Markdown comparison of two sweeps of one project, product by product (matched by
// ASIN). Reads from disk, no requests. Default: the oldest finished sweep against the newest.
//
//   npm run compare -- --project=us-300
//   npm run compare -- --project=us-300 --before=<sweep id> --after=<sweep id> --top=20

import path from "node:path";
import { fileURLToPath } from "node:url";
import { Store } from "../server/store.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, "").split("=")));
const store = new Store({ dataDir: path.join(root, ".data"), projectsFile: path.join(root, "projects.json") });
const top = Number(args.top) || 15;

const projects = (await store.loadProjects()).filter((p) => !args.project || p.id === args.project);
if (!projects.length) {
  console.error(`No project ${args.project || ""}.`);
  process.exit(1);
}

const pct = (n, d) => (d ? `${Math.round((n / d) * 100)}%` : "0%");
const day = (iso) => (iso || "").slice(0, 10);
const money = (v) => (v === null || v === undefined ? "—" : v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const int = (v) => (v === null || v === undefined ? "—" : Math.round(v).toLocaleString("en-US"));
const signed = (v) => (v === null || v === undefined ? "—" : `${v > 0 ? "+" : ""}${v}%`);
// A discount read as a positive number: 30 → "-30%", 0 → "0%", -5 (the price went up) → "+5%".
const drop = (v) => (v === null || v === undefined ? "—" : v > 0 ? `-${v}%` : v < 0 ? `+${-v}%` : "0%");
const short = (s, n = 60) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

for (const p of projects) {
  let c;
  try {
    c = await store.loadCompare(p, args.before || "", args.after || "");
  } catch (e) {
    console.log(`# ${p.name} (${p.id})\n\n${e.message}\n`);
    continue;
  }
  const t = c.totals;
  console.log(`# ${p.name} (${p.id}): ${day(c.before.startedAt)} → ${day(c.after.startedAt)}\n`);
  console.log(`${p.keywords.length} searches on ${p.amazonDomain}, up to ${p.pages} pages each. Before: ${c.before.requests} requests, ${int(t.productsBefore)} organic products. After: ${c.after.requests} requests, ${int(t.productsAfter)}. Prices within ${t.tolerancePct}% count as the same.\n`);
  console.log(`- ${int(t.matched)} products had a price on both dates (${int(t.onlyBefore)} were only on the shelf before, ${int(t.onlyAfter)} only after).`);
  console.log(`- ${int(t.cheaper)} are cheaper (${pct(t.cheaper, t.matched)}), ${int(t.dearer)} dearer (${pct(t.dearer, t.matched)}), ${int(t.same)} the same. Median change ${signed(t.medianChangePct)}; among the cheaper ones the median drop is ${signed(t.medianDropPct)}.`);
  console.log(`- ${int(t.withStrike)} of the matched products show a struck-through price after (${pct(t.withStrike, t.matched)}); ${int(t.strikeNotCheaper)} of those (${pct(t.strikeNotCheaper, t.withStrike)}) are not cheaper than before. Advertised discount, median ${drop(t.medianAdvertisedPct)}; real change against the earlier date, median ${drop(t.medianRealPct)}.`);
  const kindName = { list: "list price (manufacturer's or suggested)", typical: "typical price", was: "was price", other: "other label", none: "no label" };
  const kinds = Object.entries(t.strikeByKind).sort((a, b) => b[1].withStrike - a[1].withStrike);
  if (kinds.length) {
    const labels = (k) => Object.entries(k.labels).sort((a, b) => b[1] - a[1]).map(([l, n]) => `"${l}" ${int(n)}`).join(", ");
    console.log(`- What the struck-through price after says it is: ${kinds.map(([kind, k]) => `${kindName[kind] || kind} ${int(k.withStrike)} (${pct(k.withStrike, t.withStrike)}; ${pct(k.strikeNotCheaper, k.withStrike)} not cheaper; ${labels(k)})`).join("; ")}.`);
  }
  console.log(`- ${int(t.listRaised)} products had their struck-through price raised, or gained one they did not have.`);
  console.log(`- Shelf-wide: struck-through price on ${t.strikeShareBefore}% → ${t.strikeShareAfter}% of products; limited-time deal badge ${t.dealShareBefore}% → ${t.dealShareAfter}%; coupon ${t.couponShareBefore}% → ${t.couponShareAfter}%; ads ${t.sponsoredShareBefore}% → ${t.sponsoredShareAfter}% of ${int(t.rowsBefore)} → ${int(t.rowsAfter)} listings.`);
  console.log(`- In ${t.firstChanged} of ${t.searches} searches the first organic listing changed; the biggest seller changed in ${t.topChanged}.\n`);

  if (c.groups.length > 1 || c.groups[0]?.group) {
    console.log(`## Groups\n`);
    console.log("| group | matched | cheaper | dearer | median change | struck-through after | of which not cheaper |");
    console.log("|---|---|---|---|---|---|---|");
    for (const g of c.groups) console.log(`| ${g.group || "(no group)"} | ${int(g.matched)} | ${pct(g.cheaper, g.matched)} | ${pct(g.dearer, g.matched)} | ${signed(g.medianChangePct)} | ${int(g.withStrike)} | ${pct(g.strikeNotCheaper, g.withStrike)} |`);
    console.log("");
  }

  const drops = c.rows.filter((r) => r.verdict === "cheaper").slice(0, top);
  console.log(`## Biggest real drops\n`);
  console.log("| product | before | after | change | struck-through after | bought / month |");
  console.log("|---|---|---|---|---|---|");
  for (const r of drops) console.log(`| ${short(r.title, 56)} | ${money(r.priceBefore)} | ${money(r.priceAfter)} | ${signed(r.changePct)} | ${r.advertisedPct === null ? "—" : `${money(r.originalAfter)} (-${r.advertisedPct}%)`} | ${r.salesAfter === null ? "—" : int(r.salesAfter) + "+"} |`);

  const fake = c.rows.filter((r) => r.strikeNotCheaper).sort((a, b) => b.advertisedPct - a.advertisedPct).slice(0, top);
  console.log(`\n## Biggest advertised discounts that are not a lower price than before\n`);
  console.log("| product | before | after | change | struck-through after | label | advertised |");
  console.log("|---|---|---|---|---|---|---|");
  for (const r of fake) console.log(`| ${short(r.title, 56)} | ${money(r.priceBefore)} | ${money(r.priceAfter)} | ${signed(r.changePct)} | ${money(r.originalAfter)} | ${r.strikeLabelAfter || "—"} | -${r.advertisedPct}% |`);

  const raised = c.rows.filter((r) => r.listRaised).sort((a, b) => (b.originalAfter - (b.originalBefore ?? b.priceBefore)) - (a.originalAfter - (a.originalBefore ?? a.priceBefore))).slice(0, top);
  console.log(`\n## Struck-through price raised, or new\n`);
  console.log("| product | price before | struck-through before | price after | struck-through after |");
  console.log("|---|---|---|---|---|");
  for (const r of raised) console.log(`| ${short(r.title, 56)} | ${money(r.priceBefore)} | ${money(r.originalBefore)} | ${money(r.priceAfter)} | ${money(r.originalAfter)} |`);

  console.log(`\nTwo dates, two prices. A product that is cheaper here was cheaper on ${day(c.after.startedAt)} than on ${day(c.before.startedAt)}, for this delivery location, in Amazon's default order; it says nothing about the days in between. The struck-through price is Amazon's number, under Amazon's label (a list price never had to be charged), and the sales number is a floor for the past month, not for the sale day.\n`);
}
