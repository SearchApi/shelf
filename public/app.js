// Shelf browser app. Reads sweeps through the local JSON API; the only action
// that spends SearchApi credits is "Start sweep".

const $ = (sel, root = document) => root.querySelector(sel);
const el = (tag, attrs = {}, children = []) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") node.className = v;
    else if (k === "html") node.innerHTML = v;
    else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else if (v !== null && v !== undefined && v !== false) node.setAttribute(k, v === true ? "" : v);
  }
  for (const c of [].concat(children)) if (c !== null && c !== undefined) node.append(c.nodeType ? c : document.createTextNode(String(c)));
  return node;
};
const svg = (tag, attrs = {}) => {
  const n = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  return n;
};
const iconExternal = (title = "Amazon") => {
  const s = svg("svg", { width: "16", height: "16", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-label": title });
  s.append(svg("path", { d: "M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" }));
  s.append(svg("polyline", { points: "15 3 21 3 21 9" }));
  s.append(svg("line", { x1: "10", y1: "14", x2: "21", y2: "3" }));
  return s;
};
const iconRaw = (title = "Raw data") => {
  const s = svg("svg", { width: "16", height: "16", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-label": title });
  s.append(svg("polyline", { points: "16 18 22 12 16 6" }));
  s.append(svg("polyline", { points: "8 6 2 12 8 18" }));
  return s;
};
const when = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "");
const int = (v) => (v === null || v === undefined ? "—" : Math.round(v).toLocaleString("en-US"));
const intCompact = (v) => {
  if (v === null || v === undefined) return "—";
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M+`;
  if (v >= 100_000) return `${Math.round(v / 1000)}K+`;
  if (v >= 10_000) return `${(v / 1000).toFixed(1).replace(/\.0$/, "")}K+`;
  return int(v);
};
// Currency symbol of the active project's marketplace. US stays bare (the tool's default); others get a prefix, e.g. "R$ 46.99".
const CURRENCY = { "amazon.com.br": "R$", "amazon.co.uk": "£", "amazon.de": "€", "amazon.fr": "€", "amazon.it": "€", "amazon.es": "€", "amazon.nl": "€", "amazon.ca": "C$", "amazon.com.mx": "MX$", "amazon.co.jp": "¥", "amazon.in": "₹", "amazon.com.au": "A$" };
const currencySymbol = () => CURRENCY[state.projects.find((x) => x.id === state.active)?.amazonDomain] || "";
// Number format follows the marketplace: amazon.com.br prices read "R$ 1.197,49", like a Brazilian shopper sees them.
const LOCALE = { "amazon.com.br": "pt-BR", "amazon.de": "de-DE", "amazon.fr": "fr-FR", "amazon.it": "it-IT", "amazon.es": "es-ES", "amazon.nl": "nl-NL" };
const moneyLocale = () => LOCALE[state.projects.find((x) => x.id === state.active)?.amazonDomain] || "en-US";
const moneyShort = (v) => (v === null || v === undefined ? "—" : v.toLocaleString(moneyLocale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
// Amazon serves the same image at other sizes; 640 keeps photos sharp on 2x and 1920 screens.
const hiRes = (url) => (url ? url.replace(/\._AC_UL\d+_\./, "._AC_UL640_.") : url);
const money = (v) => (v === null || v === undefined ? "—" : `${currencySymbol() ? `${currencySymbol()} ` : ""}${moneyShort(v)}`);
const pct = (n, d) => {
  if (!d) return "—";
  const val = (n / d) * 100;
  return `${val.toFixed(1)}%`; // always 1 decimal so columns line up
};
const pctChange = (before, after) => {
  if (!before || !after) return null;
  const change = ((after - before) / before) * 100;
  return Math.round(change * 10) / 10; // Round to 1 decimal
};
const section = (cls, children) => el("section", { class: cls }, children);
// Category colors (brief v3): one color per group, in the project's group order, used everywhere.
const CAT = ["#4F39F7", "#00BBA7", "#FF5C5C", "#FFB224", "#8C51FF", "#2E90FA", "#F670C7", "#12B76A", "#FB6514", "#6172F3", "#15B79E", "#EE46BC", "#EAAA08", "#7A5AF8", "#0BA5EC"];
const catColor = (group) => {
  const p = state.projects.find((x) => x.id === state.active);
  const order = [...new Set((p?.keywords || []).map((k) => k.group).filter(Boolean))];
  const i = order.indexOf(group);
  return i < 0 ? "#A8B0BF" : CAT[i % CAT.length];
};
const dot = (group) => el("i", { class: "cat-dot", style: `background:${catColor(group)}` });
const thumbOf = (asin) => { const p = state.data?.products.find((x) => x.asin === asin); return p?.thumbnail ? el("img", { class: "thumb sm", src: hiRes(p.thumbnail), alt: "", loading: "lazy" }) : null; };

const state = {
  projects: [],
  active: null,
  sweepId: null,
  data: null,
  status: null,
  filters: { group: "all", keyword: "all", minSales: "", minRating: "", minReviews: "", maxPrice: "", flag: "all", search: "" },
  sort: { key: "salesFloor", dir: -1 },
  kwSort: { key: "salesFloor", dir: -1 },
  limit: 100,
  timer: null,
  mode: "sweep", // or "compare": two sweeps of the project side by side
  cmp: { before: null, after: null, data: null, shelf: "drops", filters: { verdict: "all", flag: "all", group: "all", search: "", bin: null }, sort: { key: "changePct", dir: 1 }, limit: 100 },
};

// Shareable location: #project=<id> and, for the comparison view, &compare (also plain #compare).
function setHash() {
  const parts = [];
  if (state.active) parts.push(`project=${encodeURIComponent(state.active)}`);
  if (state.mode === "compare") parts.push("compare");
  history.replaceState(null, "", parts.length ? `#${parts.join("&")}` : location.pathname);
}
function readHash() {
  const parts = location.hash.replace(/^#/, "").split("&").filter(Boolean);
  const project = parts.find((x) => x.startsWith("project="));
  if (project) state.active = decodeURIComponent(project.slice(8));
  if (parts.includes("compare")) state.mode = "compare";
}

async function api(path, options) {
  const res = await fetch(path, options);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
  return body;
}

function notice(text, ok = false) {
  const n = $("#notice");
  if (!text) return (n.hidden = true);
  n.hidden = false;
  n.className = `notice${ok ? " ok" : ""}`;
  n.textContent = text;
}

async function loadStatus() {
  state.status = await api("/api/status");
  const { envKey, browserKey, usage } = state.status;
  $("#usage").textContent = `${int(usage.liveCalls)} requests`;
  $("#usage-sub").textContent = usage.sessionCalls ? `${int(usage.sessionCalls)} this session` : "";
  $("#usage-bar").style.width = `${usage.liveCalls ? Math.max(3, Math.round((usage.sessionCalls / usage.liveCalls) * 100)) : 0}%`;
  $("#usage-wrap").title = `Live requests to SearchApi since the first sweep. This server session: ${usage.sessionCalls}.`;
  const ks = $("#key-status");
  const hasKey = envKey || browserKey;
  ks.innerHTML = hasKey ? '<span class="status-dot connected"></span> Key connected' : '<span class="status-dot"></span> No key';
  ks.className = `meter${hasKey ? "" : " warn"}`;
  ks.title = hasKey ? "SearchApi key is connected" : "No SearchApi key connected";
  $("#connect-key").hidden = envKey;
}

async function loadProjects() {
  const { projects } = await api("/api/projects");
  state.projects = projects;
  if (!state.active || !projects.some((p) => p.id === state.active)) state.active = projects[0]?.id || null;
  renderRail();
  await loadSweep();
}

const sweepDay = (iso) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
const sweepTime = (iso) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

function selectProject(id) {
  state.active = id;
  state.sweepId = null;
  state.mode = "sweep";
  state.cmp.before = state.cmp.after = null;
  state.cmp.filters = { verdict: "all", flag: "all", group: "all", search: "", bin: null };
  state.filters.group = "all";
  state.filters.keyword = "all";
  setHash();
  renderRail();
  loadSweep();
}

// Rail: projects, and under the active one its sweeps as a timeline. Each sweep can be A (before) or B (after) for compare.
function renderRail() {
  const host = $("#rail-projects");
  host.replaceChildren(...state.projects.map((p) => {
    const active = p.id === state.active;
    const head = el("button", { class: "proj-head", onclick: () => (active ? null : selectProject(p.id)), "aria-current": active ? "true" : null }, [
      el("span", { class: "proj-name" }, p.name),
      el("span", { class: "proj-sub" }, p.amazonDomain),
    ]);
    const item = el("div", { class: `proj${active ? " active" : ""}` }, [head]);
    if (active) {
      item.append(el("button", { class: "proj-edit", title: "Edit project", "aria-label": "Edit project", onclick: () => openProjectDialog(p) }, "Edit"));
      if (p.sweeps?.length) item.append(sweepTimeline(p));
    }
    return item;
  }));
}

function sweepTimeline(project) {
  const sweeps = project.sweeps;
  const comparing = state.mode === "compare";
  const many = sweeps.length >= 2;
  const pick = (which, id) => {
    const other = which === "before" ? "after" : "before";
    const cur = state.cmp[other] || (sweeps.find((s) => s.id !== id)?.id);
    state.cmp[which] = id;
    if (cur === id) state.cmp[other] = sweeps.find((s) => s.id !== id)?.id || null; // A and B are never the same sweep
    state.mode = "compare";
    state.cmp.limit = 100;
    setHash();
    renderRail();
    loadCompare(project);
  };
  const rows = sweeps.map((listed) => {
    const s = listed.id === state.data?.manifest?.id ? state.data.manifest : listed;
    const isOpen = !comparing && state.sweepId === s.id;
    const isA = comparing && state.cmp.before === s.id, isB = comparing && state.cmp.after === s.id;
    return el("li", { class: `sw${isOpen ? " open" : ""}${isA ? " is-a" : ""}${isB ? " is-b" : ""}` }, [
      el("button", { class: "sw-main", title: `${when(s.startedAt)}, ${int(s.uniqueProducts)} products, ${s.requests} requests, ${s.status}`, onclick: () => { state.mode = "sweep"; state.sweepId = s.id; setHash(); renderRail(); loadSweep(); } }, [
        el("span", { class: "sw-dot" }),
        el("span", { class: "sw-date" }, sweepDay(s.startedAt)),
        el("span", { class: "sw-sub" }, `${sweepTime(s.startedAt)} · ${int(s.requests)} req${s.status === "finished" ? "" : ` · ${s.status}`}`),
      ]),
      many ? el("span", { class: "ab" }, [
        el("button", { class: `ab-pill a${isA ? " on" : ""}`, title: `Use ${sweepDay(s.startedAt)} as A, the before`, "aria-pressed": isA ? "true" : "false", onclick: () => pick("before", s.id) }, "A"),
        el("button", { class: `ab-pill b${isB ? " on" : ""}`, title: `Use ${sweepDay(s.startedAt)} as B, the after`, "aria-pressed": isB ? "true" : "false", onclick: () => pick("after", s.id) }, "B"),
      ]) : null,
    ]);
  });
  return el("div", { class: "sweeps" }, [
    el("div", { class: "sweeps-head" }, [
      el("span", {}, "Sweeps"),
      many ? el("span", { class: "seg" }, [
        el("button", { class: !comparing ? "on" : "", onclick: () => { if (!comparing) return; state.mode = "sweep"; setHash(); renderRail(); loadSweep(); } }, "Open"),
        el("button", { class: comparing ? "on" : "", onclick: () => { if (comparing) return; state.mode = "compare"; setHash(); renderRail(); loadCompare(project); } }, "Compare"),
      ]) : null,
    ]),
    el("ol", { class: "timeline" }, rows),
  ]);
}

async function loadSweep() {
  const project = state.projects.find((p) => p.id === state.active);
  if (!project) {
    $("#view").replaceChildren(el("div", { class: "content" }, el("div", { class: "empty", html: "No projects yet. Click <b>Add project</b>: a marketplace, a list of searches and how many pages of each." })));
    return;
  }
  if (state.mode === "compare") return loadCompare(project);
  const qs = new URLSearchParams({ project: project.id });
  if (state.sweepId) qs.set("id", state.sweepId);
  state.data = await api(`/api/sweep?${qs}`);
  state.sweepId = state.data.manifest?.id || null;
  renderRail();
  render(project);
  clearTimeout(state.timer);
  if (state.data.running || state.data.manifest?.status === "running") state.timer = setTimeout(() => { loadStatus(); loadSweep(); }, 3000);
}

function compactNum(v) {
  if (v === null || v === undefined) return "—";
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`;
  if (v >= 1_000) return `${Math.round(v / 1_000)}K`;
  return int(v);
}
// Ink or white on a category color, whichever reads better.
function onColor(hex) {
  const n = parseInt(hex.slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  const lin = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b) > 0.3 ? "#0B1020" : "#FFFFFF";
}

function render(project) {
  const view = $("#view");
  const d = state.data;
  const m = d.manifest;
  const live = d.running || m?.status === "running";

  const meta = !m
    ? `${project.keywords.length} searches · ${project.amazonDomain}`
    : [`${int(project.keywords.length)} searches`, sweepDay(m.startedAt), `${d.requests} requests`, live ? "running" : m.finishedAt ? "finished" : m.status].join(" · ");

  const actions = el("div", { class: "hero-actions" }, [
    project.sweeps?.length >= 2 ? el("button", { class: "ghost", onclick: () => { state.mode = "compare"; setHash(); renderRail(); loadCompare(project); } }, "Compare sweeps") : null,
    d.running
      ? el("button", { class: "ghost", onclick: () => stopSweep() }, "Stop")
      : el("button", { class: "primary", onclick: () => startSweep(project) }, m ? "New sweep" : "Start sweep"),
    m && ["stopped", "failed"].includes(m.status) ? el("button", { class: "ghost", onclick: () => startSweep(project, m.id) }, "Resume") : null,
  ]);
  const crumb = el("div", { class: "crumb" }, [project.name, el("span", {}, " / "), "Sweep", m ? el("span", { class: "ab-readout" }, [el("b", { class: "o" }, "●"), ` ${sweepDay(m.startedAt)}`]) : null]);
  const t = d.totals;
  const hl = (cls, text) => el("mark", { class: `hl ${cls}` }, text);
  const title = !m
    ? el("h1", { class: "hero-title" }, project.name)
    : el("h1", { class: "hero-title" }, [hl("teal", int(t.organicProducts)), ` products on the ${project.amazonDomain} shelf, selling at least `, hl("purple", compactNum(t.salesFloor)), " units a month"]);
  const hero = el("div", { class: `hero${m ? "" : " compact"}` }, [
    el("div", { class: "hero-top" }, [crumb, actions]),
    title,
    el("p", { class: "hero-sub" }, meta),
  ]);
  const content = el("div", { class: `content${m ? " overlap" : ""}` });
  view.replaceChildren(hero, content);

  if (!m) {
    content.append(section("block", [
      el("div", { class: "empty" }, [
        "No sweep yet. ",
        el("b", {}, "Start sweep"),
        ` sends one request per search and page (${project.plan.maxRequests} max) and saves responses to `,
        el("code", {}, `.data/sweeps/${project.id}/`),
        ". Or run ",
        el("code", {}, `npm run sweep -- --project=${project.id}`),
        "."
      ])
    ]));
    return;
  }

  hero.append(treemapBlock(d));
  content.append(sellersStrip(d));
  content.append(depthCard(d));

  content.append(section("block", [
    el("div", { class: "block-head" }, [el("h2", { class: "sec-title" }, [el("i", { class: "glyph purple" }), "Searches"]), el("span", { class: "block-note" }, "Click a search to filter the products")]),
    el("div", { id: "kw-table" })
  ]));
  renderKeywords();

  content.append(el("section", { class: "block grid-block", id: "products" }, [
    el("div", { class: "block-head" }, [el("h2", { class: "sec-title" }, [el("i", { class: "glyph teal" }), "Products"])]),
    filtersBar(project),
    el("div", { id: "table" })
  ]));
  renderTable();
}

// Squarified treemap (Bruls et al.) in a virtual W x H box; tiles are positioned in percent.
function squarify(items, W, H) {
  const total = items.reduce((s, i) => s + i.v, 0) || 1;
  let rest = items.map((i) => ({ ...i, a: (i.v / total) * W * H }));
  const out = [];
  let x = 0, y = 0, w = W, h = H;
  while (rest.length) {
    const short = Math.min(w, h);
    const worst = (r, s) => { const mx = Math.max(...r.map((i) => i.a)), mn = Math.min(...r.map((i) => i.a)); return Math.max((short * short * mx) / (s * s), (s * s) / (short * short * mn)); };
    let row = [], sum = 0, best = Infinity;
    while (rest.length) {
      const next = [...row, rest[0]], s = sum + rest[0].a, wst = worst(next, s);
      if (row.length && wst > best) break;
      row = next; sum = s; best = wst; rest.shift();
    }
    const thick = sum / short;
    if (w >= h) { let yy = y; for (const i of row) { const hh = i.a / thick; out.push({ ...i, x, y: yy, w: thick, h: hh }); yy += hh; } x += thick; w -= thick; }
    else { let xx = x; for (const i of row) { const ww = i.a / thick; out.push({ ...i, x: xx, y, w: ww, h: thick }); xx += ww; } y += thick; h -= thick; }
  }
  return out;
}

// Sales floor by group, on the night band: one tile per group, area = units a month, color = category.
function treemapBlock(d) {
  const rows = d.groups.filter((g) => g.group || d.groups.length === 1).sort((a, b) => b.salesFloor - a.salesFloor);
  const total = rows.reduce((s, g) => s + g.salesFloor, 0) || 1;
  const W = 1000, H = 230;
  const tiles = squarify(rows.map((g) => ({ g, v: Math.max(1, g.salesFloor) })), W, H);
  const map = el("div", { class: "tmap" }, tiles.map(({ g, x, y, w, h }) => {
    const c = catColor(g.group);
    const pw = (w / W) * 1112, ph = (h / H) * 240;
    const big = pw > 120 && ph > 95, mid = !big && pw > 78 && ph > 50;
    const share = (g.salesFloor / total) * 100;
    return el("button", {
      class: `tile${big ? " big" : mid ? " mid" : ""}${state.filters.group === "all" || state.filters.group === g.group ? "" : " dim"}`,
      "data-group": g.group,
      style: `left:${(x / W) * 100}%;top:${(y / H) * 100}%;width:${(w / W) * 100}%;height:${(h / H) * 100}%;--c:${c};--tc:${onColor(c)}`,
      title: `${g.group}: ${int(g.salesFloor)} units a month (floor) across ${int(g.products)} products and ${g.keywords} searches, median price ${money(g.medianPrice)}, ${pct(g.sponsoredRows, g.rows)} ads`,
      onclick: () => { state.filters.group = state.filters.group === g.group ? "all" : g.group; state.filters.keyword = "all"; state.limit = 100; renderKeywords(); renderTable(); const sel = $("#f-group"); if (sel) sel.value = state.filters.group; tilesRefresh(); },
    }, [
      el("span", { class: "tile-name" }, g.group || "(all)"),
      el("span", { class: "tile-val" }, compactNum(g.salesFloor)),
      el("span", { class: "tile-share" }, `${share.toFixed(share < 10 ? 1 : 0)}%`),
    ]);
  }));
  return el("div", { class: "tmap-wrap" }, [
    el("div", { class: "hist-head" }, [
      el("div", { class: "hist-title" }, "Sales floor by group"),
      el("div", { class: "hist-legend" }, el("span", {}, "Units a month, at least. Tile area = share of the total. Click a group to filter below.")),
      el("span", { class: "bin-chip-slot", id: "tm-chip" }),
    ]),
    map,
  ]);
}
function tilesRefresh() {
  const g = state.filters.group;
  document.querySelectorAll(".tmap .tile").forEach((n) => n.classList.toggle("dim", g !== "all" && n.dataset.group !== g));
}

// The signature element on the sweep page: the biggest sellers standing on the plank, each with a tag in its group color.
function sellersStrip(d) {
  const seen = new Set();
  const picks = [];
  const pool = d.products.filter((p) => p.thumbnail && p.salesFloor).sort((a, b) => b.salesFloor - a.salesFloor || (b.reviews || 0) - (a.reviews || 0));
  for (const p of pool) {
    const a = p.appearances[0];
    if (!a || seen.has(a.keyword)) continue; // one per search, so the shelf is not eight yoga mats
    seen.add(a.keyword);
    picks.push(p);
    if (picks.length === 8) break;
  }
  const items = picks.map((p) => {
    const a = p.appearances[0], c = catColor(a.group);
    return el("button", { class: "shelf-item", title: `${p.title}\n${intCompact(p.salesFloor)} bought in the past month · ${a.group || ""}`, onclick: () => { state.filters.search = p.asin; const i = $("#f-search"); if (i) i.value = p.asin; state.limit = 100; renderTable(); $("#products")?.scrollIntoView({ behavior: "smooth", block: "start" }); } }, [
      el("span", { class: "shelf-photo" }, el("img", { src: hiRes(p.thumbnail), alt: "", loading: "lazy" })),
      el("span", { class: "tag-string" }),
      el("span", { class: "tag-wrap" }, el("span", { class: "price-tag cat", style: `--c:${c};--tc:${onColor(c)}` }, [
        el("b", {}, `${intCompact(p.salesFloor)}/mo`),
        el("span", {}, a.keyword),
      ])),
    ]);
  });
  return el("section", { class: "shelf-card", id: "shelf-strip" }, [
    el("div", { class: "shelf-head" }, [
      el("h2", { class: "sec-title" }, [el("i", { class: "glyph amber" }), "Biggest sellers"]),
      el("span", { class: "shelf-note" }, "Most bought in the past month, one per search. Click one to find it below"),
    ]),
    el("div", { class: "shelf" }, [el("div", { class: "shelf-row" }, items), el("div", { class: "plank" })]),
  ]);
}

// Page depth: where the sales sit. One bar split in three purples, labels inside.
function depthCard(d) {
  const t = d.totals;
  const shades = ["#4F39F7", "#8C51FF", "#B99BFF"];
  const pages = d.pageDepth;
  const tot = pages.reduce((s, p) => s + p.salesFloor, 0) || 1;
  const stat = (big, label) => el("div", { class: "dstat" }, [el("b", {}, big), el("span", {}, label)]);
  return el("section", { class: "block depth" }, [
    el("div", { class: "block-head" }, [el("h2", { class: "sec-title" }, [el("i", { class: "glyph purple" }), "Page depth"]), el("span", { class: "block-note" }, "Share of units a month by result page")]),
    el("div", { class: "depth-grid" }, [
      el("div", {}, [
        el("div", { class: "stack" }, pages.map((p, i) => el("div", { class: "seg-bar", style: `flex:${Math.max(p.salesFloor, tot * 0.1)};background:${shades[i % 3]};color:${i === 2 ? "#0B1020" : "#fff"}`, title: `Page ${p.page}: ${int(p.products)} products, ${int(p.salesFloor)}+ units a month` }, [el("b", {}, `${(p.share ?? 0).toFixed(0)}%`), i < 2 ? el("span", {}, `Page ${p.page}`) : null]))),
        el("div", { class: "stack-legend" }, pages.map((p, i) => el("div", {}, [el("i", { style: `background:${shades[i % 3]}` }), el("b", {}, `Page ${p.page}`), el("span", {}, `${int(p.products)} products · ${compactNum(p.salesFloor)}+ units`)]))),
      ]),
      el("div", { class: "dstats" }, [
        stat(pct(t.sponsoredRows, t.rows), "of listings were ads"),
        stat(pct(t.withSales, t.products), "show a sales number"),
      ]),
    ]),
  ]);
}

function keywordRows() {
  const f = state.filters;
  let rows = state.data.keywords.filter((k) => f.group === "all" || k.group === f.group);
  const { key, dir } = state.kwSort;
  return rows.sort((a, b) => {
    const va = a[key], vb = b[key];
    if (va === null || va === undefined || va === "") return 1;
    if (vb === null || vb === undefined || vb === "") return -1;
    return (typeof va === "number" ? va - vb : typeof va === "boolean" ? Number(va) - Number(vb) : String(va).localeCompare(String(vb))) * dir;
  });
}

function renderKeywords() {
  const rows = keywordRows();
  const cols = [["q", "Search"], ["products", "Products"], ["withSales", "Has number"], ["salesFloor", "Sales floor"], ["topTitle", "Biggest seller"], ["topShare", "Top share"], ["firstIsTop", "First listing"], ["medianPrice", "Median price"], ["sponsoredShare", "Ads"], ["page1Share", "Page 1"]];
  const numeric = new Set(["products", "withSales", "salesFloor", "topShare", "medianPrice", "sponsoredShare", "page1Share"]);
  const tips = { withSales: "Products showing a bought-in-the-past-month number", topShare: "Biggest seller's share of the search's sales floor", firstIsTop: "Is the first organic listing the biggest seller, or the cheapest?", page1Share: "Share of the search's sales floor that sits on page 1" };
  const th = (key, label) => el("th", { title: tips[key] || null, class: `${numeric.has(key) ? "num" : ""}${state.kwSort.key === key ? " sorted" : ""}`, onclick: () => { state.kwSort = { key, dir: state.kwSort.key === key ? -state.kwSort.dir : ["q", "topTitle"].includes(key) ? 1 : -1 }; renderKeywords(); } }, [label, state.kwSort.key === key ? el("i", { class: "sort-arrow" }, state.kwSort.dir > 0 ? "↑" : "↓") : null]);
  const table = el("table", { class: "keywords" }, [
    el("colgroup", {}, [172, 70, 84, 94, 226, 72, 116, 92, 56, 78].map((w) => el("col", { style: `width:${w}px` }))),
    el("thead", {}, el("tr", {}, cols.map(([k, l]) => th(k, l)))),
    el("tbody", {}, rows.map((k) =>
      el("tr", { class: `pick${state.filters.keyword === k.q ? " active" : ""}`, onclick: () => { state.filters.keyword = state.filters.keyword === k.q ? "all" : k.q; state.limit = 100; renderKeywords(); renderTable(); } }, [
        el("td", { class: "kw-cell" }, el("div", { class: "kw" }, [dot(k.group), el("div", {}, [el("b", {}, k.q), k.group ? el("small", {}, k.group) : null])])),
        el("td", { class: "num", title: `${k.pages} ${k.pages === 1 ? "page" : "pages"}, rows per page: ${k.rowsPerPage.join(", ")}${k.stop ? ` · stopped: ${k.stop}` : ""}` }, k.products),
        el("td", { class: "num" }, pct(k.withSales, k.products)),
        el("td", { class: "num" }, el("b", {}, int(k.salesFloor))),
        el("td", { class: "seller-cell" }, k.topTitle ? el("div", { class: "seller-row", title: k.topTitle }, [thumbOf(k.topAsin), el("span", { class: "seller-title" }, k.topTitle)]) : el("span", { class: "muted" }, "—")),
        el("td", { class: "num" }, k.topShare === null ? "—" : `${k.topShare.toFixed(0)}%`),
        el("td", { class: "first-cell" }, k.firstIsTop || k.firstIsCheapest ? [k.firstIsTop ? el("span", { class: "tag top", title: "The first listing is also the biggest seller" }, "TOP") : null, k.firstIsCheapest ? el("span", { class: "tag cheap", title: "The first listing is also the cheapest" }, "CHEAPEST") : null] : el("span", { class: "muted" }, "—")),
        el("td", { class: "num" }, money(k.medianPrice)),
        el("td", { class: "num" }, k.sponsoredShare === null ? "—" : `${k.sponsoredShare.toFixed(0)}%`),
        el("td", { class: "num" }, k.page1Share === null ? "—" : `${k.page1Share.toFixed(0)}%`),
      ]),
    )),
  ]);
  $("#kw-table").replaceChildren(el("div", { class: "scroll" }, table));
}

function filtersBar(project) {
  const f = state.filters;
  const groups = [...new Set(project.keywords.map((k) => k.group).filter(Boolean))];
  const sel = (id, label, options, key) => el("label", { class: "pick-select", for: id }, [el("span", {}, label), (() => { const s = el("select", { id, onchange: (e) => { f[key] = e.target.value; if (key === "group") { f.keyword = "all"; renderKeywords(); tilesRefresh(); } state.limit = 100; renderTable(); } }); for (const [v, t] of options) s.append(el("option", { value: v, selected: f[key] === v }, t)); return s; })()]);
  const num = (id, label, key, attrs) => el("label", { class: "pick-select", for: id }, [el("span", {}, label), el("input", { id, type: "number", min: 0, value: f[key], placeholder: attrs.ph, step: attrs.step, max: attrs.max, "aria-label": label, oninput: (e) => { f[key] = e.target.value; state.limit = 100; renderTable(); } })]);
  return el("div", { class: "toolbar" }, [
    el("div", { class: "search-box" }, [el("input", { id: "f-search", type: "search", value: f.search, placeholder: "Search products", "aria-label": "Search products", oninput: (e) => { f.search = e.target.value; state.limit = 100; renderTable(); } })]),
    groups.length ? sel("f-group", "Group", [["all", "all"], ...groups.map((g) => [g, g])], "group") : null,
    sel("f-flag", "Listing", [["all", "any"], ["organic", "organic only"], ["sponsored", "sponsored"], ["pick", "Overall Pick"], ["deal", "limited-time deal"], ["discount", "with a struck-through price"], ["nosales", "no sales number"]], "flag"),
    num("f-sales", "Min bought", "minSales", { ph: "1000" }),
    num("f-rating", "Min rating", "minRating", { ph: "4.5", step: "0.1", max: 5 }),
    num("f-reviews", "Min reviews", "minReviews", { ph: "100" }),
    num("f-price", "Max price", "maxPrice", { ph: "50" }),
    el("span", { id: "f-chip" }),
    el("span", { class: "toolbar-spacer" }),
    el("span", { class: "count", id: "f-count" }),
    el("button", { class: "outline", onclick: downloadCsv }, "Download CSV"),
  ]);
}

function passes(p, f) {
  const organic = p.bestRank !== null;
  if (f.group !== "all" && !p.appearances.some((a) => a.group === f.group)) return false;
  if (f.keyword !== "all" && !p.appearances.some((a) => a.keyword === f.keyword)) return false;
  if (f.flag === "organic" && !organic) return false;
  if (f.flag === "sponsored" && !p.appearances.some((a) => a.sponsored)) return false;
  if (f.flag === "pick" && !p.overallPick) return false;
  if (f.flag === "deal" && !p.limitedDeal) return false;
  if (f.flag === "discount" && p.discountPct === null) return false;
  if (f.flag === "nosales" && p.salesFloor !== null) return false;
  if (f.minSales !== "" && !(p.salesFloor !== null && p.salesFloor >= Number(f.minSales))) return false;
  if (f.minRating !== "" && !(p.rating !== null && p.rating >= Number(f.minRating))) return false;
  if (f.minReviews !== "" && !(p.reviews !== null && p.reviews >= Number(f.minReviews))) return false;
  if (f.maxPrice !== "" && !(p.price !== null && p.price <= Number(f.maxPrice))) return false;
  if (f.search) {
    const s = f.search.toLowerCase();
    if (![p.title, p.asin, p.brand].some((v) => String(v || "").toLowerCase().includes(s))) return false;
  }
  return true;
}

function filtered() {
  const rows = state.data.products.filter((p) => passes(p, state.filters));
  const { key, dir } = state.sort;
  return rows.sort((a, b) => {
    const va = a[key], vb = b[key];
    if (va === null || va === undefined || va === "") return 1;
    if (vb === null || vb === undefined || vb === "") return -1;
    return (typeof va === "number" ? va - vb : String(va).localeCompare(String(vb))) * dir;
  });
}

function flagTags(p) {
  const out = [];
  if (p.appearances.some((a) => a.sponsored)) out.push(el("span", { class: "tag ad", title: p.bestRank !== null ? "Sponsored, and also an organic result" : "Sponsored only" }, "AD"));
  if (p.limitedDeal) out.push(el("span", { class: "tag deal", title: "Limited-time deal" }, "DEAL"));
  if (p.coupon) out.push(el("span", { class: "tag coupon" }, "COUPON"));
  if (p.overallPick) out.push(el("span", { class: "tag plain" }, "PICK"));
  if (p.amazonsChoice) out.push(el("span", { class: "tag plain", title: "Amazon's Choice" }, "CHOICE"));
  if (p.bestseller) out.push(el("span", { class: "tag plain", title: "Best Seller" }, "BEST SELLER"));
  return out.length > 2 ? [...out.slice(0, 2), el("span", { class: "tag more", title: out.slice(2).map((x) => x.title || x.textContent).join(", ") }, `+${out.length - 2}`)] : out;
}

function renderTable() {
  const rows = filtered();
  $("#f-count").textContent = `${int(rows.length)} ${rows.length === 1 ? "product" : "products"}${rows.length !== state.data.products.length ? ` of ${int(state.data.products.length)}` : ""}`;
  const f = state.filters;
  const chips = [];
  if (f.keyword !== "all") chips.push(el("span", { class: "chip filter" }, [`Search: ${f.keyword}`, el("button", { "aria-label": "Clear search filter", onclick: () => { f.keyword = "all"; state.limit = 100; renderKeywords(); renderTable(); } }, "Clear ×")]));
  $("#f-chip").replaceChildren(...chips);
  const cols = [["title", "Product"], ["salesFloor", "Bought / mo", 1], ["price", "Price", 1], ["rating", "Rating", 1], ["reviews", "Reviews", 1], ["bestRank", "Best rank", 1], ["flags", "Labels"], ["keywords", "Searches"], ["source", ""]];
  const asc = new Set(["title", "bestRank", "price"]);
  const th = ([key, label, num]) => !label ? el("th", { class: "act-col" }) : el("th", { class: `${num ? "num" : ""}${state.sort.key === key ? " sorted" : ""}${key === "flags" ? " nosort" : ""}`, onclick: () => { if (key === "flags") return; state.sort = { key, dir: state.sort.key === key ? -state.sort.dir : asc.has(key) ? 1 : -1 }; renderTable(); } }, [label, state.sort.key === key ? el("i", { class: "sort-arrow" }, state.sort.dir > 0 ? "↑" : "↓") : null]);
  const table = el("table", { class: "grid" }, [
    el("colgroup", {}, [null, 96, 96, 70, 76, 70, 168, 130, 0].map((w) => el("col", w === null ? {} : { style: `width:${w}px` }))),
    el("thead", {}, el("tr", {}, cols.map(th))),
    el("tbody", {}, rows.slice(0, state.limit).map((p) => {
      const kws = [...new Set(p.appearances.map((a) => a.keyword))];
      const group = p.appearances[0]?.group;
      return el("tr", {}, [
        el("td", { class: "product-cell" }, el("div", { class: "product" }, [
          el("span", { class: "thumb-tile" }, p.thumbnail ? el("img", { src: hiRes(p.thumbnail), alt: "", loading: "lazy" }) : null),
          el("div", { class: "product-info" }, [
            el("a", { href: p.link || "#", target: "_blank", rel: "noopener nofollow", class: "product-name", title: p.title }, p.title),
            el("small", { class: "product-meta" }, [el("code", { class: "asin" }, p.asin), p.brand ? el("span", {}, ` · ${p.brand}`) : null, group ? el("span", { class: "meta-group" }, [dot(group), group]) : null]),
          ]),
        ])),
        el("td", { class: "num" }, p.salesFloor === null ? el("span", { class: "muted", title: "Amazon did not print a number" }, "not shown") : el("span", { class: "sales", title: p.salesText }, `${int(p.salesFloor)}+`)),
        el("td", { class: "num price-cell" }, [
          el("b", { class: "price-new" }, p.priceText || money(p.price)),
          p.originalPrice !== null && p.discountPct !== null ? el("small", { class: "price-sub" }, [el("s", {}, money(p.originalPrice)), el("em", {}, ` −${p.discountPct}%`)]) : null,
        ]),
        el("td", { class: "num" }, p.rating === null ? el("span", { class: "muted" }, "—") : el("span", { class: "rating" }, [el("i", {}, "★"), p.rating.toFixed(1)])),
        el("td", { class: "num muted" }, int(p.reviews)),
        el("td", { class: "num" }, p.bestRank === null ? el("span", { class: "tag ad", title: "Only seen as an ad" }, "AD") : el("b", {}, p.bestRank)),
        el("td", { class: "labels-cell" }, flagTags(p)),
        el("td", { class: "kws", title: [...new Set(p.appearances.map((a) => `${a.keyword} (p${a.page} #${a.position}${a.sponsored ? ", sponsored" : ""})`))].join("\n") }, [kws.slice(0, 2).join(", "), kws.length > 2 ? el("span", { class: "tag more" }, `+${kws.length - 2}`) : null]),
        el("td", { class: "act-col" }, el("span", { class: "row-actions" }, [el("a", { href: p.link, target: "_blank", rel: "noopener nofollow", title: "Open on Amazon", "aria-label": "Open on Amazon" }, iconExternal("Amazon")), el("a", { href: "#", title: "Raw response", "aria-label": "Raw response", onclick: (e) => { e.preventDefault(); showRaw(p); } }, iconRaw("Raw data"))])),
      ]);
    })),
  ]);
  const wrap = $("#table");
  wrap.replaceChildren(el("div", { class: "scroll" }, rows.length ? table : el("div", { class: "empty" }, "No products match these filters.")));
  if (rows.length > state.limit) wrap.append(el("div", { class: "more" }, el("button", { class: "outline", onclick: () => { state.limit += 200; renderTable(); } }, `Show more (${int(rows.length - state.limit)} left)`)));
}

