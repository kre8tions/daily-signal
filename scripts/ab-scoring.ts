// scripts/ab-scoring.ts — A/B: local Ollama scoring vs Anthropic Haiku.
// Same stories, same rubrics, both backends, env-flipped per backend.
// Run: npx tsx scripts/ab-scoring.ts  (needs Ollama up + ANTHROPIC_API_KEY in .env.vercel.local)
import { readFileSync, writeFileSync } from "node:fs";
import Parser from "rss-parser";
import Anthropic from "@anthropic-ai/sdk";
import {
  analyzeSource, selectMode,
  ANALYZE_SOURCE_SYSTEM, SELECT_MODE_SYSTEM,
  type Story, type SourceAnalysis, type ModeSelection,
} from "../lib/stories";

const FEEDS = [
  { url: "https://behavioralscientist.org/feed/", source: "Behavioral Scientist", section: "Psychology" },
  { url: "https://nesslabs.com/feed", source: "Ness Labs", section: "Psychology" },
  { url: "https://fs.blog/feed/", source: "Farnam Street", section: "HumanPotential" },
  { url: "https://www.theverge.com/rss/index.xml", source: "The Verge", section: "Technology" },
  { url: "https://techcrunch.com/feed/", source: "TechCrunch", section: "Technology" },
  { url: "https://www.quantamagazine.org/feed/", source: "Quanta Magazine", section: "Science" },
  { url: "https://www.theguardian.com/culture/rss", source: "Guardian", section: "Culture" },
  { url: "https://www.indiewire.com/feed/", source: "IndieWire", section: "Film" },
  { url: "https://variety.com/feed/", source: "Variety", section: "Entertainment" },
];
const PER_FEED = 4;
const WRITER = "Rowan Vale";
const LOCAL = { base: "http://127.0.0.1:11434", model: "qwen3.8:27b" };
const OUT_JSON = "/home/alex/dev/ab-scoring-2026-12-21.json";
const OUT_MD = "/home/alex/projects/daily-signal/audit-reports/ab-scoring-2026-12-21.md";

type Row = {
  title: string; source: string; section: string; link: string;
  anthropic?: SourceAnalysis | null; local?: SourceAnalysis | null;
  modeAnthropic?: ModeSelection | null; modeLocal?: ModeSelection | null;
  modeLocalFromAnthropicAnalysis?: ModeSelection | null;
  msAnthropic?: number; msLocal?: number;
};

function loadKey(): string | null {
  try {
    const txt = readFileSync(new URL("../.env.vercel.local", import.meta.url), "utf8");
    const m = txt.match(/^ANTHROPIC_API_KEY=["']?([^"'\r\n]+)["']?/m);
    return m && m[1].trim().length > 8 ? m[1].trim() : null;
  } catch { return null; }
}
const stripHtml = (s: string) => s.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
const num = (v: unknown): number | null => { const n = Number(v); return Number.isFinite(n) ? n : null; };

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => { while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); } };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

async function fetchStories(): Promise<{ rows: Row[]; feedHealth: { source: string; ok: boolean; count: number; error?: string }[] }> {
  const parser = new Parser({ timeout: 15000, headers: { "User-Agent": "Mozilla/5.0 (compatible; DailySignal-AB/1.0)" } });
  const rows: Row[] = [];
  const feedHealth: { source: string; ok: boolean; count: number; error?: string }[] = [];
  const seen = new Set<string>();
  for (const f of FEEDS) {
    try {
      const feed = await parser.parseURL(f.url);
      let added = 0;
      for (const it of (feed.items || []).slice(0, PER_FEED)) {
        const link = it.link || it.guid || "";
        if (!link || seen.has(link)) continue;
        seen.add(link);
        rows.push({
          title: (it.title || "(untitled)").trim(), source: f.source, section: f.section, link,
          // Production analyzeSource scores the RSS EXCERPT (shell, pre-generation) — mirror that.
          ...( { summary: stripHtml(it.contentSnippet || it.content || "").slice(0, 500) } as Partial<Story> ),
        });
        added++;
      }
      feedHealth.push({ source: f.source, ok: true, count: added });
      console.log(`feed ok: ${f.source} (${added} stories)`);
    } catch (e) {
      feedHealth.push({ source: f.source, ok: false, count: 0, error: String((e as Error)?.message || e).slice(0, 120) });
      console.log(`feed FAIL: ${f.source}: ${String((e as Error)?.message || e).slice(0, 80)}`);
    }
  }
  return { rows, feedHealth };
}

function setBackend(backend: "anthropic" | "local") {
  if (backend === "local") {
    process.env.SCORING_LLM_BASE_URL = LOCAL.base;
    process.env.SCORING_LLM_MODEL = LOCAL.model;
    delete process.env.SCORING_LLM_THINK;
  } else {
    delete process.env.SCORING_LLM_BASE_URL;
    delete process.env.SCORING_LLM_MODEL;
  }
}

