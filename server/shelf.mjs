// Pure data shaping. No disk, no network.
//
// A sweep is a set of searches (keywords, optionally grouped), every page of
// each, on one Amazon marketplace. Products are deduplicated by ASIN. The
// number Amazon prints as "10K+ bought in past month" is kept as a floor: it is
// rounded down by Amazon, it is not shown on every listing, and a missing value
// means "not shown", never zero.

export function num(v) {
  if (v === null || v === undefined || v === "" || typeof v === "boolean") return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const s = String(v).replace(/[^0-9.,-]/g, "");
  if (!s) return null;
  // "1,234.5" (en) and "1.234,5" (pt/de) both end up as 1234.5.
  const normalized = s.includes(",") && s.includes(".") ? (s.lastIndexOf(",") > s.lastIndexOf(".") ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "")) : s.includes(",") ? (/,\d{1,2}$/.test(s) ? s.replace(",", ".") : s.replace(/,/g, "")) : s;
  const n = Number(normalized);
  return Number.isFinite(n) ? n : null;
}

export function bool(v) {
  if (typeof v === "boolean") return v;
  if (v === null || v === undefined) return false;
  return /^(true|yes|1)$/i.test(String(v));
}

// "10K+ bought in past month" → 10000; "Mais de 3 mil compras no mês passado" → 3000;
// "500+ bought in past month" → 500. Anything else ("Top Reviewed for Battery life")
// is a badge, not a sales number.
const SALES_WORDS = /(bought|compra|achat|gekauft|acquist|comprad|gekocht|köpt|購入|kupion|zakup)/i;
export function parseSales(text, extracted) {
  const e = num(extracted);
  if (e !== null && e > 0) return { floor: e, badge: "" };
  const t = String(text || "").trim();
  if (!t) return { floor: null, badge: "" };
  if (!SALES_WORDS.test(t)) return { floor: null, badge: t };
  const m = /(\d+(?:[.,]\d+)?)\s*(k|mil|m|mn)?\b/i.exec(t);
  if (!m) return { floor: null, badge: "" };
  let n = Number(m[1].replace(",", "."));
  const unit = (m[2] || "").toLowerCase();
  if (unit === "k" || unit === "mil") n *= 1000;
  if (unit === "m" || unit === "mn") n *= 1_000_000;
  return { floor: Math.round(n), badge: "" };
}

export function slug(text) {
  return String(text)
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "x";
}

// What the struck-through price claims to be, from Amazon's label next to it.
// "list": a list or suggested price (manufacturer's, publisher's), which never had
// to be charged. "typical": Amazon's typical price. "was": a price shown as charged
// before. "other": any other label ("De" on amazon.com.br, "New Price"...), and
// "none" when the listing carries no label. The raw label is kept as well.
export function priceKind(label) {
  const t = String(label || "").trim().replace(/[:\s]+$/, "").toLowerCase();
  if (!t) return "none";
  if (/\blist(a)?\b|list price|preço de capa|prix conseillé|uvp/.test(t)) return "list";
  if (/^typical/.test(t)) return "typical";
  if (/^was$/.test(t)) return "was";
  return "other";
}

// One listing as it came back, shaped for the table. `rank` is the listing's
// place across pages of the same keyword (page 1 rows + position on page 2...).
export function normalizeProduct(raw, { keyword = "", group = "", page = 1, offset = 0 } = {}) {
  const sales = parseSales(raw.recent_sales, raw.extracted_recent_sales);
  const price = num(raw.extracted_price) ?? num(raw.price);
  const originalPrice = num(raw.extracted_original_price) ?? num(raw.original_price);
  const discountPct = price !== null && originalPrice !== null && originalPrice > price ? Math.round(((originalPrice - price) / originalPrice) * 100) : null;
  const position = num(raw.position) ?? 0;
  return {
    asin: String(raw.asin || ""),
    title: String(raw.title || ""),
    link: typeof raw.link === "string" ? raw.link : "",
    thumbnail: typeof raw.thumbnail === "string" ? raw.thumbnail : "",
    brand: String(raw.brand || ""),
    price,
    priceText: raw.price ? String(raw.price) : "",
    originalPrice,
    originalPriceLabel: originalPrice !== null && raw.original_price_label ? String(raw.original_price_label).trim() : "",
    originalPriceKind: originalPrice !== null ? priceKind(raw.original_price_label) : null,
    discountPct,
    rating: num(raw.rating),
    reviews: num(raw.reviews),
    salesText: raw.recent_sales ? String(raw.recent_sales) : "",
    salesFloor: sales.floor,
    badge: sales.badge,
    sponsored: bool(raw.is_sponsored),
    prime: bool(raw.is_prime),
    overallPick: bool(raw.is_overall_pick),
    amazonsChoice: bool(raw.amazons_choice) || bool(raw.is_amazons_choice),
    bestseller: bool(raw.bestseller) || bool(raw.is_bestseller),
    limitedDeal: bool(raw.is_limited_time_deal),
    smallBusiness: bool(raw.is_small_business),
    coupon: raw.coupon ? String(typeof raw.coupon === "object" ? raw.coupon.text || raw.coupon.badge || "coupon" : raw.coupon) : "",
    offersCount: num(raw.more_offers?.offers_count),
    lowestOffer: num(raw.more_offers?.extracted_lowest_price) ?? num(raw.more_offers?.lowest_price),
    availability: raw.availability ? String(raw.availability) : "",
    keyword,
    group,
    page,
    position,
    rank: offset + position,
  };
}