async function showRaw(p) {
  return showRawFile(p.file, p.asin);
}
async function showRawFile(file, asin) {
  try {
    const raw = await api(`/api/raw?file=${encodeURIComponent(file)}`);
    const hit = (raw.response.organic_results || []).find((r) => String(r.asin) === asin) || raw.response;
    $("#raw-title").textContent = `${file} · captured ${when(raw.capturedAt)}`;
    $("#raw-body").textContent = JSON.stringify({ request: raw.params, result: hit }, null, 2);
    $("#raw-dialog").showModal();
  } catch (e) {
    notice(e.message);
  }
}

function downloadCsv() {
  const rows = filtered().map((p) => ({ ...p, keywords: [...new Set(p.appearances.map((a) => a.keyword))].join("; "), groups: [...new Set(p.appearances.map((a) => a.group))].join("; "), sponsoredAppearances: p.appearances.filter((a) => a.sponsored).length, organic: p.bestRank !== null }));
  const cols = ["asin", "title", "brand", "salesFloor", "salesText", "badge", "price", "originalPrice", "discountPct", "rating", "reviews", "bestRank", "organic", "sponsoredAppearances", "overallPick", "amazonsChoice", "bestseller", "limitedDeal", "coupon", "offersCount", "lowestOffer", "availability", "keywords", "groups", "link"];
  const esc = (v) => {
    let s = v === null || v === undefined ? "" : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [cols.join(","), ...rows.map((r) => cols.map((c) => esc(r[c])).join(","))].join("\n") + "\n";
  const m = state.data.manifest;
  const a = el("a", { href: URL.createObjectURL(new Blob([csv], { type: "text/csv" })), download: `shelf-${m.project}-${m.startedAt.slice(0, 10)}.csv` });
  document.body.append(a);
  a.click();
  a.remove();
}

async function startSweep(project, resume = null) {
  const msg = resume
    ? `Resume this sweep? It continues from the first unfinished search. Each request costs 1 credit.`
    : `Start a new sweep of ${project.name} on ${project.amazonDomain}? ${project.plan.keywords} searches, at most ${project.plan.maxRequests} requests (1 credit each).`;
  if (!confirm(msg)) return;
  try {
    const { id } = await api("/api/sweep", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ project: project.id, resume }) });
    state.sweepId = id;
    notice("");
    await loadProjects();
  } catch (e) {
    notice(e.message);
  }
}

