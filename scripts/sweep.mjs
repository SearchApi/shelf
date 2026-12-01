// Sweep a keyword set: every keyword, page after page, one request each.
//
//   npm run sweep -- --project=us-300
//   npm run sweep -- --project=us-300 --dry-run          (prints the plan, sends nothing)
//   npm run sweep -- --project=us-300 --max-keywords=5   (a taste: only the first keywords)
//   npm run sweep -- --project=us-300 --resume=<sweep id>
//   npm run sweep -- --project=us-300 --concurrency=3    (keywords in flight at once; pages of one keyword stay sequential)

import path from "node:path";
import { fileURLToPath } from "node:url";
import { Store } from "../server/store.mjs";
import { Usage } from "../server/searchapi.mjs";
import { runSweep, planSweep } from "../server/sweeper.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
try {
  process.loadEnvFile(path.join(root, ".env"));
} catch {
  // the key may already be in the environment
}

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const m = a.match(/^--([^=]+)(?:=(.*))?$/);
    return m ? [m[1], m[2] ?? "true"] : [a, "true"];
  }),
);

const store = new Store({ dataDir: path.join(root, ".data"), projectsFile: path.join(root, "projects.json") });
await store.init();
const usage = new Usage(path.join(root, ".data"));
const apiKey = process.env.SEARCHAPI_API_KEY || "";

const projects = await store.loadProjects();
const project = projects.find((p) => p.id === args.project) || (projects.length === 1 && !args.project ? projects[0] : null);
if (!project) {
  console.error(args.project ? `Project "${args.project}" is not in projects.json.` : `Pick a project: ${projects.map((p) => p.id).join(", ") || "(projects.json is empty)"}.`);
  process.exit(1);
}

const plan = planSweep(project);
const maxKeywords = Number(args["max-keywords"]) || 0;
const planned = maxKeywords ? Math.min(maxKeywords, plan.keywords) : plan.keywords;
const groups = new Set(project.keywords.map((k) => k.group).filter(Boolean));
console.log(`${project.name}: ${plan.keywords} keywords${groups.size ? ` in ${groups.size} groups` : ""} on ${project.amazonDomain}, up to ${project.pages} pages each.`);
console.log(`This run: ${planned} keyword${planned === 1 ? "" : "s"}, at most ${planned * project.pages} requests (1 credit each). A keyword stops early on an empty or short page or when Amazon has no next page.`);
if (args["dry-run"] === "true") {
  console.log("Dry run: nothing sent.");
  process.exit(0);
}
if (!apiKey) {
  console.error("No SEARCHAPI_API_KEY. Copy .env.example to .env and paste your key.");
  process.exit(1);
}

const before = (await usage.read()).liveCalls;
const t0 = Date.now();
try {
  const manifest = await runSweep({
    store,
    usage,
    apiKey,
    project,
    sweepId: args.resume || undefined,
    maxKeywords,
    concurrency: Number(args.concurrency) || 3,
    onPage: (r) => {
      if (r.retry) return console.log(`      ${r.keyword} p${r.page}  retry ${r.retry}: ${r.error}`);
      if (r.skipped) return console.log(`      ${r.keyword} p${r.page}  skipped after retries: ${r.error}  (retried on resume)`);
      const stop = r.stop ? ` · stop: ${r.stop}` : "";
      console.log(`${String(r.requests).padStart(4)}  ${r.keyword} p${r.page}  ${r.rows} rows, ${r.sponsored} sponsored, ${r.withSales} with a sales number, ${r.newProducts} new  →  ${r.unique} unique${stop}  [${r.keywordsDone}/${r.keywordsPlanned} keywords]`);
    },
  });
  console.log(`\nFinished sweep ${manifest.id}: ${manifest.uniqueProducts} unique products across ${manifest.doneKeywords.length} keywords after ${manifest.requests} requests in ${((Date.now() - t0) / 60000).toFixed(1)} min.`);
  if (manifest.failedKeywords?.length) console.log(`${manifest.failedKeywords.length} keyword(s) skipped after retries (${manifest.failedKeywords.join(", ")}). Resume the sweep to retry them: npm run sweep -- --project=${project.id} --resume=${manifest.id}`);
  console.log(`Open http://127.0.0.1:${process.env.PORT || 5210} or run npm run report.`);
} catch (e) {
  console.error(`\nStopped: ${e.message}`);
  console.error("Resume with: npm run sweep -- --project=" + project.id + " --resume=<sweep id printed in .data/sweeps/" + project.id + ">");
  process.exitCode = 1;
}
const after = (await usage.read()).liveCalls;
console.log(`Live requests this run: ${after - before}. Total since the first sweep: ${after}.`);
