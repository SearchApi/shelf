import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { num, parseSales, normalizeProduct, aggregate, compare, toCsv, median, slug, priceKind } from "../server/shelf.mjs";
import { buildParams, Usage } from "../server/searchapi.mjs";
import { Store, validateProject } from "../server/store.mjs";
import { runSweep, planSweep, shouldContinue } from "../server/sweeper.mjs";

const item = (asin, extra = {}) => ({ position: 1, asin, title: `Product ${asin}`, link: `https://www.amazon.com/dp/${asin}`, rating: 4.5, reviews: 100, price: "$12.99", extracted_price: 12.99, ...extra });
const response = (rows, next = true) => ({ search_metadata: { id: "s" }, search_parameters: { engine: "amazon_search" }, organic_results: rows, pagination: next ? { current: 1, next: "https://www.amazon.com/s?page=2" } : { current: 1 } });

test("num reads prices and counts in both decimal conventions and never invents a value", () => {
  assert.equal(num("$1,799.00"), 1799);
  assert.equal(num("R$ 170,90"), 170.9);
  assert.equal(num("1.234,5"), 1234.5);
  assert.equal(num("45555"), 45555);
  assert.equal(num(""), null);
  assert.equal(num(null), null);
  assert.equal(num(true), null);
  assert.equal(num("4.6"), 4.6);
});

test("parseSales keeps the floor and separates badges from sales numbers", () => {
  assert.deepEqual(parseSales("10K+ bought in past month", 10000), { floor: 10000, badge: "" });
  assert.deepEqual(parseSales("10K+ bought in past month", undefined), { floor: 10000, badge: "" });
  assert.deepEqual(parseSales("500+ bought in past month", null), { floor: 500, badge: "" });
  assert.deepEqual(parseSales("Mais de 3 mil compras no mês passado", "3000"), { floor: 3000, badge: "" });
  assert.deepEqual(parseSales("Mais de 50 compras no mês passado", undefined), { floor: 50, badge: "" });
  assert.deepEqual(parseSales("Top Reviewed for Battery life", undefined), { floor: null, badge: "Top Reviewed for Battery life" });
  assert.deepEqual(parseSales("", undefined), { floor: null, badge: "" });
});

test("normalizeProduct coerces strings, derives the discount and the rank", () => {
  const p = normalizeProduct(item("B1", { position: "3", rating: "4.6", reviews: "3", price: "R$ 170,90", extracted_price: "170.9", original_price: "R$ 199,90", extracted_original_price: "199.9", is_sponsored: "True", recent_sales: "Mais de 500 compras no mês passado", extracted_recent_sales: 500, more_offers: { offers_count: 6, lowest_price: "$8.44", extracted_lowest_price: 8.44 } }), { keyword: "mouse", group: "Tech", page: 2, offset: 60 });
  assert.equal(p.rating, 4.6);
  assert.equal(p.reviews, 3);
  assert.equal(p.price, 170.9);
  assert.equal(p.originalPrice, 199.9);
  assert.equal(p.discountPct, 15);
  assert.equal(p.sponsored, true);
  assert.equal(p.salesFloor, 500);
  assert.equal(p.offersCount, 6);
  assert.equal(p.lowestOffer, 8.44);
  assert.equal(p.rank, 63);
  const q = normalizeProduct(item("B2"));
  assert.equal(q.discountPct, null);
  assert.equal(q.salesFloor, null);
  assert.equal(q.sponsored, false);
});

