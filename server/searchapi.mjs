// Thin client for the SearchApi Amazon Search API, plus a usage counter.
// Every call costs SearchApi credits. Nothing is cached: a sweep is a dated
// observation of what Amazon showed for a set of searches, and the store keeps
// every raw response.

import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";

export const BASE_URL = "https://www.searchapi.io/api/v1/search";
export const ENGINE = "amazon_search";

// One page of one search. `amazon_domain` picks the marketplace (amazon.com,
// amazon.com.br, amazon.co.uk...). Sorting stays "featured", Amazon's default,
// because the point is to see the shelf the way a shopper sees it.
export function buildParams({ q, amazonDomain = "amazon.com", page = 1 }) {
  if (!q || !String(q).trim()) throw Object.assign(new Error("A search term is required."), { status: 400 });
  if (!/^amazon\.[a-z.]{2,8}$/.test(String(amazonDomain))) throw Object.assign(new Error("amazon_domain looks like amazon.com or amazon.com.br."), { status: 400 });
  if (!Number.isInteger(page) || page < 1) throw Object.assign(new Error("Page is a positive integer."), { status: 400 });
  return { engine: ENGINE, q: String(q).trim(), amazon_domain: String(amazonDomain), page: String(page) };
}

export async function amazonSearch({ params, apiKey, fetchImpl = fetch, timeoutMs = 60_000 }) {
  if (!apiKey) throw Object.assign(new Error("No SearchApi key. Put SEARCHAPI_API_KEY in .env or connect one in the browser."), { status: 401 });
  const url = new URL(BASE_URL);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const res = await fetchImpl(url, {
    headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw Object.assign(new Error(`SearchApi returned a non-JSON response (${res.status}).`), { status: 502 });
  }
  // A page past the end of the results comes back as an error, not as an empty list.
  if (data?.error && /didn't return any results|no results/i.test(String(data.error))) {
    return { search_parameters: params, organic_results: [], empty: true, error_message: data.error };
  }
  if (!res.ok || data?.error) {
    throw Object.assign(new Error(data?.error || `SearchApi error ${res.status}`), { status: res.status || 502 });
  }
  if (!Array.isArray(data.organic_results)) {
    // A page past the end is a valid answer; a missing array is not.
    if (data.search_information || data.search_metadata) data.organic_results = [];
    else throw Object.assign(new Error("The response has no organic_results array."), { status: 502 });
  }
  return data;
}

// Counts live requests across runs (the number the video shows on screen).
export class Usage {
  constructor(dataDir) {
    this.file = path.join(dataDir, "usage.json");
    this.sessionCalls = 0;
    // Keywords run a few at a time, so writes are serialized to keep the count exact.
    this.lock = Promise.resolve();
  }
  async read() {
    let total = { liveCalls: 0 };
    try {
      total = JSON.parse(await readFile(this.file, "utf8"));
    } catch {
      // first run
    }
    return { liveCalls: total.liveCalls || 0, sessionCalls: this.sessionCalls };
  }
  record(n = 1) {
    this.lock = this.lock.then(async () => {
      const current = await this.read();
      this.sessionCalls += n;
      await mkdir(path.dirname(this.file), { recursive: true });
      await writeFile(this.file, JSON.stringify({ liveCalls: current.liveCalls + n }, null, 2));
    });
    return this.lock;
  }
}