async function stopSweep() {
  try {
    await api("/api/sweep/stop", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: state.sweepId }) });
    notice("Sweep stopping after the requests in flight. Everything already saved stays on disk.", true);
  } catch (e) {
    notice(e.message);
  }
}


// ---- Compare: two sweeps of one project, product by product ----

const day = (iso) => (iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "");
const signed = (v) => (v === null || v === undefined ? "—" : `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(1)}%`);
const signedInt = (v) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(Math.round(v))}%`;
const share1 = (n, d) => (d ? Math.round((n / d) * 1000) / 10 : null);

async function loadCompare(project) {
  const qs = new URLSearchParams({ project: project.id });
  if (state.cmp.before) qs.set("before", state.cmp.before);
  if (state.cmp.after) qs.set("after", state.cmp.after);
  try {
    state.cmp.data = await api(`/api/compare?${qs}`);
  } catch (e) {
    state.mode = "sweep";
    setHash();
    notice(e.message);
    return loadSweep();
  }
  state.cmp.before = state.cmp.data.before.id;
  state.cmp.after = state.cmp.data.after.id;
  clearTimeout(state.timer);
  renderRail();
  renderCompare(project);
}

// The finding, built from the totals. Numbers sit on a highlighter bar (teal = cheaper, coral = dearer, amber = fake deal).
function findingHeadline(c) {
  const t = c.totals;
  const hl = (cls, text) => el("mark", { class: `hl ${cls}` }, text);
  if (!t.matched) return el("h1", { class: "hero-title" }, "No products priced on both dates.");
  const cheaperShare = (t.cheaper / t.matched) * 100, dearerShare = (t.dearer / t.matched) * 100;
  const parts = [];
  if (cheaperShare >= dearerShare) parts.push(hl("teal", `${cheaperShare.toFixed(cheaperShare >= 99.95 || cheaperShare < 10 ? 1 : 0)}%`), " of the shelf got cheaper");
  else parts.push(hl("coral", `${dearerShare.toFixed(0)}%`), " of the shelf got dearer");
  if (t.withStrike && t.strikeNotCheaper) {
    // "1 in N" reads well for a minority; past 40% it rounds badly (95% became "Every"), so say the share instead.
    const share = t.strikeNotCheaper / t.withStrike;
    if (t.strikeNotCheaper >= t.withStrike) parts.push(". Every ", hl("amber", "struck-through price"), " was not a drop.");
    else if (share > 0.4) parts.push(", but ", hl("amber", `${Math.round(share * 100)}%`), " of struck-through prices weren't a real drop.");
    else parts.push(", but ", hl("amber", `1 in ${Math.round(1 / share)}`), " struck-through prices weren't a real drop.");
  } else parts.push(".");
  return el("h1", { class: "hero-title" }, parts);
}

// Price-change histogram. 23 slots: <=-50, ten 5-point bins to 0, "same" (within tolerance), ten bins to +50, >=+50.
function slotOf(r) {
  if (r.verdict === "same") return 11;
  if (r.changePct < 0) return r.changePct <= -50 ? 0 : Math.floor(r.changePct / 5) + 11;
  return r.changePct >= 50 ? 22 : Math.floor(r.changePct / 5) + 12;
}
const fmtEdge = (v) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v)}%`;
function slotLabel(s, tol) {
  if (s === 0) return "−50% or lower";
  if (s === 22) return "+50% or higher";
  if (s === 11) return `About the same (within ±${tol}%)`;
  if (s < 11) { const lo = (s - 11) * 5; return `${fmtEdge(lo)} to ${fmtEdge(s === 10 ? -tol : lo + 5)}`; }
  const lo = (s - 12) * 5;
  return `${fmtEdge(s === 12 ? tol : lo)} to ${fmtEdge(lo + 5)}`;
}
const slotKind = (s) => (s < 11 ? "cheaper" : s === 11 ? "same" : "dearer");
function xOfChange(v, tol) {
  if (Math.abs(v) < tol) return 11.5;
  if (v <= -50) return 0.5;
  if (v >= 50) return 22.5;
  if (v < 0) { const i = Math.floor(v / 5), lo = i * 5, hi = i === -1 ? -tol : lo + 5; return i + 11 + Math.min(1, Math.max(0, (v - lo) / (hi - lo))); }
  const i = Math.floor(v / 5), lo = i === 0 ? tol : i * 5;
  return i + 12 + Math.min(1, Math.max(0, (v - lo) / (i * 5 + 5 - lo)));
}

