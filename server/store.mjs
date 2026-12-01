// Sweeps on disk.
//
// Layout: .data/sweeps/<project>/<sweep id>/<keyword slug>-p<page>.json  (one raw response each)
//         .data/sweeps/<project>/<sweep id>/sweep.json                   (manifest, rewritten after every request)
// A sweep id is its start timestamp. Nothing is ever overwritten except the manifest.

import { mkdir, readFile, writeFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { aggregate, compare, slug } from "./shelf.mjs";

export { slug };

export function validateProject(input) {
  const name = String(input?.name || "").trim();
  if (!name) throw Object.assign(new Error("The project needs a name."), { status: 400 });
  const amazonDomain = String(input?.amazonDomain || "amazon.com").toLowerCase().trim();
  if (!/^amazon\.[a-z.]{2,8}$/.test(amazonDomain)) throw Object.assign(new Error("Marketplace looks like amazon.com, amazon.co.uk or amazon.com.br."), { status: 400 });
  const pagesN = input?.pages === undefined || input?.pages === null || input?.pages === "" ? 3 : Number(input.pages);
  if (!Number.isInteger(pagesN) || pagesN < 1 || pagesN > 10) throw Object.assign(new Error("Pages per keyword must be between 1 and 10."), { status: 400 });
  const rawKeywords = Array.isArray(input?.keywords) ? input.keywords : typeof input?.keywords === "string" ? input.keywords.split(/\r?\n/) : [];
  const seen = new Set();
  const keywords = [];
  let currentGroup = "";
  for (const k of rawKeywords) {
    let q = "", group = "";
    if (typeof k === "string") {
      const line = k.trim();
      if (!line) continue;
      // A line ending with a colon starts a group in the text form: "Kitchen:".
      if (/:$/.test(line)) { currentGroup = line.slice(0, -1).trim(); continue; }
      q = line;
      group = currentGroup;
    } else {
      q = String(k?.q || "").trim();
      group = String(k?.group || "").trim();
    }
    if (!q) continue;
    const key = q.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    keywords.push({ q, group });
  }
  if (!keywords.length) throw Object.assign(new Error("The project needs at least one keyword."), { status: 400 });
  if (keywords.length > 2000) throw Object.assign(new Error(`${keywords.length} keywords is too many; split the project.`), { status: 400 });
  return { id: slug(input.id || name), name, amazonDomain, pages: pagesN, keywords };
}

export class Store {
  constructor({ dataDir, projectsFile }) {
    this.dataDir = dataDir;
    this.sweepsDir = path.join(dataDir, "sweeps");
    this.projectsFile = projectsFile;
  }

  async init() {
    await mkdir(this.sweepsDir, { recursive: true });
  }

  async loadProjects() {
    try {
      const data = JSON.parse(await readFile(this.projectsFile, "utf8"));
      return Array.isArray(data.projects) ? data.projects.map((p) => validateProject(p)) : [];
    } catch (e) {
      if (e.code === "ENOENT") return [];
      throw e;
    }
  }

  async saveProjects(projects) {
    await writeFile(this.projectsFile, JSON.stringify({ projects }, null, 2) + "\n");
  }

  async upsertProject(project) {
    const projects = await this.loadProjects();
    const clean = validateProject(project);
    const i = projects.findIndex((p) => p.id === clean.id);
    if (i >= 0) projects[i] = clean;
    else projects.push(clean);
    await this.saveProjects(projects);
    return clean;
  }

  sweepDir(projectId, sweepId) {
    return path.join(this.sweepsDir, slug(projectId), sweepId);
  }

  newSweepId(now = new Date()) {
    return now.toISOString().replace(/[:.]/g, "-");
  }

  async writeManifest(projectId, sweepId, manifest) {
    const dir = this.sweepDir(projectId, sweepId);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, "sweep.json"), JSON.stringify(manifest, null, 2));
  }

  async readManifest(projectId, sweepId) {
    try {
      return JSON.parse(await readFile(path.join(this.sweepDir(projectId, sweepId), "sweep.json"), "utf8"));
    } catch {
      return null;
    }
  }

  async savePage({ projectId, sweepId, keyword, group = "", page, params, response, stop = "", capturedAt = new Date().toISOString() }) {
    const dir = this.sweepDir(projectId, sweepId);
    await mkdir(dir, { recursive: true });
    const name = `${slug(keyword)}-p${String(page).padStart(2, "0")}.json`;
    const saved = { capturedAt, project: projectId, sweep: sweepId, keyword, group, page, params, stop, response };
    await writeFile(path.join(dir, name), JSON.stringify(saved, null, 2));
    return { file: path.relative(this.sweepsDir, path.join(dir, name)), saved };
  }

  async listSweeps(projectId) {
    const dir = path.join(this.sweepsDir, slug(projectId));
    let entries = [];
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return [];
    }
    const out = [];
    for (const e of entries) {
      if (!e.isDirectory()) continue;
      const m = await this.readManifest(projectId, e.name);
      if (m) out.push(m);
    }
    return out.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  async readPages(projectId, sweepId) {
    const dir = this.sweepDir(projectId, sweepId);
    let files = [];
    try {
      files = (await readdir(dir)).filter((f) => f.endsWith(".json") && f !== "sweep.json");
    } catch {
      return [];
    }
    const pages = [];
    for (const f of files) {
      const page = JSON.parse(await readFile(path.join(dir, f), "utf8"));
      page.file = path.relative(this.sweepsDir, path.join(dir, f));
      pages.push(page);
    }
    return pages.sort((a, b) => a.keyword.localeCompare(b.keyword) || a.page - b.page);
  }

  async loadSweep(project, sweepId) {
    const manifest = await this.readManifest(project.id, sweepId);
    if (!manifest) throw Object.assign(new Error("Sweep not found."), { status: 404 });
    const pages = await this.readPages(project.id, sweepId);
    return { manifest, ...aggregate(pages) };
  }

  // Two sweeps of one project, matched by ASIN. Defaults: the oldest finished sweep against the newest.
  async loadCompare(project, beforeId, afterId) {
    const sweeps = (await this.listSweeps(project.id)).filter((s) => s.status !== "running" || s.requests > 0);
    if (sweeps.length < 2 && !(beforeId && afterId)) throw Object.assign(new Error("Comparing needs two sweeps of the same project."), { status: 400 });
    const after = afterId || sweeps[0]?.id;
    const before = beforeId || sweeps.filter((s) => s.id !== after).sort((a, b) => a.startedAt.localeCompare(b.startedAt))[0]?.id;
    if (!before || !after) throw Object.assign(new Error("Comparing needs two sweeps of the same project."), { status: 400 });
    if (before === after) throw Object.assign(new Error("Pick two different sweeps."), { status: 400 });
    const [b, a] = await Promise.all([this.loadSweep(project, before), this.loadSweep(project, after)]);
    return { before: b.manifest, after: a.manifest, ...compare(b, a) };
  }

  async readRaw(relative) {
    const file = path.normalize(path.join(this.sweepsDir, relative));
    if (!file.startsWith(this.sweepsDir + path.sep) || !file.endsWith(".json")) {
      throw Object.assign(new Error("Not a capture file."), { status: 400 });
    }
    const info = await stat(file).catch(() => null);
    if (!info?.isFile()) throw Object.assign(new Error("Capture not found."), { status: 404 });
    return JSON.parse(await readFile(file, "utf8"));
  }
}