test("aggregate dedupes by ASIN across keywords, keeps sponsored out of the organic stats, measures page depth", () => {
  const pages = [
    { keyword: "mouse", group: "Tech", page: 1, response: response([item("A", { recent_sales: "10K+ bought in past month", extracted_recent_sales: 10000, extracted_price: 10 }), { ...item("S", { is_sponsored: true }), position: 2 }, { ...item("B", { extracted_recent_sales: 1000, extracted_price: 30 }), position: 3 }]) },
    { keyword: "mouse", group: "Tech", page: 2, stop: "max pages", response: response([item("C", { extracted_recent_sales: 500, extracted_price: 5 }), { ...item("A"), position: 2 }], false) },
    { keyword: "keyboard", group: "Tech", page: 1, stop: "short page", response: response([item("B", { extracted_recent_sales: 1000 }), { ...item("D"), position: 2 }]) },
  ];
  const r = aggregate(pages);
  assert.equal(r.requests, 3);
  assert.equal(r.totals.products, 5); // A, S, B, C, D
  assert.equal(r.totals.organicProducts, 4);
  assert.equal(r.sponsoredOnly.length, 1);
  assert.equal(r.totals.sponsoredRows, 1);
  assert.equal(r.totals.rows, 7);
  assert.equal(r.totals.withSales, 3);
  assert.equal(r.totals.salesFloor, 11500); // A once, B once, C once
  assert.equal(r.totals.inMoreThanOneKeyword, 1); // B
  const mouse = r.keywords.find((k) => k.q === "mouse");
  assert.equal(mouse.pages, 2);
  assert.equal(mouse.rows, 5);
  assert.equal(mouse.sponsoredRows, 1);
  assert.equal(mouse.products, 3);
  assert.equal(mouse.salesFloor, 11500);
  assert.equal(mouse.topAsin, "A");
  assert.equal(mouse.topShare, 87);
  assert.equal(mouse.firstIsTop, true);
  assert.equal(mouse.firstIsCheapest, false);
  assert.equal(mouse.page1Share, 96);
  assert.equal(mouse.minPrice, 5);
  assert.equal(mouse.stop, "max pages");
  const a = r.organic.find((x) => x.asin === "A");
  assert.equal(a.appearances.length, 2);
  assert.equal(a.bestRank, 1);
  const c = r.organic.find((x) => x.asin === "C");
  assert.equal(c.rank, 4); // page 1 had 3 rows
  assert.deepEqual(r.pageDepth.map((d) => [d.page, d.products, d.salesFloor]), [[1, 3, 11000], [2, 1, 500]]);
  assert.equal(r.groups.length, 1);
  assert.equal(r.groups[0].keywords, 2);
  assert.equal(r.groups[0].products, 4);
});

test("shouldContinue stops on empty, short, last and max pages", () => {
  assert.equal(shouldContinue({ rows: 60, page: 1, maxPages: 3, hasNext: true }).next, true);
  assert.equal(shouldContinue({ rows: 0, page: 1, maxPages: 3, hasNext: true }).reason, "empty page");
  assert.equal(shouldContinue({ rows: 5, page: 1, maxPages: 3, hasNext: true }).reason, "short page");
  assert.equal(shouldContinue({ rows: 60, page: 1, maxPages: 3, hasNext: false }).reason, "last page");
  assert.equal(shouldContinue({ rows: 60, page: 3, maxPages: 3, hasNext: true }).reason, "max pages");
  assert.equal(shouldContinue({ rows: 16, page: 1, maxPages: 3, hasNext: undefined }).next, true);
});

test("a page past the end is an empty page, not a failure", async () => {
  const { amazonSearch } = await import("../server/searchapi.mjs");
  const fetchImpl = async () => ({ ok: false, status: 400, text: async () => JSON.stringify({ error: "Amazon didn't return any results." }) });
  const data = await amazonSearch({ params: { engine: "amazon_search", q: "x", page: "3" }, apiKey: "k", fetchImpl });
  assert.deepEqual(data.organic_results, []);
  assert.equal(data.empty, true);
});

