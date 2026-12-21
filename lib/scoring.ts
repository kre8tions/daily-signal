// ── Hybrid scoring backend ─────────────────────────────────────────────────────
// Scoring passes (analyzeSource / selectMode) are short, structured, JSON-only
// calls with a STATIC rubric prompt — the cheapest place to cut spend without
// touching prose quality. Two backends, chosen by env:
//
//   SCORING_LLM_BASE_URL + SCORING_LLM_MODEL set  -> Ollama native /api/chat
//   (SCORING_LLM_BASE_URL is the server ROOT, e.g. http://127.0.0.1:11434 —
//   NOT the /v1 OpenAI-compat path. The OpenAI-compat endpoint silently drops
//   `think: false`, so hybrid thinking models burn the whole token budget on
//   reasoning and return empty content; the native endpoint honors it.)
//
//   unset                                          -> Anthropic Haiku with
//   prompt caching on the static system prompt
//
// Prose generation (Pass 1/2, single-pass, insight, synthesis, FC) always stays
// on Anthropic — only the scoring/gating layer is eligible to go local.
//
// Cost note: Anthropic prompt caching requires a minimum cacheable prefix
// (~1024 tokens on Haiku-class models). The rubric system prompts below are
// built to clear that floor; if a future edit shrinks them under the floor,
// caching silently stops applying (no error, just no discount).

import Anthropic from "@anthropic-ai/sdk";

export interface ScoringCall {
  /** Static rubric — identical on every call. Cached on the Anthropic path. */
  system: string;
  /** Dynamic per-story payload. */
  user: string;
  maxTokens: number;
}

let anthropicClient: Anthropic | null = null;

function getAnthropic(): Anthropic {
  if (!anthropicClient) {
    anthropicClient = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  }
  return anthropicClient;
}

export function scoringBackendLabel(): string {
  return process.env.SCORING_LLM_BASE_URL && process.env.SCORING_LLM_MODEL
    ? `local:${process.env.SCORING_LLM_MODEL}`
    : "anthropic:claude-haiku-4-5-20251001";
}

export function isLocalScoring(): boolean {
  return Boolean(process.env.SCORING_LLM_BASE_URL && process.env.SCORING_LLM_MODEL);
}

/** Raw text completion for a scoring call. Never throws on backend quirks the
 *  caller can tolerate — callers still wrap in .catch(() => null) as before. */
export async function scoringComplete(call: ScoringCall): Promise<string> {
  if (isLocalScoring()) {
    const base = process.env.SCORING_LLM_BASE_URL!.replace(/\/+$/, "");
    const res = await fetch(`${base}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: process.env.SCORING_LLM_MODEL,
        stream: false,
        // Scoring is structured judgment, not reasoning — thinking off keeps
        // latency and token spend down. Override with SCORING_LLM_THINK=true.
        think: process.env.SCORING_LLM_THINK === "true",
        format: "json",
        options: { num_predict: call.maxTokens },
        messages: [
          { role: "system", content: call.system },
          { role: "user", content: call.user },
        ],
      }),
    });
    if (!res.ok) throw new Error(`scoring endpoint ${base}/api/chat -> HTTP ${res.status}`);
    const data = (await res.json()) as { message?: { content?: string } };
    return data.message?.content ?? "";
  }
  const msg = await getAnthropic().messages.create({
    model: "claude-haiku-4-5-20251001",
    max_tokens: call.maxTokens,
    system: [{ type: "text", text: call.system, cache_control: { type: "ephemeral" } }],
    messages: [{ role: "user", content: call.user }],
  });
  return (msg.content[0]?.type === "text" ? msg.content[0].text : undefined) ?? "";
}

/** Tolerant JSON extraction: strips code fences, grabs the outermost object.
 *  Local models are more likely to wrap or preface JSON than Haiku is. */
export function parseJsonLoose<T>(raw: string): T {
  const cleaned = raw.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start >= 0 && end > start) return JSON.parse(cleaned.slice(start, end + 1)) as T;
    throw new Error("scoring response contained no JSON object");
  }
}