function histogram(c, project) {
  const t = c.totals, tol = t.tolerancePct ?? 1;
  const bins = Array.from({ length: 23 }, (_, s) => ({ s, n: 0, fake: 0, kind: slotKind(s) }));
  for (const r of c.rows) { const b = bins[slotOf(r)]; b.n += 1; if (r.strikeNotCheaper) b.fake += 1; }
  // Scale to the tallest changed bin. "About the same" is usually far taller, so it gets a broken bar with its count on top.
  const max = Math.max(1, ...bins.filter((b) => b.kind !== "same").map((b) => b.n));
  const mag = 10 ** Math.floor(Math.log10(max));
  const top = Math.ceil((max / mag) * 2) / 2 * mag;
  const hottest = bins.filter((b) => b.kind !== "same").sort((a, b) => b.n - a.n)[0];
  const pctX = (slot) => `${(slot / 23) * 100}%`;
  const tip = el("div", { class: "hist-tip", hidden: true });
  const plot = el("div", { class: "hist-bars" });
  const grow = !c.__drawn;
  c.__drawn = true;
  bins.forEach((b, i) => {
    const broken = b.n > top;
    const h = broken ? 100 : (b.n / top) * 100;
    const bar = el("i", { class: `bar ${b.kind}${b === hottest ? " glow" : ""}${broken ? " broken" : ""}`, style: `height:${h}%;${grow ? `animation-delay:${i * 15}ms` : "animation:none"}` });

    if (b.fake) bar.append(el("i", { class: "fake", style: `height:${Math.min(100, (b.fake / b.n) * 100)}%` }));
    const col = el("button", {
      class: `bin ${b.kind}${state.cmp.filters.bin === b.s ? " sel" : ""}`,
      "data-slot": b.s,
      "aria-label": `${slotLabel(b.s, tol)}: ${int(b.n)} products`,
      onmouseenter: () => showTip(b),
      onmousemove: (e) => moveTip(e),
      onmouseleave: () => (tip.hidden = true),
      onclick: () => {
        state.cmp.filters.bin = state.cmp.filters.bin === b.s ? null : b.s;
        state.cmp.limit = 100;
        syncBins(); renderCompareTable();
        if (state.cmp.filters.bin !== null) $("#cmp-products")?.scrollIntoView({ behavior: "smooth", block: "start" });
      },
    }, [bar, broken ? el("b", { class: "bar-count", title: "Off the chart's scale" }, int(b.n)) : null]);
    plot.append(col);
  });
  function showTip(b) {
    tip.replaceChildren(el("b", {}, slotLabel(b.s, tol)), el("span", {}, `${int(b.n)} products · ${share1(b.n, t.matched)}%`), b.fake ? el("span", { class: "amber" }, `${int(b.fake)} with a struck-through price, not cheaper`) : null);
    tip.hidden = false;
    tip.dataset.kind = b.kind;
  }
  function moveTip(e) {
    const host = tip.parentElement.getBoundingClientRect();
    const x = e.clientX - host.left, w = tip.offsetWidth;
    tip.style.left = `${Math.min(host.width - w - 4, Math.max(4, x - w / 2))}px`;
    tip.style.top = `${Math.max(0, e.clientY - host.top - tip.offsetHeight - 16)}px`;
  }
  const grid = [1, 0.5, 0].map((f) => el("div", { class: "hist-line", style: `bottom:${f * 100}%` }, el("span", {}, f === 0 ? "0" : int(top * f))));
  const med = t.medianChangePct;
  const medianEl = med === null || med === undefined ? null : el("div", { class: "hist-median", style: `left:${pctX(xOfChange(med, tol))}` }, el("span", {}, `median ${signed(med)}`));
  const axisLabels = [[1, "−50"], [3, "−40"], [5, "−30"], [7, "−20"], [9, "−10"], [11.5, "0"], [14, "+10"], [16, "+20"], [18, "+30"], [20, "+40"], [22, "+50"]];
  const axis = el("div", { class: "hist-axis" }, [...axisLabels.map(([s, l]) => el("span", { style: `left:${pctX(s)}` }, `${l}%`)), el("em", {}, "price change per product, Oct → Nov")]);
  axis.lastChild.textContent = `price change, ${day(c.before.startedAt)} → ${day(c.after.startedAt)}`;
  return el("div", { class: "hist" }, [
    el("div", { class: "hist-head" }, [
      el("div", { class: "hist-title" }, "How each product's price moved"),
      el("div", { class: "hist-legend" }, [
        el("span", {}, [el("i", { class: "lg cheaper" }), "Cheaper"]),
        el("span", {}, [el("i", { class: "lg same" }), "Same"]),
        el("span", {}, [el("i", { class: "lg dearer" }), "Dearer"]),
        el("span", {}, [el("i", { class: "lg fake" }), "Struck-through, not cheaper"]),
      ]),
      el("span", { class: "bin-chip-slot", id: "hist-chip" }),
    ]),
    el("div", { class: "hist-plot" }, [...grid, plot, medianEl, tip]),
    axis,
  ]);
}
function syncBins() {
  const sel = state.cmp.filters.bin;
  document.querySelectorAll(".hist .bin").forEach((n) => n.classList.toggle("sel", Number(n.dataset.slot) === sel));
  document.querySelector(".hist-bars")?.classList.toggle("has-sel", sel !== null);
  renderBinChips();
}
function renderBinChips() {
  const f = state.cmp.filters, tol = state.cmp.data.totals.tolerancePct ?? 1;
  const chip = f.bin === null ? null : el("span", { class: `chip filter ${slotKind(f.bin)}` }, [
    `Price change ${slotLabel(f.bin, tol)}`,
    el("button", { onclick: () => { f.bin = null; state.cmp.limit = 100; syncBins(); renderCompareTable(); }, "aria-label": "Clear filter" }, "Clear filter ×"),
  ]);
  for (const slot of ["#hist-chip", "#tb-chip"]) { const host = $(slot); if (host) host.replaceChildren(...(chip ? [chip.cloneNode(true)] : [])); }
  document.querySelectorAll(".chip.filter button").forEach((b) => (b.onclick = () => { f.bin = null; state.cmp.limit = 100; syncBins(); renderCompareTable(); }));
}