test("a transient error is retried, then the search is skipped and the sweep goes on; a key error stops it", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "shelf-"));
  try {
    const store = new Store({ dataDir: dir, projectsFile: path.join(dir, "projects.json") });
    await store.init();
    const usage = new Usage(dir);
    const project = validateProject({ id: "t", name: "T", pages: 1, keywords: ["good", "flaky", "dead"] });
    const attempts = {};
    const fetchImpl = async (url) => {
      const q = url.searchParams.get("q");
      attempts[q] = (attempts[q] || 0) + 1;
      if (q === "dead" || (q === "flaky" && attempts[q] < 2)) return { ok: false, status: 500, text: async () => JSON.stringify({ error: "We could not retrieve results for this search. Please try again later." }) };
      return { ok: true, status: 200, text: async () => JSON.stringify(response([item(`${q}-1`)], false)) };
    };
    const events = [];
    const m = await runSweep({ store, usage, apiKey: "k", project, fetchImpl, concurrency: 1, retryPause: 0, onPage: (r) => events.push(r) });
    assert.equal(m.status, "finished");
    assert.deepEqual(m.doneKeywords, ["good", "flaky"]);
    assert.deepEqual(m.failedKeywords, ["dead"]);
    assert.equal(attempts.flaky, 2);
    assert.equal(attempts.dead, 3);
    assert.equal(m.requests, 2);
    assert.ok(events.some((e) => e.retry === 1 && e.keyword === "flaky"));
    assert.ok(events.some((e) => e.skipped && e.keyword === "dead"));
    const bad = async () => ({ ok: false, status: 401, text: async () => JSON.stringify({ error: "Invalid API key" }) });
    await assert.rejects(runSweep({ store, usage, apiKey: "k", project: validateProject({ id: "u", name: "U", pages: 1, keywords: ["x"] }), fetchImpl: bad, retryPause: 0 }), /Invalid API key/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("buildParams names the engine and the marketplace and rejects bad input", () => {
  assert.deepEqual(buildParams({ q: " yoga mat ", amazonDomain: "amazon.com.br", page: 2 }), { engine: "amazon_search", q: "yoga mat", amazon_domain: "amazon.com.br", page: "2" });
  assert.throws(() => buildParams({ q: "" }));
  assert.throws(() => buildParams({ q: "x", amazonDomain: "ebay.com" }));
  assert.throws(() => buildParams({ q: "x", page: 0 }));
});

test("validateProject reads keywords as objects or as grouped text, dedupes and normalizes", () => {
  const p = validateProject({ name: "US test", keywords: [{ q: "yoga mat", group: "Fitness" }, { q: "Yoga Mat", group: "Fitness" }, "dumbbells"] });
  assert.equal(p.id, "us-test");
  assert.equal(p.amazonDomain, "amazon.com");
  assert.equal(p.pages, 3);
  assert.deepEqual(p.keywords, [{ q: "yoga mat", group: "Fitness" }, { q: "dumbbells", group: "" }]);
  const t = validateProject({ name: "Text", amazonDomain: "Amazon.co.uk", pages: 2, keywords: "Kitchen:\nair fryer\n\nFitness:\nyoga mat\nair fryer" });
  assert.deepEqual(t.keywords, [{ q: "air fryer", group: "Kitchen" }, { q: "yoga mat", group: "Fitness" }]);
  assert.equal(t.amazonDomain, "amazon.co.uk");
  assert.throws(() => validateProject({ name: "x", keywords: [] }));
  assert.throws(() => validateProject({ name: "x", keywords: ["a"], pages: 11 }));
  assert.throws(() => validateProject({ name: "x", keywords: ["a"], amazonDomain: "walmart.com" }));
  assert.equal(slug("Mouse sem fio"), "mouse-sem-fio");
});

test("csv escapes formula-looking cells and quotes commas; median handles even counts", () => {
  assert.equal(toCsv([{ a: "=SUM(1)", b: "x, y", c: null }], ["a", "b", "c"]), 'a,b,c\n\'=SUM(1),"x, y",\n');
  assert.equal(median([1, 2, 3, 4]), 2.5);
  assert.equal(median([]), null);
});

test("sweep saves one raw file per request, runs keywords concurrently, stops by the rules, resumes without repeating, fails on a bad key", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "shelf-"));
  try {
    const store = new Store({ dataDir: dir, projectsFile: path.join(dir, "projects.json") });
    await store.init();
    const usage = new Usage(dir);
    const project = validateProject({ id: "t", name: "T", pages: 3, keywords: ["a", "b", "c", "d"] });
    assert.equal(planSweep(project).maxRequests, 12);
    const calls = [];
    // Page 1: 60 rows with a next page. Page 2: 60 rows, no next page. Page 3 never requested.
    const fetchImpl = async (url) => {
      const page = Number(url.searchParams.get("page"));
      const q = url.searchParams.get("q");
      calls.push(`${q}#${page}`);
      const rows = Array.from({ length: 60 }, (_, i) => ({ ...item(`${q}-${page}-${i}`, { extracted_recent_sales: 100 }), position: i + 1 }));
      return { ok: true, status: 200, text: async () => JSON.stringify(response(rows, page === 1)) };
    };
    const seen = [];
    const m = await runSweep({ store, usage, apiKey: "k", project, fetchImpl, concurrency: 2, onPage: (r) => seen.push(r) });
    assert.equal(m.status, "finished");
    assert.equal(m.requests, 8);
    assert.equal(m.uniqueProducts, 480);
    assert.equal(seen.filter((r) => r.stop === "last page").length, 4);
    assert.equal((await usage.read()).liveCalls, 8);
    const files = (await readdir(store.sweepDir("t", m.id))).filter((f) => f !== "sweep.json");
    assert.equal(files.length, 8);
    const loaded = await store.loadSweep(project, m.id);
    assert.equal(loaded.totals.organicProducts, 480);
    assert.equal(loaded.keywords.length, 4);
    assert.equal(loaded.totals.salesFloor, 48000);
    // Resuming a finished sweep sends nothing.
    calls.length = 0;
    const again = await runSweep({ store, usage, apiKey: "k", project, fetchImpl, sweepId: m.id });
    assert.equal(calls.length, 0);
    assert.equal(again.requests, 8);
    // A failing key stops at the first request and the manifest says so.
    const bad = async () => ({ ok: false, status: 401, text: async () => JSON.stringify({ error: "Invalid API key" }) });
    await assert.rejects(runSweep({ store, usage, apiKey: "k", project, fetchImpl: bad }), /Invalid API key/);
    const sweeps = await store.listSweeps("t");
    assert.equal(sweeps[0].status, "failed");
    await assert.rejects(store.readRaw("../projects.json"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("compare matches products by ASIN and reads the real change against the advertised one", () => {
  const page = (rows, extra = {}) => ({ keyword: "mouse", group: "Tech", page: 1, response: response(rows, false), ...extra });
  const before = aggregate([
    page([
      item("B1", { position: 1, price: "$20.00", extracted_price: 20, recent_sales: "1K+ bought in past month", extracted_recent_sales: 1000 }),
      item("B2", { position: 2, price: "$10.00", extracted_price: 10 }),
      item("B3", { position: 3, price: "$50.00", extracted_price: 50, original_price: "$60.00", extracted_original_price: 60 }),
      item("B4", { position: 4, price: "$0.00", extracted_price: 0 }),
      item("B5", { position: 5, price: "$30.00", extracted_price: 30 }),
    ]),
  ]);
  const after = aggregate([
    page([
      item("B2", { position: 1, price: "$10.05", extracted_price: 10.05, recent_sales: "2K+ bought in past month", extracted_recent_sales: 2000 }),
      item("B1", { position: 2, price: "$15.00", extracted_price: 15, original_price: "$20.00", extracted_original_price: 20, is_limited_time_deal: true }),
      item("B3", { position: 3, price: "$50.00", extracted_price: 50, original_price: "$80.00", extracted_original_price: 80 }),
      item("B4", { position: 4, price: "$0.00", extracted_price: 0 }),
      item("B6", { position: 5, price: "$5.00", extracted_price: 5 }),
    ]),
  ]);
  const c = compare(before, after);
  const by = Object.fromEntries(c.rows.map((r) => [r.asin, r]));
  assert.deepEqual(Object.keys(by).sort(), ["B1", "B2", "B3"]); // B4 has no real price, B5 and B6 are on one date only
  assert.equal(by.B1.verdict, "cheaper");
  assert.equal(by.B1.changePct, -25);
  assert.equal(by.B1.advertisedPct, 25);
  assert.equal(by.B1.strikeNotCheaper, false);
  assert.equal(by.B1.dealAfter, true);
  assert.equal(by.B2.verdict, "same"); // +0.5% is within the 1% tolerance
  assert.equal(by.B2.salesAfter, 2000);
  assert.equal(by.B3.verdict, "same");
  assert.equal(by.B3.advertisedPct, 38); // 80 → 50 as Amazon prints it
  assert.equal(by.B3.strikeNotCheaper, true); // the same $50 as a month ago
  assert.equal(by.B3.listRaised, true); // 60 → 80
  const t = c.totals;
  assert.equal(t.matched, 3);
  assert.equal(t.cheaper, 1);
  assert.equal(t.dearer, 0);
  assert.equal(t.same, 2);
  assert.equal(t.onlyBefore, 1); // B5 (B4 is on both dates, just without a real price)
  assert.equal(t.onlyAfter, 1); // B6
  assert.equal(t.withStrike, 2);
  assert.equal(t.strikeNotCheaper, 1);
  assert.equal(t.strikeShareNotCheaper, 50);
  assert.equal(t.listRaised, 1);
  assert.equal(t.medianAdvertisedPct, 31.5);
  assert.equal(t.medianRealPct, 12.5); // (25 + 0) / 2
  assert.equal(t.medianDropPct, -25);
  assert.equal(t.searches, 1);
  assert.equal(t.firstChanged, 1); // B1 → B2
  assert.equal(t.topChanged, 1); // biggest seller B1 → B2
  assert.equal(c.groups[0].group, "Tech");
  assert.equal(c.groups[0].cheaperShare, 33);
  assert.equal(c.rows[0].asin, "B1"); // sorted by change, biggest drop first
});

test("compare tolerates a tighter or looser threshold", () => {
  const page = (rows) => ({ keyword: "k", group: "", page: 1, response: response(rows, false) });
  const before = aggregate([page([item("B1", { extracted_price: 100 })])]);
  const after = aggregate([page([item("B1", { extracted_price: 98 })])]);
  assert.equal(compare(before, after).rows[0].verdict, "cheaper");
  assert.equal(compare(before, after, { tolerancePct: 5 }).rows[0].verdict, "same");
});

test("priceKind reads what the struck-through price claims to be", () => {
  for (const l of ["List", "List Price", "List Price:", "Digital List Price", "Print List Price", "Lista", "Preço de capa sugerido"]) assert.equal(priceKind(l), "list", l);
  for (const l of ["Typical", "Typical price", "Typical price:"]) assert.equal(priceKind(l), "typical", l);
  assert.equal(priceKind("Was"), "was");
  assert.equal(priceKind("Was:"), "was");
  assert.equal(priceKind("De"), "other");
  assert.equal(priceKind("New Price"), "other");
  assert.equal(priceKind(""), "none");
  assert.equal(priceKind(undefined), "none");
});

test("normalizeProduct keeps the struck-through label only when there is a struck-through price", () => {
  const p = normalizeProduct({ asin: "B1", extracted_price: 10, extracted_original_price: 20, original_price_label: " Typical price " });
  assert.equal(p.originalPriceLabel, "Typical price");
  assert.equal(p.originalPriceKind, "typical");
  const q = normalizeProduct({ asin: "B2", extracted_price: 10, original_price_label: "List" });
  assert.equal(q.originalPriceLabel, "");
  assert.equal(q.originalPriceKind, null);
});

test("compare splits struck-through prices by label", () => {
  const page = (rows) => ({ keyword: "k", group: "", page: 1, response: response(rows, false) });
  const before = aggregate([page([item("B1", { extracted_price: 10 }), item("B2", { extracted_price: 20 }), item("B3", { extracted_price: 30 })])]);
  const after = aggregate([
    page([
      item("B1", { extracted_price: 10, extracted_original_price: 40, original_price_label: "List Price" }),
      item("B2", { extracted_price: 15, extracted_original_price: 25, original_price_label: "Typical" }),
      item("B3", { extracted_price: 30, extracted_original_price: 35 }),
    ]),
  ]);
  const c = compare(before, after);
  const by = Object.fromEntries(c.rows.map((r) => [r.asin, r]));
  assert.equal(by.B1.strikeKindAfter, "list");
  assert.equal(by.B1.strikeLabelAfter, "List Price");
  assert.equal(by.B3.strikeKindAfter, "none");
  const k = c.totals.strikeByKind;
  assert.deepEqual(k.list, { withStrike: 1, strikeNotCheaper: 1, labels: { "List Price": 1 } });
  assert.deepEqual(k.typical, { withStrike: 1, strikeNotCheaper: 0, labels: { Typical: 1 } });
  assert.deepEqual(k.none, { withStrike: 1, strikeNotCheaper: 1, labels: { "(none)": 1 } });
  assert.equal(c.groups[0].strikeByKind.list.withStrike, 1);
});