async function runBackend(rows: Row[], backend: "anthropic" | "local") {
  setBackend(backend);
  const limit = backend === "local" ? 2 : 4;
  console.log(`running ${backend} backend on ${rows.length} stories (concurrency ${limit})...`);
  const t00 = Date.now();
  await mapLimit(rows, limit, async (row) => {
    const story: Story = { title: row.title, source: row.source, section: row.section, link: row.link, pubDate: "", cardStyle: "brief", summary: (row as any).summary };
    const t0 = Date.now();
    try { row.anthropic === undefined && backend === "anthropic" ? null : null; } catch {}
    const analysis = backend === "anthropic" ? await analyzeSource(story) : await analyzeSource(story);
    const ms = Date.now() - t0;
    if (backend === "anthropic") { row.anthropic = analysis; row.msAnthropic = ms; }
    else { row.local = analysis; row.msLocal = ms; }
    if (analysis) {
      const t1 = Date.now();
      const mode = await selectMode(story, analysis, WRITER);
      const ms2 = Date.now() - t1;
      if (backend === "anthropic") { row.modeAnthropic = mode; row.msAnthropic = (row.msAnthropic || 0) + ms2; }
      else { row.modeLocal = mode; row.msLocal = (row.msLocal || 0) + ms2; }
    }
  });
  console.log(`${backend} backend done in ${((Date.now() - t00) / 1000).toFixed(1)}s`);
}

function pct(a: number, b: number): string { return b ? `${((a / b) * 100).toFixed(0)}%` : "n/a"; }
function p50(xs: number[]): number { if (!xs.length) return 0; const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; }

function metrics(rows: Row[]) {
  const both = rows.filter(r => r.anthropic && r.local);
  const aValid = rows.filter(r => r.anthropic).length;
  const lValid = rows.filter(r => r.local).length;
  const aMode = rows.filter(r => r.modeAnthropic).length;
  const lMode = rows.filter(r => r.modeLocal).length;
  const genreAgree = both.filter(r => r.anthropic!.genre === r.local!.genre).length;
  const fitBoth = both.filter(r => num(r.anthropic!.fitness) !== null && num(r.local!.fitness) !== null);
  const fitExact = fitBoth.filter(r => num(r.anthropic!.fitness) === num(r.local!.fitness)).length;
  const fitPM1 = fitBoth.filter(r => Math.abs(num(r.anthropic!.fitness)! - num(r.local!.fitness)!) <= 1).length;
  const fitDelta = fitBoth.reduce((s, r) => s + Math.abs(num(r.anthropic!.fitness)! - num(r.local!.fitness)!), 0);
  const upBoth = both.filter(r => num(r.anthropic!.uplift_score) !== null && num(r.local!.uplift_score) !== null);
  const upExact = upBoth.filter(r => num(r.anthropic!.uplift_score) === num(r.local!.uplift_score)).length;
  const upPM1 = upBoth.filter(r => Math.abs(num(r.anthropic!.uplift_score)! - num(r.local!.uplift_score)!) <= 1).length;
  const upDelta = upBoth.reduce((s, r) => s + Math.abs(num(r.anthropic!.uplift_score)! - num(r.local!.uplift_score)!), 0);
  const modeE2E = both.filter(r => r.modeAnthropic && r.modeLocal).length;
  const modeE2EAgree = both.filter(r => r.modeAnthropic && r.modeLocal && r.modeAnthropic.mode === r.modeLocal.mode).length;
  const modeSameInput = rows.filter(r => r.modeLocalFromAnthropicAnalysis && r.modeAnthropic).length;
  const modeSameInputAgree = rows.filter(r => r.modeLocalFromAnthropicAnalysis && r.modeAnthropic && r.modeLocalFromAnthropicAnalysis.mode === r.modeAnthropic.mode).length;
  const aMs = rows.map(r => r.msAnthropic).filter((x): x is number => x !== undefined);
  const lMs = rows.map(r => r.msLocal).filter((x): x is number => x !== undefined);
  return { n: rows.length, aValid, lValid, aMode, lMode, genreAgree, fitBoth: fitBoth.length, fitExact, fitPM1, fitDelta, upBoth: upBoth.length, upExact, upPM1, upDelta, modeE2E, modeE2EAgree, modeSameInput, modeSameInputAgree, aMs, lMs };
}