// The signature element: products standing on a shelf plank, each with a price tag hanging below.
function shelfStrip(c) {
  const which = state.cmp.shelf;
  const dir = which === "rises" ? -1 : 1;
  const pool = c.rows.filter((r) => r.thumbnail && r.priceBefore >= 10 && (which === "rises" ? r.verdict === "dearer" : r.verdict === "cheaper"));
  const picks = (dir === 1 ? pool : [...pool].reverse()).slice(0, 8);
  const tab = (id, label) => el("button", { class: state.cmp.shelf === id ? "on" : "", onclick: () => { state.cmp.shelf = id; $("#shelf-strip").replaceWith(shelfStrip(c)); } }, label);
  const items = picks.map((r) => el("button", { class: `shelf-item ${r.verdict}`, title: `${r.title}\n${money(r.priceBefore)} → ${money(r.priceAfter)}`, onclick: () => { state.cmp.filters.search = r.asin; const i = $("#c-search"); if (i) i.value = r.asin; state.cmp.limit = 100; renderCompareTable(); $("#cmp-products")?.scrollIntoView({ behavior: "smooth", block: "start" }); } }, [
    el("span", { class: "shelf-photo" }, el("img", { src: hiRes(r.thumbnail), alt: "", loading: "lazy" })),
    el("span", { class: "tag-string" }),
    el("span", { class: "tag-wrap" }, el("span", { class: `price-tag ${r.verdict}` }, [
      el("b", {}, signedInt(r.changePct)),
      el("span", {}, `${moneyShort(r.priceBefore).replace(/[.,]00$/, "")} → ${moneyShort(r.priceAfter)}`),
    ])),
  ]));
  return el("section", { class: "shelf-card", id: "shelf-strip" }, [
    el("div", { class: "shelf-head" }, [
      el("h2", { class: "sec-title" }, [el("i", { class: `glyph ${which === "rises" ? "coral" : "teal"}` }), which === "rises" ? "Biggest rises" : "Biggest drops"]),
      el("span", { class: "shelf-note" }, "Click a product to find it below"),
      el("span", { class: "seg light" }, [tab("drops", "Drops"), tab("rises", "Rises")]),
    ]),
    el("div", { class: "shelf" }, [el("div", { class: "shelf-row" }, items.length ? items : el("div", { class: "empty" }, "Nothing priced at 10 or more on both dates.")), el("div", { class: "plank" })]),
  ]);
}

