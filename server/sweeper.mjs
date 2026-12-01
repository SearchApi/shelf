// The sweep: every keyword, page after page, a few keywords at a time.
// Shared by the CLI (scripts/sweep.mjs) and the browser button (POST /api/sweep).
// Stops at the first error so a bad key never burns the rest of the list.

import { buildParams, amazonSearch } from "./searchapi.mjs";
import { normalizeProduct } from "./shelf.mjs";

export function planSweep(project) {
  return { keywords: project.keywords.length, maxRequests: project.keywords.length * project.pages };
}

// A keyword stops when a page comes back empty, visibly short, or without a next page.
export function shouldContinue({ rows, page, maxPages, hasNext }) {
  if (page >= maxPages) return { next: false, reason: "max pages" };
  if (rows === 0) return { next: false, reason: "empty page" };
  if (rows < 8) return { next: false, reason: "short page" };
  if (hasNext === false) return { next: false, reason: "last page" };
  return { next: true, reason: "" };
}

const FATAL = new Set([401, 402, 403]);

export async function withRetries(fn, { retries = 2, pause = 2000, onRetry = () => {} } = {}) {
  let last;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      if (FATAL.has(e.status) || attempt === retries) break;
      onRetry(e, attempt + 1);
      if (pause) await new Promise((r) => setTimeout(r, pause * (attempt + 1)));
    }
  }
  throw last;
}

export async function runSweep({ store, usage, apiKey, project, fetchImpl, sweepId, maxKeywords = 0, concurrency = 3, signal, onPage = () => {}, onReady = () => {}, pause = 0, retries = 2, retryPause = 2000 }) {
  const id = sweepId || store.newSweepId();
  const keywords = maxKeywords > 0 ? project.keywords.slice(0, maxKeywords) : project.keywords;
  const existing = (await store.readManifest(project.id, id)) || null;
  const done = new Set(existing?.doneKeywords || []);
  const seen = new Set();
  if (existing) {
    for (const p of await store.readPages(project.id, id)) {
      for (const raw of p.response?.organic_results || []) if (raw?.asin) seen.add(String(raw.asin));
    }
  }
  const manifest = existing || {
    id,
    project: project.id,
    name: project.name,
    amazonDomain: project.amazonDomain,
    pages: project.pages,
    keywords: project.keywords.length,
    planned: keywords.length,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    status: "running",
    requests: 0,
    uniqueProducts: 0,
    doneKeywords: [],
    failedKeywords: [],
    lastError: "",
    error: "",
  };
  manifest.status = "running";
  manifest.planned = keywords.length;
  manifest.failedKeywords = [];
  manifest.error = "";
  manifest.finishedAt = null;
  manifest.uniqueProducts = seen.size;
  await store.writeManifest(project.id, id, manifest);
  onReady(manifest);

  let failure = null;
  const queue = keywords.filter((k) => !done.has(k.q));
  let index = 0;

  async function sweepKeyword(k) {
    for (let page = 1; page <= project.pages; page++) {
      if (signal?.aborted) throw Object.assign(new Error("Sweep stopped."), { status: 499 });
      if (failure) return;
      const params = buildParams({ q: k.q, amazonDomain: project.amazonDomain, page });
      let response;
      try {
        response = await withRetries(() => amazonSearch({ params, apiKey, fetchImpl }), { retries, pause: retryPause, onRetry: (e, n) => onPage({ keyword: k.q, page, retry: n, error: e.message }) });
      } catch (e) {
        // A key, credit or permission problem stops the sweep. Anything else (Amazon
        // not answering for one search) skips the search; it is retried on resume.
        if (FATAL.has(e.status)) throw e;
        manifest.failedKeywords = [...new Set([...(manifest.failedKeywords || []), k.q])];
        manifest.lastError = `${k.q} p${page}: ${e.message}`;
        await store.writeManifest(project.id, id, manifest);
        onPage({ keyword: k.q, group: k.group, page, skipped: true, error: e.message, requests: manifest.requests, unique: seen.size, keywordsDone: done.size, keywordsPlanned: keywords.length });
        return;
      }
      await usage.record(1);
      manifest.requests += 1;
      const list = response.organic_results || [];
      let newProducts = 0, sponsored = 0, withSales = 0;
      for (const raw of list) {
        const item = normalizeProduct(raw);
        if (!item.asin) continue;
        if (item.sponsored) sponsored += 1;
        if (item.salesFloor !== null) withSales += 1;
        if (!seen.has(item.asin)) {
          seen.add(item.asin);
          newProducts += 1;
        }
      }
      const decision = shouldContinue({ rows: list.length, page, maxPages: project.pages, hasNext: response.pagination ? Boolean(response.pagination.next) : undefined });
      const { file } = await store.savePage({ projectId: project.id, sweepId: id, keyword: k.q, group: k.group, page, params: { ...params }, response, stop: decision.next ? "" : decision.reason });
      manifest.uniqueProducts = seen.size;
      if (!decision.next) {
        done.add(k.q);
        manifest.doneKeywords = [...done];
      }
      await store.writeManifest(project.id, id, manifest);
      onPage({ file, keyword: k.q, group: k.group, page, rows: list.length, sponsored, withSales, newProducts, unique: seen.size, requests: manifest.requests, stop: decision.next ? "" : decision.reason, keywordsDone: done.size, keywordsPlanned: keywords.length });
      if (!decision.next) break;
      if (pause) await new Promise((r) => setTimeout(r, pause));
    }
  }

  async function worker() {
    while (index < queue.length && !failure) {
      const k = queue[index++];
      try {
        await sweepKeyword(k);
      } catch (e) {
        failure = failure || e;
      }
    }
  }

  try {
    await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, queue.length || 1)) }, worker));
    if (failure) throw failure;
    manifest.status = "finished";
    manifest.finishedAt = new Date().toISOString();
    await store.writeManifest(project.id, id, manifest);
    return manifest;
  } catch (e) {
    manifest.status = e.status === 499 ? "stopped" : "failed";
    manifest.error = e.message || String(e);
    manifest.finishedAt = new Date().toISOString();
    await store.writeManifest(project.id, id, manifest);
    throw e;
  }
}