async function main() {
  const key = loadKey();
  let anthropicOk = false;
  let usageSample: unknown = null;
  if (key) {
    process.env.ANTHROPIC_API_KEY = key;
    try {
      const client = new Anthropic({ apiKey: key });
      const mk = () => client.messages.create({
        model: "claude-haiku-4-5-20251001", max_tokens: 64,
        system: [{ type: "text", text: ANALYZE_SOURCE_SYSTEM, cache_control: { type: "ephemeral" } }],
        messages: [{ role: "user", content: "TITLE: The sleep debt study\nSOURCE: Test\nSECTION: Science\nEXCERPT: Researchers found that..." }],
      });
      const r1 = await mk(); const r2 = await mk();
      usageSample = { first: r1.usage, second: r2.usage };
      anthropicOk = true;
      console.log(`Anthropic key VALID. Caching check: call1 input=${r1.usage?.input_tokens} cache_creation=${(r1.usage as any)?.cache_creation_input_tokens} cache_read=${(r1.usage as any)?.cache_read_input_tokens} | call2 cache_read=${(r2.usage as any)?.cache_read_input_tokens}`);
    } catch (e) {
      console.log(`Anthropic pre-check FAILED: ${String((e as Error)?.message || e).slice(0, 200)} — will run local-only.`);
    }
  } else {
    console.log("No ANTHROPIC_API_KEY found — local-only run.");
  }

  const { rows, feedHealth } = await fetchStories();
  console.log(`fetched ${rows.length} stories from ${feedHealth.filter(f => f.ok).length}/${feedHealth.length} feeds`);
  if (!rows.length) { console.log("NO STORIES — aborting"); process.exit(1); }

  if (anthropicOk) await runBackend(rows, "anthropic");
  await runBackend(rows, "local");

  // Same-input mode comparison: local selectMode fed with ANTHROPIC's analysis isolates
  // scorer disagreement from analysis-driven disagreement.
  if (anthropicOk) {
    setBackend("local");
    const targets = rows.filter(r => r.anthropic);
    await mapLimit(targets, 2, async (row) => {
      try { row.modeLocalFromAnthropicAnalysis = await selectMode({ title: row.title, source: row.source, section: row.section, link: row.link, pubDate: "", cardStyle: "brief" } as Story, row.anthropic!, WRITER); }
      catch { row.modeLocalFromAnthropicAnalysis = null; }
    });
  }

  const m = metrics(rows);
  writeFileSync(OUT_JSON, JSON.stringify({ date: "2026-12-21", localModel: LOCAL.model, anthropicModel: "claude-haiku-4-5-20251001", usageSample, feedHealth, rows }, null, 2));

  const md = `# Scoring A/B — local ${LOCAL.model} vs Anthropic Haiku (2026-12-21)

Same ${m.n} stories (9 feeds x ${PER_FEED}), same rubrics, env-flipped per backend. Raw per-story data: /home/alex/dev/ab-scoring-2026-12-21.json

## Validity & latency
| backend | analyzeSource valid | selectMode valid | median total latency/story |
|---|---|---|---|
| Anthropic Haiku | ${m.aValid}/${m.n} (${pct(m.aValid, m.n)}) | ${m.aMode}/${m.n} | ${p50(m.aMs)}ms |
| Local ${LOCAL.model} | ${m.lValid}/${m.n} (${pct(m.lValid, m.n)}) | ${m.lMode}/${m.n} | ${p50(m.lMs)}ms |

## Judgment agreement (on stories both backends scored)
| dimension | exact match | within ±1 | mean abs delta |
|---|---|---|---|
| genre | ${pct(m.genreAgree, m.fitBoth ?? m.n)} | — | — |
| fitness | ${pct(m.fitExact, m.fitBoth)} | ${pct(m.fitPM1, m.fitBoth)} | ${(m.fitDelta / Math.max(m.fitBoth, 1)).toFixed(2)} |
| uplift_score | ${pct(m.upExact, m.upBoth)} | ${pct(m.upPM1, m.upBoth)} | ${(m.upDelta / Math.max(m.upBoth, 1)).toFixed(2)} |
| mode (end-to-end, each backend's own analysis) | ${pct(m.modeE2EAgree, m.modeE2E)} | — | — |
| mode (same input: local fed Anthropic's analysis) | ${pct(m.modeSameInputAgree, m.modeSameInput)} | — | — |

## Feed health observed during fetch
${feedHealth.map(f => `- ${f.source}: ${f.ok ? `ok (${f.count})` : `FAIL — ${f.error}`}`).join("\n")}

## Caching check (Anthropic prompt cache on the real rubric)
${usageSample ? JSON.stringify(usageSample) : "not run (no key)"}
`;
  try { writeFileSync(OUT_MD, md); } catch { writeFileSync("/home/alex/dev/ab-scoring-2026-12-21.md", md); console.log("NOTE: project MD write blocked; fallback in /home/alex/dev"); }
  console.log(md);
  console.log(`\nwrote ${OUT_JSON} and ${OUT_MD}`);
}

main().catch(e => { console.error("FATAL:", e); process.exit(1); });
