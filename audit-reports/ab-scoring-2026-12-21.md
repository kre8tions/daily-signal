# Scoring A/B — local qwen3.8:27b vs Anthropic Haiku (2026-12-21)

> **STATUS: PARTIAL** — local backend leg complete; Anthropic leg NOT run because the local `ANTHROPIC_API_KEY` is an empty placeholder (`""` in .env.vercel.local). Re-run `npx tsx scripts/ab-scoring.ts` once a valid key is set.

Same 32 stories (9 feeds x 4), same rubrics, env-flipped per backend. Raw per-story data: /home/alex/dev/ab-scoring-2026-12-21.json

## Validity & latency
| backend | analyzeSource valid | selectMode valid | median total latency/story |
|---|---|---|---|
| Anthropic Haiku | not run — empty local key | — | — |
| Local qwen3.8:27b | 32/32 (100%) | 32/32 | 13679ms |

## Judgment agreement (on stories both backends scored)
| dimension | exact match | within ±1 | mean abs delta |
|---|---|---|---|
| genre | n/a | — | — |
| fitness | n/a | n/a | 0.00 |
| uplift_score | n/a | n/a | 0.00 |
| mode (end-to-end, each backend's own analysis) | n/a | — | — |
| mode (same input: local fed Anthropic's analysis) | n/a | — | — |

## Feed health observed during fetch
- Behavioral Scientist: ok (4)
- Ness Labs: ok (4)
- Farnam Street: ok (4)
- The Verge: ok (4)
- TechCrunch: ok (4)
- Quanta Magazine: ok (4)
- Guardian: FAIL — Status code 403
- IndieWire: ok (4)
- Variety: ok (4)

## Caching check (Anthropic prompt cache on the real rubric)
not run — empty placeholder key