function evidenceCards(c) {
  const t = c.totals, bDay = day(c.before.startedAt), aDay = day(c.after.startedAt);
  const fmt = (v) => (v === null || v === undefined ? "—" : `${v}%`);
  const bars = (rows, scale) => el("div", { class: "mini" }, rows.map(([label, v, cls]) => el("div", { class: "mini-row" }, [
    el("span", { class: "mini-label" }, label),
    el("span", { class: "mini-track" }, el("i", { class: cls, style: `width:${v === null || v === undefined ? 0 : Math.max(2, (Math.abs(v) / scale) * 100)}%` })),
    el("span", { class: "mini-val" }, fmt(v === null || v === undefined ? null : Math.abs(v))),
  ])));
  const card = (tone, label, big, bodyEl, foot) => el("article", { class: `ev ${tone}` }, [
    el("div", { class: "ev-label" }, label),
    el("div", { class: "ev-big" }, big),
    bodyEl,
    foot ? el("div", { class: "ev-foot" }, foot) : null,
  ]);
  const adv = t.medianAdvertisedPct, real = t.medianRealPct;
  return el("div", { class: "evidence" }, [
    card("amber", "Products with a deal badge", `${fmt(t.dealShareBefore)} → ${fmt(t.dealShareAfter)}`, bars([[bDay, t.dealShareBefore, "before"], [aDay, t.dealShareAfter, "amber"]], 100), `${int(t.dealAfter)} of ${int(t.matched)} products on both dates carry one now, up from ${int(t.dealBefore)}`),
    card("amber", "Products with a struck-through price", `${fmt(t.strikeShareBefore)} → ${fmt(t.strikeShareAfter)}`, bars([[bDay, t.strikeShareBefore, "before"], [aDay, t.strikeShareAfter, "amber"]], 100),
      t.withStrike ? `${int(t.strikeNotCheaper)} of ${int(t.withStrike)} weren't cheaper than ${bDay}` : null),
    card("versus", "Advertised discount vs real change", el("span", {}, [el("em", { class: "coral" }, adv === null || adv === undefined ? "—" : `−${adv}%`), el("small", {}, " vs "), el("em", { class: "teal" }, real === null || real === undefined ? "—" : `${real > 0 ? "−" : "+"}${Math.abs(real)}%`)]),
      bars([["Advertised", adv, "coral"], ["Real", real, "teal"]], Math.max(adv || 0, Math.abs(real || 0), 1)), "Median, among products with a struck-through price"),
    card("purple", "Listings that were ads", `${fmt(t.sponsoredShareBefore)} → ${fmt(t.sponsoredShareAfter)}`, bars([[bDay, t.sponsoredShareBefore, "before"], [aDay, t.sponsoredShareAfter, "purple"]], Math.max(t.sponsoredShareBefore || 0, t.sponsoredShareAfter || 0, 1) * 1.6), `Share of all listings across ${int(t.searches)} searches`),
  ]);
}

function shelfMoved(c) {
  const t = c.totals;
  if (!t.searches) return null;
  const one = (n, text) => el("div", { class: "moved-item" }, [
    el("b", {}, `${Math.round((n / t.searches) * 100)}%`),
    el("div", {}, [el("span", { class: "moved-text" }, text), el("span", { class: "moved-track" }, el("i", { style: `width:${(n / t.searches) * 100}%` }))]),
  ]);
  return el("div", { class: "moved" }, [
    el("div", { class: "moved-title" }, "The shelf moved"),
    one(t.firstChanged, `New #1 organic listing in ${int(t.firstChanged)} of ${int(t.searches)} searches`),
    one(t.topChanged, `New best seller in ${int(t.topChanged)} of ${int(t.searches)} searches`),
  ]);
}

function renderCompare(project) {
  const view = $("#view");
  const c = state.cmp.data;
  const t = c.totals;
  const bDay = day(c.before.startedAt), aDay = day(c.after.startedAt);
  const sub = [`${int(t.matched)} products on both dates`, project.amazonDomain, `${bDay} → ${aDay}`, t.medianChangePct !== null && t.medianChangePct !== undefined ? `median ${signed(t.medianChangePct)}` : null].filter(Boolean).join(" · ");

  const hero = el("div", { class: "hero" }, [
    el("div", { class: "hero-top" }, [
      el("div", { class: "crumb" }, [project.name, el("span", {}, " / "), "Compare", el("span", { class: "ab-readout" }, [el("b", { class: "a" }, "A"), ` ${bDay}`, el("span", {}, " → "), el("b", { class: "b" }, "B"), ` ${aDay}`])]),
      el("div", { class: "hero-actions" }, [
        el("button", { class: "ghost", onclick: () => { state.mode = "sweep"; setHash(); renderRail(); loadSweep(); } }, "Back to sweep"),
        el("button", { class: "ghost", onclick: downloadCompareCsv }, "Export CSV"),
      ]),
    ]),
    findingHeadline(c),
    el("p", { class: "hero-sub" }, sub),
    histogram(c, project),
  ]);
  const content = el("div", { class: "content overlap" });
  view.replaceChildren(hero, content);

  content.append(shelfStrip(c), evidenceCards(c), shelfMoved(c));

  content.append(section("block", [
    el("div", { class: "block-head" }, [el("h2", { class: "sec-title" }, [el("i", { class: "glyph purple" }), "By group"]), el("span", { class: "block-note" }, "Click a group to filter the products")]),
    el("div", { id: "cmp-groups" }),
  ]));
  renderCompareGroups();

  content.append(el("section", { class: "block grid-block", id: "cmp-products" }, [
    el("div", { class: "block-head" }, [el("h2", { class: "sec-title" }, [el("i", { class: "glyph teal" }), "Products"])]),
    compareFilters(project),
    el("div", { id: "cmp-table" }),
  ]));
  renderCompareTable();
  renderBinChips();
}