// Folds saved pages (any order) into unique products, keyword stats, group
// stats, page depth and totals.
export function aggregate(pages) {
  const sorted = [...pages].sort((a, b) => a.keyword.localeCompare(b.keyword) || a.page - b.page);
  const products = new Map();
  const keywords = new Map();
  let requests = 0;
  for (const p of sorted) {
    requests += 1;
    const kw = keywords.get(p.keyword) || { q: p.keyword, group: p.group || "", pages: 0, rows: 0, organicRows: 0, sponsoredRows: 0, stop: "", rowsPerPage: [], _seen: new Set(), _organic: [], firstOrganic: null };
    kw.pages += 1;
    const list = Array.isArray(p.response?.organic_results) ? p.response.organic_results : [];
    const offset = kw.rows; // rank continues across pages of this keyword
    kw.rowsPerPage.push(list.length);
    let i = 0;
    for (const raw of list) {
      i += 1;
      const item = normalizeProduct(raw, { keyword: p.keyword, group: p.group || "", page: p.page, offset });
      if (!item.position) item.position = i, (item.rank = offset + i);
      if (!item.asin) continue;
      kw.rows += 1;
      if (item.sponsored) kw.sponsoredRows += 1;
      else kw.organicRows += 1;
      const appearance = { keyword: p.keyword, group: p.group || "", page: p.page, position: item.position, rank: item.rank, sponsored: item.sponsored };
      const seen = products.get(item.asin);
      if (seen) {
        seen.appearances.push(appearance);
        if (!item.sponsored && (seen.bestRank === null || item.rank < seen.bestRank)) seen.bestRank = item.rank;
        if (seen.salesFloor === null && item.salesFloor !== null) seen.salesFloor = item.salesFloor, (seen.salesText = item.salesText);
      } else {
        products.set(item.asin, { ...item, appearances: [appearance], bestRank: item.sponsored ? null : item.rank, firstKeyword: p.keyword, firstPage: p.page, file: p.file || "" });
      }
      if (!item.sponsored && !kw._seen.has(item.asin)) {
        kw._seen.add(item.asin);
        kw._organic.push(item);
        if (!kw.firstOrganic) kw.firstOrganic = item;
      }
    }
    if (p.stop) kw.stop = p.stop;
    keywords.set(p.keyword, kw);
  }

  const stats = (items) => {
    const withSales = items.filter((x) => x.salesFloor !== null);
    const floor = withSales.reduce((s, x) => s + x.salesFloor, 0);
    const prices = items.map((x) => x.price).filter((v) => v !== null).sort((a, b) => a - b);
    const reviews = items.map((x) => x.reviews).filter((v) => v !== null).sort((a, b) => a - b);
    const top = withSales.slice().sort((a, b) => b.salesFloor - a.salesFloor)[0] || null;
    return {
      products: items.length,
      withSales: withSales.length,
      salesFloor: floor,
      topAsin: top?.asin || "",
      topTitle: top?.title || "",
      topFloor: top?.salesFloor ?? null,
      topShare: top && floor ? Math.round((top.salesFloor / floor) * 100) : null,
      medianPrice: median(prices),
      minPrice: prices[0] ?? null,
      maxPrice: prices[prices.length - 1] ?? null,
      medianReviews: median(reviews),
      withDiscount: items.filter((x) => x.discountPct !== null).length,
      overallPick: items.filter((x) => x.overallPick).length,
      limitedDeal: items.filter((x) => x.limitedDeal).length,
      prime: items.filter((x) => x.prime).length,
    };
  };

  const keywordRows = [...keywords.values()].map((kw) => {
    const s = stats(kw._organic);
    const first = kw.firstOrganic;
    const page1 = kw._organic.filter((x) => x.page === 1);
    const page1Floor = page1.reduce((t, x) => t + (x.salesFloor || 0), 0);
    return {
      q: kw.q,
      group: kw.group,
      pages: kw.pages,
      rows: kw.rows,
      rowsPerPage: kw.rowsPerPage,
      sponsoredRows: kw.sponsoredRows,
      sponsoredShare: kw.rows ? Math.round((kw.sponsoredRows / kw.rows) * 100) : null,
      stop: kw.stop,
      ...s,
      page1Floor,
      page1Share: s.salesFloor ? Math.round((page1Floor / s.salesFloor) * 100) : null,
      firstAsin: first?.asin || "",
      firstTitle: first?.title || "",
      firstPrice: first?.price ?? null,
      firstFloor: first?.salesFloor ?? null,
      firstRating: first?.rating ?? null,
      firstReviews: first?.reviews ?? null,
      firstIsTop: Boolean(first && s.topAsin && first.asin === s.topAsin),
      firstIsCheapest: Boolean(first && first.price !== null && s.minPrice !== null && first.price <= s.minPrice),
    };
  });

  const all = [...products.values()];
  const organic = all.filter((x) => x.bestRank !== null);
  const byGroup = new Map();
  for (const x of organic) {
    const groups = new Set(x.appearances.filter((a) => !a.sponsored).map((a) => a.group || ""));
    for (const g of groups) {
      if (!byGroup.has(g)) byGroup.set(g, []);
      byGroup.get(g).push(x);
    }
  }
  const groupRows = [...byGroup.entries()].map(([group, items]) => ({ group, keywords: keywordRows.filter((k) => k.group === group).length, sponsoredRows: keywordRows.filter((k) => k.group === group).reduce((s, k) => s + k.sponsoredRows, 0), rows: keywordRows.filter((k) => k.group === group).reduce((s, k) => s + k.rows, 0), ...stats(items) })).sort((a, b) => b.salesFloor - a.salesFloor);

  // Page depth: where the sales floor sits, by the page a product was first seen on (organic appearances only).
  const depth = new Map();
  for (const x of organic) {
    const firstOrganic = x.appearances.filter((a) => !a.sponsored).sort((a, b) => a.page - b.page)[0];
    const pg = firstOrganic?.page || 1;
    const d = depth.get(pg) || { page: pg, products: 0, withSales: 0, salesFloor: 0 };
    d.products += 1;
    if (x.salesFloor !== null) d.withSales += 1, (d.salesFloor += x.salesFloor);
    depth.set(pg, d);
  }
  const pageDepth = [...depth.values()].sort((a, b) => a.page - b.page);
  const totalFloor = organic.reduce((s, x) => s + (x.salesFloor || 0), 0);
  for (const d of pageDepth) d.share = totalFloor ? Math.round((d.salesFloor / totalFloor) * 100) : null;

  const rows = keywordRows.reduce((s, k) => s + k.rows, 0);
  const sponsoredRows = keywordRows.reduce((s, k) => s + k.sponsoredRows, 0);
  return {
    requests,
    products: all,
    organic,
    sponsoredOnly: all.filter((x) => x.bestRank === null),
    keywords: keywordRows.sort((a, b) => a.group.localeCompare(b.group) || a.q.localeCompare(b.q)),
    groups: groupRows,
    pageDepth,
    totals: {
      keywords: keywordRows.length,
      rows,
      sponsoredRows,
      sponsoredShare: rows ? Math.round((sponsoredRows / rows) * 100) : null,
      products: all.length,
      organicProducts: organic.length,
      withSales: organic.filter((x) => x.salesFloor !== null).length,
      salesFloor: totalFloor,
      inMoreThanOneKeyword: organic.filter((x) => new Set(x.appearances.map((a) => a.keyword)).size > 1).length,
      firstIsTop: keywordRows.filter((k) => k.firstIsTop).length,
      firstIsCheapest: keywordRows.filter((k) => k.firstIsCheapest).length,
      withDiscount: organic.filter((x) => x.discountPct !== null).length,
      overallPick: organic.filter((x) => x.overallPick).length,
    },
  };
}