const TIERS = {
  cheaper: ["#F2FBFA", "#CCF1EC", "#A9E8DF", "#8FE0D6"],
  dearer: ["#FFF1F0", "#FFD6D3", "#FFBDB8", "#FFA8A2"],
  amber: ["#FFF7E6", "#FFEBC2", "#FFDD94", "#FFCC66"],
};
function heat(kind, v, min, max) {
  if (v === null || v === undefined || !isFinite(v)) return "";
  const t = max > min ? (v - min) / (max - min) : 0.5;
  return `background:${TIERS[kind][Math.min(3, Math.floor(t * 4))]}`;
}

function renderCompareGroups() {
  const c = state.cmp.data;
  const rows = c.groups.filter((g) => g.group || c.groups.length === 1);
  const f = state.cmp.filters;
  const range = (fn) => { const v = rows.map(fn).filter((x) => x !== null && isFinite(x)); return [Math.min(...v), Math.max(...v)]; };
  const ch = range((g) => (g.cheaper / g.matched) * 100), de = range((g) => (g.dearer / g.matched) * 100), nc = range((g) => (g.withStrike ? (g.strikeNotCheaper / g.withStrike) * 100 : null));
  const th = (label, num) => el("th", { class: num ? "num" : "" }, label);
  const table = el("table", { class: "heat" }, [
    el("thead", {}, el("tr", {}, [th("Group"), th("Products", 1), th("Cheaper · same · dearer"), th("Cheaper", 1), th("Dearer", 1), th("Median change", 1), th("Struck-through", 1), th("Not cheaper", 1), th("Deal badge", 1)])),
    el("tbody", {}, rows.map((g) => {
      const cp = (g.cheaper / g.matched) * 100, dp = (g.dearer / g.matched) * 100, sp = (g.same / g.matched) * 100;
      const ncp = g.withStrike ? (g.strikeNotCheaper / g.withStrike) * 100 : null;
      return el("tr", { class: `pick${f.group === g.group ? " active" : ""}`, onclick: () => { f.group = f.group === g.group ? "all" : g.group; const sel = $("#c-group"); if (sel) sel.value = f.group; state.cmp.limit = 100; renderCompareGroups(); renderCompareTable(); } }, [
        el("td", { class: "group" }, [dot(g.group), g.group || "(all)"]),
        el("td", { class: "num muted" }, int(g.matched)),
        el("td", {}, el("span", { class: "split", title: `${cp.toFixed(1)}% cheaper, ${sp.toFixed(1)}% same, ${dp.toFixed(1)}% dearer` }, [el("i", { class: "cheaper", style: `width:${cp}%` }), el("i", { class: "same", style: `width:${sp}%` }), el("i", { class: "dearer", style: `width:${dp}%` })])),
        el("td", { class: "num cell", style: heat("cheaper", cp, ch[0], ch[1]) }, `${cp.toFixed(1)}%`),
        el("td", { class: "num cell", style: heat("dearer", dp, de[0], de[1]) }, `${dp.toFixed(1)}%`),
        el("td", { class: "num" }, g.medianChangePct === null ? "—" : el("span", { class: `chip-tag ${g.medianChangePct < 0 ? "cheaper" : g.medianChangePct > 0 ? "dearer" : "same"}` }, signed(g.medianChangePct))),
        el("td", { class: "num muted" }, pct(g.withStrike, g.matched)),
        el("td", { class: "num cell", style: heat("amber", ncp, nc[0], nc[1]) }, ncp === null ? "—" : `${ncp.toFixed(1)}%`),
        el("td", { class: "num" }, el("span", { class: "deal-shift" }, [pct(g.dealBefore, g.matched), el("i", {}, "→"), el("b", {}, pct(g.dealAfter, g.matched))])),
      ]);
    })),
  ]);
  $("#cmp-groups").replaceChildren(el("div", { class: "scroll" }, table));
}

function compareFilters(project) {
  const f = state.cmp.filters;
  const groups = [...new Set(project.keywords.map((k) => k.group).filter(Boolean))];
  const sel = (id, label, options, key) => el("label", { class: "pick-select", for: id }, [el("span", {}, label), (() => { const s = el("select", { id, onchange: (e) => { f[key] = e.target.value; state.cmp.limit = 100; if (key === "group") renderCompareGroups(); renderCompareTable(); } }); for (const [v, t] of options) s.append(el("option", { value: v, selected: f[key] === v }, t)); return s; })()]);
  return el("div", { class: "toolbar" }, [
    el("div", { class: "search-box" }, [el("input", { id: "c-search", type: "search", value: f.search, placeholder: "Search products", "aria-label": "Search products", oninput: (e) => { f.search = e.target.value; state.cmp.limit = 100; renderCompareTable(); } })]),
    sel("c-verdict", "Price", [["all", "any"], ["cheaper", "cheaper"], ["dearer", "dearer"], ["same", "the same"]], "verdict"),
    sel("c-flag", "Label", [["all", "any"], ["strike", "struck-through after"], ["strikeNotCheaper", "struck-through, not cheaper"], ["listRaised", "struck-through raised or new"], ["newDeal", "new deal badge"], ["lostDeal", "deal badge gone"], ["coupon", "coupon after"], ["organic", "organic on both dates"]], "flag"),
    groups.length ? sel("c-group", "Group", [["all", "all"], ...groups.map((g) => [g, g])], "group") : null,
    (() => {
      const opts = [["changePct:1", "biggest drop"], ["changePct:-1", "biggest rise"], ["advertisedPct:-1", "discount"], ["priceAfter:-1", "price ↓"], ["priceAfter:1", "price ↑"], ["rankAfter:1", "rank"], ["salesAfter:-1", "bought / mo"], ["title:1", "name"]];
      const cur = `${state.cmp.sort.key}:${state.cmp.sort.dir}`;
      const s = el("select", { id: "c-sort", onchange: (e) => { const [key, dir] = e.target.value.split(":"); state.cmp.sort = { key, dir: Number(dir) }; renderCompareTable(); } });
      for (const [v, l] of opts) s.append(el("option", { value: v, selected: v === cur }, l));
      return el("label", { class: "pick-select", for: "c-sort" }, [el("span", {}, "Sort"), s]);
    })(),
    el("span", { id: "tb-chip" }),
    el("span", { class: "toolbar-spacer" }),
    el("span", { class: "count", id: "c-count" }),
    el("button", { class: "outline", onclick: downloadCompareCsv }, "Export CSV"),
  ]);
}

function comparePasses(r, f) {
  if (f.verdict !== "all" && r.verdict !== f.verdict) return false;
  if (f.group !== "all" && r.group !== f.group) return false;
  if (f.bin !== null && f.bin !== undefined && slotOf(r) !== f.bin) return false;
  if (f.flag === "strike" && r.advertisedPct === null) return false;
  if (f.flag === "strikeNotCheaper" && !r.strikeNotCheaper) return false;
  if (f.flag === "listRaised" && !r.listRaised) return false;
  if (f.flag === "newDeal" && !(r.dealAfter && !r.dealBefore)) return false;
  if (f.flag === "lostDeal" && !(r.dealBefore && !r.dealAfter)) return false;
  if (f.flag === "coupon" && !r.couponAfter) return false;
  if (f.flag === "organic" && (r.sponsoredBefore || r.sponsoredAfter)) return false;
  if (f.search) {
    const s = f.search.toLowerCase();
    if (![r.title, r.asin, r.brand, r.keyword].some((v) => String(v || "").toLowerCase().includes(s))) return false;
  }
  return true;
}

function compareFiltered() {
  const rows = state.cmp.data.rows.filter((r) => comparePasses(r, state.cmp.filters));
  const { key, dir } = state.cmp.sort;
  return rows.sort((a, b) => {
    const va = a[key], vb = b[key];
    if (va === null || va === undefined || va === "") return 1;
    if (vb === null || vb === undefined || vb === "") return -1;
    return (typeof va === "number" ? va - vb : typeof va === "boolean" ? Number(va) - Number(vb) : String(va).localeCompare(String(vb))) * dir;
  });
}

const amazonLink = (asin) => `https://www.${state.cmp.data.before.amazonDomain || "amazon.com"}/dp/${asin}`;
const captureFile = (which, r) => `${state.cmp.data.project}/${state.cmp.data[which].id}/${which === "before" ? r.fileBefore : r.fileAfter}`;

// 40x16 glyph: two dots and the line between them. Down = cheaper, up = dearer.
function slope(r) {
  const k = r.verdict === "same" ? 0 : Math.max(0.35, Math.min(1, Math.abs(r.changePct) / 40)) * (r.changePct < 0 ? 1 : -1);
  const y1 = 8 - k * 5, y2 = 8 + k * 5;
  const s = svg("svg", { class: `slope ${r.verdict}`, width: "40", height: "16", viewBox: "0 0 40 16", "aria-hidden": "true" });
  s.append(svg("line", { x1: "5", y1, x2: "35", y2, "stroke-width": "1.5", "stroke-linecap": "round" }), svg("circle", { cx: "5", cy: y1, r: "2.5", class: "d0" }), svg("circle", { cx: "35", cy: y2, r: "3", class: "d1" }));
  return s;
}