export function median(sorted) {
  if (!sorted.length) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function toCsv(rows, columns) {
  const esc = (v) => {
    let s = v === null || v === undefined ? "" : Array.isArray(v) ? v.join(" ") : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [columns.map(esc).join(","), ...rows.map((r) => columns.map((c) => esc(r[c])).join(","))].join("\n") + "\n";
}

// Two sweeps of the same project, side by side, product by product (matched by
// ASIN). Built for the Black Friday question: of the products on the shelf a
// month ago, how many are cheaper today, and is the struck-through "list" price
// a discount against anything a shopper actually paid?
//
// `before` and `after` are aggregate() results. A product counts as matched when
// it has a price above zero on both dates. Within `tolerancePct` the price is "same".
export function compare(before, after, { tolerancePct = 1 } = {}) {
  const beforeBy = new Map(before.products.map((p) => [p.asin, p]));
  const afterBy = new Map(after.products.map((p) => [p.asin, p]));
  const groupOf = (p) => p.appearances?.find((a) => !a.sponsored)?.group ?? p.appearances?.[0]?.group ?? p.group ?? "";
  const pctChange = (a, b) => (a ? Math.round(((b - a) / a) * 1000) / 10 : null);

  const rows = [];
  for (const [asin, b] of beforeBy) {
    const a = afterBy.get(asin);
    // A product needs a real price on both dates: $0.00 is a Kindle Unlimited title or a listing without a buy box, not a price.
    if (!a || !(b.price > 0) || !(a.price > 0)) continue;
    const changePct = pctChange(b.price, a.price);
    const verdict = changePct <= -tolerancePct ? "cheaper" : changePct >= tolerancePct ? "dearer" : "same";
    const strikeAfter = a.originalPrice !== null && a.discountPct !== null;
    const strikeBefore = b.originalPrice !== null && b.discountPct !== null;
    rows.push({
      asin,
      title: (a.title || b.title).slice(0, 140),
      thumbnail: a.thumbnail || b.thumbnail,
      brand: a.brand || b.brand,
      group: groupOf(a) || groupOf(b),
      keyword: a.firstKeyword || b.firstKeyword || "",
      priceBefore: b.price,
      priceAfter: a.price,
      changePct,
      verdict,
      originalBefore: strikeBefore ? b.originalPrice : null,
      originalAfter: strikeAfter ? a.originalPrice : null,
      advertisedPct: strikeAfter ? a.discountPct : null,
      advertisedBeforePct: strikeBefore ? b.discountPct : null,
      // What the struck-through price on the "after" date says it is (see priceKind).
      strikeKindAfter: strikeAfter ? a.originalPriceKind : null,
      strikeLabelAfter: strikeAfter ? a.originalPriceLabel : "",
      // A struck-through price on the "after" date that is not a lower price than the "before" date.
      strikeNotCheaper: strikeAfter && verdict !== "cheaper",
      // The struck-through price itself went up, or appeared where there was none.
      listRaised: strikeAfter && (b.originalPrice === null ? a.originalPrice > b.price : a.originalPrice > b.originalPrice),
      dealBefore: Boolean(b.limitedDeal),
      dealAfter: Boolean(a.limitedDeal),
      couponBefore: Boolean(b.coupon),
      couponAfter: Boolean(a.coupon),
      sponsoredBefore: b.bestRank === null,
      sponsoredAfter: a.bestRank === null,
      rankBefore: b.bestRank,
      rankAfter: a.bestRank,
      salesBefore: b.salesFloor,
      salesAfter: a.salesFloor,
      // Capture files, relative to the sweep folder (the sweep ids travel once, in `before` and `after`).
      fileBefore: (b.file || "").split("/").pop(),
      fileAfter: (a.file || "").split("/").pop(),
    });
  }
  rows.sort((x, y) => x.changePct - y.changePct);

  const changes = rows.map((r) => r.changePct).sort((x, y) => x - y);
  const cheaper = rows.filter((r) => r.verdict === "cheaper");
  const dearer = rows.filter((r) => r.verdict === "dearer");
  const strike = rows.filter((r) => r.advertisedPct !== null);
  const strikeNotCheaper = strike.filter((r) => r.strikeNotCheaper);
  const listRaised = rows.filter((r) => r.listRaised);
  const share = (n, d) => (d ? Math.round((n / d) * 100) : null);

  // Struck-through prices after, split by what they claim to be, and by the label as printed.
  const byKind = (items) => {
    const out = {};
    for (const r of items) {
      if (r.advertisedPct === null) continue;
      const k = out[r.strikeKindAfter] || (out[r.strikeKindAfter] = { withStrike: 0, strikeNotCheaper: 0, labels: {} });
      k.withStrike += 1;
      if (r.strikeNotCheaper) k.strikeNotCheaper += 1;
      const label = r.strikeLabelAfter || "(none)";
      k.labels[label] = (k.labels[label] || 0) + 1;
    }
    return out;
  };

  const summarize = (items) => ({
    matched: items.length,
    cheaper: items.filter((r) => r.verdict === "cheaper").length,
    dearer: items.filter((r) => r.verdict === "dearer").length,
    same: items.filter((r) => r.verdict === "same").length,
    cheaperShare: share(items.filter((r) => r.verdict === "cheaper").length, items.length),
    medianChangePct: median(items.map((r) => r.changePct).sort((x, y) => x - y)),
    medianDropPct: median(items.filter((r) => r.verdict === "cheaper").map((r) => r.changePct).sort((x, y) => x - y)),
    withStrike: items.filter((r) => r.advertisedPct !== null).length,
    strikeNotCheaper: items.filter((r) => r.strikeNotCheaper).length,
    listRaised: items.filter((r) => r.listRaised).length,
    medianAdvertisedPct: median(items.filter((r) => r.advertisedPct !== null).map((r) => r.advertisedPct).sort((x, y) => x - y)),
    medianRealPct: median(items.filter((r) => r.advertisedPct !== null).map((r) => -r.changePct).sort((x, y) => x - y)),
    dealBefore: items.filter((r) => r.dealBefore).length,
    dealAfter: items.filter((r) => r.dealAfter).length,
    couponBefore: items.filter((r) => r.couponBefore).length,
    couponAfter: items.filter((r) => r.couponAfter).length,
    strikeByKind: byKind(items),
  });

  const byGroup = new Map();
  for (const r of rows) {
    if (!byGroup.has(r.group)) byGroup.set(r.group, []);
    byGroup.get(r.group).push(r);
  }
  const groups = [...byGroup.entries()].map(([group, items]) => ({ group, ...summarize(items) })).sort((x, y) => (y.cheaperShare ?? -1) - (x.cheaperShare ?? -1) || x.group.localeCompare(y.group));

  // Per search: did the first listing or the biggest seller change between the two dates?
  const afterKw = new Map(after.keywords.map((k) => [k.q, k]));
  let firstChanged = 0, topChanged = 0, both = 0;
  for (const kb of before.keywords) {
    const ka = afterKw.get(kb.q);
    if (!ka) continue;
    both += 1;
    if (kb.firstAsin && ka.firstAsin && kb.firstAsin !== ka.firstAsin) firstChanged += 1;
    if (kb.topAsin && ka.topAsin && kb.topAsin !== ka.topAsin) topChanged += 1;
  }

  // Shelf-wide shares, over every organic product of each sweep (not only the matched ones).
  const organicShare = (sweep, pick) => share(sweep.organic.filter(pick).length, sweep.organic.length);
  const t = summarize(rows);
  return {
    rows,
    groups,
    totals: {
      ...t,
      medianChangePct: median(changes),
      medianDropPct: median(cheaper.map((r) => r.changePct).sort((x, y) => x - y)),
      medianRisePct: median(dearer.map((r) => r.changePct).sort((x, y) => x - y)),
      strikeShareNotCheaper: share(strikeNotCheaper.length, strike.length),
      listRaised: listRaised.length,
      onlyBefore: before.products.filter((p) => !afterBy.has(p.asin)).length,
      onlyAfter: after.products.filter((p) => !beforeBy.has(p.asin)).length,
      productsBefore: before.totals.organicProducts,
      productsAfter: after.totals.organicProducts,
      strikeShareBefore: organicShare(before, (p) => p.discountPct !== null),
      strikeShareAfter: organicShare(after, (p) => p.discountPct !== null),
      dealShareBefore: organicShare(before, (p) => p.limitedDeal),
      dealShareAfter: organicShare(after, (p) => p.limitedDeal),
      couponShareBefore: organicShare(before, (p) => Boolean(p.coupon)),
      couponShareAfter: organicShare(after, (p) => Boolean(p.coupon)),
      rowsBefore: before.totals.rows,
      rowsAfter: after.totals.rows,
      sponsoredShareBefore: before.totals.sponsoredShare,
      sponsoredShareAfter: after.totals.sponsoredShare,
      searches: both,
      firstChanged,
      topChanged,
      tolerancePct,
    },
  };
}