function labelTags(r) {
  const out = [];
  if (r.dealAfter) out.push(el("span", { class: "tag deal", title: r.dealBefore ? "Deal badge on both dates" : "New deal badge" }, r.dealBefore ? "DEAL" : "NEW DEAL"));
  else if (r.dealBefore) out.push(el("span", { class: "tag gone", title: "Deal badge gone" }, "DEAL GONE"));
  if (r.couponAfter) out.push(el("span", { class: "tag coupon" }, "COUPON"));
  if (r.listRaised) out.push(el("span", { class: "tag raised", title: r.originalBefore === null ? "New struck-through price" : "Struck-through price raised" }, r.originalBefore === null ? "STRIKE NEW" : "STRIKE ↑"));
  if (r.sponsoredAfter) out.push(el("span", { class: "tag ad", title: r.sponsoredBefore ? "Ad on both dates" : "Ad on the after date" }, "AD"));
  else if (r.sponsoredBefore) out.push(el("span", { class: "tag ad faint", title: "Ad on the before date" }, "AD"));
  return out.length > 2 ? [...out.slice(0, 2), el("span", { class: "tag more", title: out.slice(2).map((x) => x.textContent).join(", ") }, `+${out.length - 2}`)] : out;
}

function rankCell(r) {
  const b = r.rankBefore, a = r.rankAfter;
  if (b === null && a === null) return el("span", { class: "muted" }, "ad → ad");
  const arrow = b === null || a === null || a === b ? null : a < b ? el("i", { class: "arrow up", title: "Moved up the page" }, "▲") : el("i", { class: "arrow down", title: "Moved down the page" }, "▼");
  return el("span", { class: "rank" }, [el("span", { class: "muted" }, `${b ?? "ad"}`), el("i", { class: "to" }, "→"), el("b", {}, `${a ?? "ad"}`), arrow]);
}

function renderCompareTable() {
  const rows = compareFiltered();
  const c = state.cmp.data;
  const bDay = day(c.before.startedAt), aDay = day(c.after.startedAt);
  $("#c-count").textContent = `${int(rows.length)} ${rows.length === 1 ? "product" : "products"}${rows.length !== c.rows.length ? ` of ${int(c.rows.length)}` : ""}`;
  const cols = [["title", "Product"], ["priceAfter", `Price${currencySymbol() ? ` (${currencySymbol()})` : ""}`, 1], ["changePct", "Change", 1], ["dealAfter", "Labels"], ["rankAfter", "Rank", 1], ["salesAfter", "Bought / mo", 1], ["source", ""]];
  const asc = new Set(["title", "changePct", "rankAfter", "priceAfter"]);
  const th = ([key, label, num]) => !label ? el("th", { class: "act-col" }) : el("th", { class: `${num ? "num" : ""}${state.cmp.sort.key === key ? " sorted" : ""}`, "aria-sort": state.cmp.sort.key === key ? (state.cmp.sort.dir > 0 ? "ascending" : "descending") : "none", onclick: () => { state.cmp.sort = { key, dir: state.cmp.sort.key === key ? -state.cmp.sort.dir : asc.has(key) ? 1 : -1 }; renderCompareTable(); } }, [label, state.cmp.sort.key === key ? el("i", { class: "sort-arrow" }, state.cmp.sort.dir > 0 ? "↑" : "↓") : null]);
  const table = el("table", { class: "grid" }, [
    el("colgroup", {}, [null, 196, 88, 180, 116, 96, 0].map((w) => el("col", w === null ? {} : { style: `width:${w}px` }))),
    el("thead", {}, el("tr", {}, cols.map(th))),
    el("tbody", {}, rows.slice(0, state.cmp.limit).map((r) => {
      const strong = Math.abs(r.changePct) >= 25 ? " strong" : "";
      return el("tr", {}, [
        el("td", { class: "product-cell" }, el("div", { class: "product" }, [
          el("span", { class: "thumb-tile" }, r.thumbnail ? el("img", { src: hiRes(r.thumbnail), alt: "", loading: "lazy" }) : null),
          el("div", { class: "product-info" }, [
            el("a", { href: amazonLink(r.asin), target: "_blank", rel: "noopener nofollow", class: "product-name", title: r.title }, r.title),
            el("small", { class: "product-meta" }, [el("code", { class: "asin" }, r.asin), r.brand ? el("span", {}, ` · ${r.brand}`) : null, r.group ? el("span", { class: "meta-group" }, [dot(r.group), r.group]) : null]),
          ]),
        ])),
        el("td", { class: "num price-cell" }, r.priceBefore !== null && r.priceAfter !== null ? [
          el("span", { class: "price-line" }, [el("span", { class: "price-old" }, moneyShort(r.priceBefore)), el("i", { class: "to" }, "→"), el("b", { class: "price-new" }, moneyShort(r.priceAfter)), slope(r)]),
          r.advertisedPct !== null ? el("small", { class: `price-sub${r.strikeNotCheaper ? " warn" : ""}`, title: r.strikeNotCheaper ? "Struck-through price, but not cheaper than before" : "Advertised discount, from the struck-through price" }, [`advertised −${r.advertisedPct.toFixed(0)}%`, r.originalAfter !== null ? el("s", {}, moneyShort(r.originalAfter)) : null]) : null,
        ] : "—"),
        el("td", { class: "num" }, el("span", { class: `pill ${r.verdict}${strong}` }, signed(r.changePct))),
        el("td", { class: "labels-cell" }, labelTags(r)),
        el("td", { class: "num" }, rankCell(r)),
        el("td", { class: "num" }, r.salesAfter === null ? el("span", { class: "muted" }, "—") : el("span", { class: "sales" }, `${int(r.salesAfter)}+`)),
        el("td", { class: "act-col" }, el("span", { class: "row-actions" }, [el("a", { href: amazonLink(r.asin), target: "_blank", rel: "noopener nofollow", title: "Open on Amazon", "aria-label": "Open on Amazon" }, iconExternal("Amazon")), el("a", { href: "#", title: `Raw response, ${bDay}`, "aria-label": `Raw response ${bDay}`, onclick: (e) => { e.preventDefault(); showRawFile(captureFile("before", r), r.asin); } }, [iconRaw(`Raw: ${bDay}`), el("sup", {}, "A")]), el("a", { href: "#", title: `Raw response, ${aDay}`, "aria-label": `Raw response ${aDay}`, onclick: (e) => { e.preventDefault(); showRawFile(captureFile("after", r), r.asin); } }, [iconRaw(`Raw: ${aDay}`), el("sup", {}, "B")])])),
      ]);
    })),
  ]);
  const sortSel = $("#c-sort");
  if (sortSel) { const v = `${state.cmp.sort.key}:${state.cmp.sort.dir}`; sortSel.value = [...sortSel.options].some((o) => o.value === v) ? v : ""; }
  const wrap = $("#cmp-table");
  wrap.replaceChildren(el("div", { class: "scroll" }, rows.length ? table : el("div", { class: "empty" }, "No products match these filters.")));
  if (rows.length > state.cmp.limit) wrap.append(el("div", { class: "more" }, el("button", { class: "outline", onclick: () => { state.cmp.limit += 200; renderCompareTable(); } }, `Show more (${int(rows.length - state.cmp.limit)} left)`)));
}

function downloadCompareCsv() {
  const c = state.cmp.data;
  const rows = compareFiltered();
  const cols = ["asin", "title", "brand", "group", "keyword", "priceBefore", "priceAfter", "changePct", "verdict", "originalBefore", "originalAfter", "strikeLabelAfter", "strikeKindAfter", "advertisedPct", "strikeNotCheaper", "listRaised", "dealBefore", "dealAfter", "couponBefore", "couponAfter", "sponsoredBefore", "sponsoredAfter", "rankBefore", "rankAfter", "salesBefore", "salesAfter", "link"];
  const esc = (v) => {
    let s = v === null || v === undefined ? "" : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [cols.join(","), ...rows.map((r) => cols.map((k) => esc(k === "link" ? amazonLink(r.asin) : r[k])).join(","))].join("\n") + "\n";
  const a = el("a", { href: URL.createObjectURL(new Blob([csv], { type: "text/csv" })), download: `shelf-${c.project}-${c.before.startedAt.slice(0, 10)}-vs-${c.after.startedAt.slice(0, 10)}.csv` });
  document.body.append(a);
  a.click();
  a.remove();
}

function keywordsText(p) {
  if (!p) return "";
  const out = [];
  let group = null;
  for (const k of p.keywords) {
    if (k.group !== group) { if (out.length) out.push(""); if (k.group) out.push(`${k.group}:`); group = k.group; }
    out.push(k.q);
  }
  return out.join("\n");
}

function openProjectDialog(p = null) {
  $("#p-name").value = p?.name || "";
  $("#p-domain").value = p?.amazonDomain || "amazon.com";
  $("#p-pages").value = p?.pages ?? 3;
  $("#p-keywords").value = keywordsText(p);
  $("#project-dialog").dataset.id = p?.id || "";
  $("#project-dialog").showModal();
}

$("#add-project").addEventListener("click", () => openProjectDialog());
$("#p-cancel").addEventListener("click", () => $("#project-dialog").close());
$("#project-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const body = { id: $("#project-dialog").dataset.id || undefined, name: $("#p-name").value, amazonDomain: $("#p-domain").value, pages: Number($("#p-pages").value), keywords: $("#p-keywords").value };
  try {
    const { project, plan } = await api("/api/projects", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    $("#project-dialog").close();
    state.active = project.id;
    state.sweepId = null;
    notice(`Saved. ${plan.keywords} searches, at most ${plan.maxRequests} requests per sweep.`, true);
    await loadProjects();
  } catch (err) {
    notice(err.message);
  }
});
$("#connect-key").addEventListener("click", () => $("#key-dialog").showModal());
$("#key-cancel").addEventListener("click", () => $("#key-dialog").close());
$("#key-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  await api("/api/key", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: $("#key-input").value }) });
  $("#key-input").value = "";
  $("#key-dialog").close();
  await loadStatus();
});
$("#raw-close").addEventListener("click", () => $("#raw-dialog").close());

// #compare opens the project on the comparison of its oldest and newest sweeps (a link you can share, or open on camera).
readHash();
try {
  await loadStatus();
  await loadProjects();
} catch (e) {
  notice(e.message);
}
