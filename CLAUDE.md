# The Daily Signal — Claude Context

<!-- STATUS:START -->
Last updated: 2026-12-21
Status: Live, 4 editions/day, 6 days/week (Sat dark); hybrid scoring backend (lib/scoring.ts) — scoring can run on local Ollama via env, Anthropic path prompt-caches the static rubrics. Quality audit 2026-12-21 (audit-reports/quality-2026-12-21.md): prod is current; card shortfall is real (4–7/8 every edition — feed attrition: Positive News 403, Stronger by Science frozen since 06-11); Saturday editions traced to an EXTERNAL caller of the build APIs 4x/day (not Vercel cron — it likely also double-builds weekdays, ~2x build spend). warm/clear-warm now enforce dark-day; trigger-edition is secret-gated (fixes unpushed).
Next: find the external scheduler hitting /api/warm or /api/trigger-edition (cron-job.org / other machines / Vercel observability); replace the 2 dead feeds; A/B local-vs-Haiku scoring incl. uplift by 12-28; Vercel Analytics + ConvertKit baseline by 12-28; pricing decision 2027-01-15
Blockers: none
<!-- STATUS:END -->

Keep this block current: before ending any session that changes this project, update Last updated/Status/Next/Blockers above and commit it. kre8tions/orchestrator's nightly job reads this block for the cross-project dashboard — a stale block here shows up as stale everywhere else, silently.

Live: https://dailysignal.cc (custom domain live 2026-07-03; also at daily-signal-omega.vercel.app)
GitHub: github.com/kre8tions/daily-signal (main branch)
Local: C:\dev\daily-signal

## Stack
Next.js 15 App Router (server components, no client except EditionCountdown/EmailCapture), Claude Haiku 4.5 (`claude-haiku-4-5-20251001`) for scoring+articles; **Sonnet 4.6 (`claude-sonnet-4-6`) for the S1 Insight lead piece** (stories.ts:1532, 1 call/edition); Unsplash API, Vercel Blob, rss-parser, Vercel Pro.

## Env Vars (set in Vercel dashboard)
- `ANTHROPIC_API_KEY`
- `UNSPLASH_ACCESS_KEY`
- `BLOB_READ_WRITE_TOKEN` — auto-injected by Vercel
- `CRON_SECRET` — protects all API endpoints

## Hybrid scoring backend (lib/scoring.ts)
Scoring passes (`analyzeSource`, `selectMode`) route through `scoringComplete()`:
- **Default (env unset):** Anthropic Haiku with prompt caching on the static rubric system prompts (`ANALYZE_SOURCE_SYSTEM`, `SELECT_MODE_SYSTEM`). Caching needs a ~1024-token minimum cacheable prefix — keep those constants byte-stable; editing them busts the cache.
- **Local mode:** set `SCORING_LLM_BASE_URL` (Ollama server ROOT, e.g. `http://127.0.0.1:11434` — NOT the `/v1` path) + `SCORING_LLM_MODEL` (e.g. `qwen3.8:27b`). Uses Ollama's native `/api/chat` with `think:false` and `format:"json"`. The OpenAI-compat `/v1` endpoint silently drops `think:false`, so hybrid thinking models exhaust the token budget and return empty content through it — do not switch back.
- Prose generation (Pass 1/2, single-pass, insight, synthesis, FC) ALWAYS stays on Anthropic. Only the scoring/gating layer is local-eligible.
- Do NOT set the SCORING_LLM_* vars in the Vercel dashboard — Vercel functions can't reach the workstation. Hybrid mode is for local generation runs only.

## Editions
**4/day**, from `slotFromHour` boundaries [6, 11, 16, 21] local:
| slot | window | length |
|---|---|---|
| `early` | 06:00–10:59 | 5h |
| `morning` | 11:00–15:59 | 5h |
| `afternoon` | 16:00–20:59 | 5h |
| `evening` | 21:00–05:59 | 9h — **wraps midnight** |

`night` is legacy: it is unreachable from `slotFromHour` and no new key uses it, but it
survives in `SLOT_ORDER`, `SLOT_ORDER_MAP` and `KEY_SUFFIX_LABELS` so archived keys from
the old 5-slot schedule still resolve. Do not remove it.

The evening slot wrapping past midnight is the source of the 2026-08-10 future-edition
bug — see Bug Fixes before touching slot logic.

Key format: `2026-06-29_morning`
**Build clock: UTC+14** — cron fires 16 min before each UTC+14 boundary. `getEdition()` uses UTC+14. Do NOT change.
**Publish clock: visitor's local timezone** via `x-vercel-ip-timezone` header, falling back to `FALLBACK_TIMEZONE` (never UTC — see Bug Fixes). `getEditionForTimezone(tz)` uses the visitor's LOCAL date, except between 00:00–05:59 where the current edition is still the *previous* day's Digest (the evening slot spans 21:00–05:59). The homepage date label is derived from the edition key, not the wall clock, so label and content always agree.
UTC cron schedule (`vercel.json` is authoritative): pre-warm at `44 6,15,20,1 * * *`,
revalidate at `0 15 * * *`. Each pre-warm lands 16 min before a UTC+14 boundary —
06:44→21:00, 15:44→06:00, 20:44→11:00, 01:44→16:00 UTC+14.

Edition labels: early="First Light", morning="The Brief", afternoon="Afternoon", evening="The Digest", night="Night Dispatch" (legacy)

## Generation Flow
- **`buildPageData`** is the ONLY generation entrypoint
- **`getPageData` is READ-ONLY** — only reads blobs, never generates. No `unstable_cache`.
- **`getFullArticle` called with `readOnly=true` from article page** — never generates on user click
- **`getHowTo` returns null if not cached** — never generates on user click
- **User visits NEVER trigger generation — enforce this always**
- `/api/pre-warm` fires 16 min before each UTC+14 boundary via Vercel cron
- `/api/warm` is manual/fallback — calls `buildPageData` directly, returns JSON result synchronously, accepts `?edition=` param to regenerate any past edition
- All endpoints require `?secret=CRON_SECRET`
- `getNextEdition()` looks 16 min ahead in UTC+14 time
- All `put()` calls MUST include `allowOverwrite: true`

## Article Click Flow
1. User clicks → `/article/{slug}?e={editionKey}`
2. Page reads `?e=` → exact edition known
3. Story from `archive/editions/{editionKey}.json`
4. Full article from `articles/{editionKey}/{slug}.json` → `articles/by-slug/{slug}.json` → legacy v18-v22 paths
5. Fallback: summary + bullets from story object
6. No Claude called. No generation.

## Article Generation Pipeline
- **Pass 0**: `analyzeSource()` — detects genre, source position, tension, missed angle
- **Pass 0.5**: `selectMode()` — writer picks one of 12 engagement modes from Pass 0 analysis
- **Pass 1**: Full article with editorial brief. Body written AFTER `---` separator as plain text — prose with unescaped quotes never corrupts JSON metadata.
- **Pass 2**: Scaffold restructure into 5-paragraph cadence

12 modes: The Reframe, The Extension, The Complication, The Rebuttal, The Zoom Out, The Zoom In, The Unstated Assumption, The Beneficiary Question, The Historical Echo, The Paradox, The Missing Voice, The So What.

### Article Body Rules (enforced in prompt)
- **5-part rhythm**: claim → specific story/detail → named parallel (person/case/moment) → named trait/mechanism → transferable consequence
- **Colon ban**: colons anywhere in prose — rewrite as two sentences, no exceptions
- **Semicolon ban**: rewrite as two sentences
- **No throat-clearing openers**: "Here's the thing", "The truth is", etc.
- **No vague lesson-gesturing**: "this teaches us", "there's a lesson here"
- **Reader arrives cold**: always name the subject, never assume prior knowledge

## Blob Cache Keys
| Key | Content |
|-----|---------|
| `articles/{editionKey}/{slug}.json` | ArticleCommentary (edition-scoped, no version prefix) |
| `articles/by-slug/{slug}.json` | ArticleCommentary (global reuse — checked first) |
| `articles/v18-v22/{editionKey}/{slug}.json` | Legacy versioned blobs (read fallback only) |
| `feature-creature/v20/{editionKey}.json` | FeatureCreature JSON |
| `synthesis/v1/{editionKey}.json` | Synthesis JSON (includes `imageUrl`) |
| `s1-insight-story/v1/{editionKey}.json` | S1 Insight Story shell (fast re-read cache) |
| `s1-hook-history/used.json` | Rolling 30-day log of S1 hook names + lens domain `[{editionKey, firstName, fullName, domain, concept, usedAt}]` |
| `image-history/used.json` | Rolling 30-day log of used Unsplash photo IDs |
| `archive/editions/{key}.json` | Full PageData for edition |
| `archive/index.json` | ArchiveEntry[] list (max 90) |
| `howto/{actionSlug}.json` | HowTo JSON — generated on first How? click, cached permanently |

**Bump `PROMPT_V`** in `getFullArticle` when changing prompts to invalidate cached articles.

## Unsplash / Image System
- All images from Unsplash only (no RSS/OG scraping)
- `fetchUnsplash()` returns `{ url: string; color?: string } | undefined`
- `photo.color` = Unsplash dominant hex, zero extra API cost
- `Story.imageColor` stores dominant color for overlay use
- FC imageQuery: match mood/tone of source
- Named cultural works → query targets the work, not the literal subject noun

## Writer Personas (66 writers — day-pool no-repeat system)
All nicknames are fictional (never the writer's real first name). Full objects in `lib/stories.ts` WRITERS array.

Each writer object has `name`, `inspiration`, and `style` fields. Signal Desk reads `inspiration` and derives personality from the first sentence of `style`.

**Daily assignment** (`lib/stories.ts`):
- `getDayPool(date)` shuffles all 66 writers once from date seed — one source of truth
- `getWriterAssignments(editionKey)` → pool[slotIndex×11 … +10] (11 articles per edition, no repeats)
- `getSynthWriterIndex(editionKey)` → pool[55 + slotIndex]
- `getFCWriterIndex(editionKey)` → pool[60 + slotIndex]
- 65 of 66 writers assigned per day, none repeat across articles/synthesis/FC

**Full roster** (index → nickname / inspiration):
0=Rex/Hitchens, 1=Eric/Orwell, 2=Margot/Didion, 3=Finn/M.Lewis, 4=Cal/Gladwell, 5=Jack/O'Rourke, 6=Ward/T.Wolfe, 7=Vera/Ephron, 8=Clive/Bryson, 9=Grace/Lamott, 10=Theo/Hornby, 11=Iris/Z.Smith, 12=Milo/Klosterman, 13=Elliot/DFW, 14=Soren/Iyer, 15=Sonia/M.Roach, 16=Edmund/Sacks, 17=Cosmo/Sagan, 18=Victor/Gawande, 19=Mack/Ebert, 20=Wren/Solnit, 21=Lionel/Baldwin, 22=Dash/HST, 23=Felix/Sedaris, 24=Toni/Morrison, 25=Rosa/R.Gay, 26=Marco/Bourdain, 27=Ada/Lebowitz, 28=Nell/Vowell, 29=Arlo/Ronson, 30=Bex/C.Moran, 31=Lena/Tolentino, 32=Jasper/Abdurraqib, 33=Reggie/W.Morris, 34=Otto/Saunders, 35=Cade/Junger, 36=Conrad/Larson, 37=Holt/Taibbi, 38=August/Coates, 39=Sylvia/Malcolm, 40=Barnaby/Mencken, 41=Bruno/Talese, 42=Marcus/R.Holiday, 43=Leon/Taleb, 44=Reid/D.Thompson, 45=Miles/A.Grant, 46=Clare/B.Brown, 47=Earl/Bragg, 48=Hugo/Pinker, 49=Gus/DaveBarry, 50=Constance/Noonan, 51=Rory/Keefe, 52=Dawn/M.Oliver, 53=Basil/Pollan, 54=Nora/Kolbert, 55=Cleo/McMillanCottom, 56=Drake/Grann, 57=Penn/McPhee, 58=Opal/Orlean, 59=Gale/Packer, 60=Lars/L.Wright, 61=Frans/Franzen, 62=Mae/M.Robinson, 63=Taj/T.Cole, 64=Amara/Adichie, 65=Kai/E.Klein

## Writer Lenses (lib/palette.ts — LENSES)
Applied on top of base writer voice for Psychology/HumanPotential articles only.
- **The Elder**: pattern recognition from decades, no moralizing, lets reader draw conclusions
- **The Anthropologist**: field researcher curiosity, behavior vs stated intent, gap is the story

## Layout (EditionView.tsx)
```
Row 1:   [S1 text col 1-5]  [S1 image + S1FlightPaths col 6-13]
Row 2-3: [FC card col 1-6]  [S2 top col 7-13 row 2] [S2 quote col 7-13 row 3]
Below:   Synthesis card → S3-S11 3-column grid
```
**synthFlip**: 40% chance seeded from edition key (not wall clock) to swap Synthesis before FC+S2.

### S1FlightPaths (S1 image overlay)
- Catmull-Rom spline, tension=0.9, horizontal bands per plane (paths never cross)
- Plane count: 45% one, 45% two, 10% three
- Band dividers rotate randomly -30° to +30°, seeded per edition
- Minimum turn radius enforced: waypoints closer than 60 SVG units filtered out
- **Color**: `contrastColor(s1.imageColor)` if present, else `P.accent`

### FC Card
- Inverted colors: `P.ink` background, `P.pageBg` text
- `FlightPathBorder` uses FC angle color (teal/blue/pink), seeded per edition
- Pin: 14×19px, tip on center line via `translate(-50%, calc(-100% + 2.5px))`
- Plane: 42px, angle uses **+90° offset**

### Synthesis Card
- Observation section: circular Unsplash image (200px), `position: absolute, top: 20, right: 80`
- Text has `paddingRight: 252` to avoid overlap
- Sketchy SVG circle border (feTurbulence filter)

### Article Page (app/article/[slug]/page.tsx)
- **Pull quote variety** (3 styles, seeded by `slugSeed % 3`):
  - Style 0: left-border italic blockquote
  - Style 1: large decorative `"` marks, centered
  - Style 2: ornamental SVG divider (8 designs, seeded by `slugSeed % 8`)
- **Related Stories** section above "More From Today's Edition" — same-section first, 2-3 stories
- **How? back-link** uses `ownedTitle || title` (not RSS title)

### Nav
- No Archive button, no Today pill on homepage, no Home button in archive nav
- Previous/Next pills: labeled "Previous Edition" / "Next Edition"

## Palettes (lib/palette.ts)
5 palettes, each edition gets one derived from **edition key hash** (not wall clock).
`setEditionPaletteKey(editionKey)` called at top of EditionView — stable per edition, correct in archives.
`contrastColor(hex)` — WCAG luminance formula, returns black or white.

## Archive Navigation
- `getArchiveList()` sorts by date desc then slot order (early=0 … night=4) — NOT alphabetical
- Home page `prevEdition` anchored to `displayedKey` (most recent warmed entry ≤ requested slot rank)

## Signal Desk (/signal-desk)
Internal password-protected dashboard (password: "office"). Shows all editions with per-story writer assignments, pseudonyms, inspirations. `app/signal-desk/page.tsx` + `DeskClient.tsx`.
Password-protected dashboard showing all editions with per-story writer assignments, pseudonyms, inspirations, and generation status. `app/signal-desk/page.tsx` + `DeskClient.tsx`. Status column shows `✓ OK`, `No Body`, `Pass 1 Fail`, or `Missing` per article row; synthesis and FC rows show their own OK/fail state.

## Feed System (lib/stories.ts — FEEDS array)
Optional fields: `preferRssImage?: boolean`, `slotOnly?: string`.
- `preferRssImage: true` → uses RSS image directly, skips Unsplash
- `slotOnly: "afternoon"` / `"evening"` → filtered out on other slots
- Slot-capped sections (max 1 per edition): Food, Sports, Comics, Anime
- **Known issue**: Anime/Film/Comics items with no named cultural work pass through to generation and produce abstract, rule-breaking articles. Fix: reject at pool-build time if title/content contains no named work.

| Section | Notes |
|---------|-------|
| Technology, Science, Culture, Film, Entertainment, Arts | Core — always active |
| Faith | Sunday early morning only |
| Food (Eater, Bon Appétit) | afternoon only, max 1 |
| Sports (Bleacher Report, The Athletic) | evening only, max 1 |
| Comics (The Beat, CBR, Previews World) | max 1, preferRssImage |
| Anime (ANN, Crunchyroll, MyAnimeList) | max 1, preferRssImage |
| Entertainment K-pop (allkpop, Soompi, Koreaboo) | preferRssImage |

## Dedup Rules
- `loadUsedLinks` walks back 150 editions (~30 days) — hard filter, NO fallback to used links
- Global slug cache (`by-slug/`) — reuse generated content if link recurs
- **Cache validation requires BOTH `cached.body && cached.summary`**
- **S1 Insight hook name + lens domain** (`s1-hook-history/used.json`, 30 days): `getS1Insight` skips lens domains used in the last 3 editions and concepts already seen; injects recent + autopilot first names as a hard exclusion list in the prompt; requires a `hookName` field back and regenerates on a first/full-name collision (`MAX_ATTEMPTS` 2→3), warning to the `/api/warm` log if it still ships one. Both `appendImageHistory` and `appendS1History` MUST be awaited — a floating write in a serverless function gets frozen before it completes.

## S1 Insight (lead personal-development column)
`getS1Insight()` in `lib/stories.ts` — one `claude-sonnet-4-6` call (not Haiku, not the Pass 0→2 pipeline), written from an `INSIGHT_LENSES` (`lib/palette.ts`) lens alone, no RSS source. Bypasses every fitness/uplift/section gate. Story shell at `s1-insight-story/v1/{editionKey}.json`, commentary at `articles/v4/{editionKey}/{slug}.json`.
- Form is rotated per edition to stop any shape calcifying: `HOOK_MODES`, `TITLE_MODES`, `APPLICATION_MODES` (Para 4 opener — added 2026-08-31 after "the hour before X" ran in ~15 of 16 pieces because the prompt's own example used it), and a 40% `freeRhythm` flip. Seed these with `mixedRandom()`, never `seededRandom()` — consecutive edition keys give near-identical hashes and `Math.sin` skews low.
- The model also converges on a favourite *invented* protagonist name ("Priya" led 9 of 16 hooks Aug 25-31 across 8 personas). Exclusion lists must be dynamic (from `s1-hook-history`) and enforced in code, not left to the prompt's self-check — see Dedup Rules.
- Writer from `INSIGHT_WRITER_INDICES` (16 curated, behavioural/warm register only).

## Key Files
| File | Purpose |
|------|---------|
| `app/page.tsx` | Homepage — reads `x-vercel-ip-timezone`, calls `getEditionForTimezone` |
| `components/EditionView.tsx` | Bento grid, all visual components incl. FlightPathBorder, S1FlightPaths |
| `app/EditionCountdown.tsx` | Client countdown, UTC boundaries `[3,7,15,19,23]` |
| `app/article/[slug]/page.tsx` | Article detail, pull quote variety, related stories |
| `app/feature-creature/[slug]/page.tsx` | FC page |
| `app/signal-desk/page.tsx` | Internal editorial dashboard |
| `lib/stories.ts` | All data + generation logic, WRITERS array (66), getDayPool |
| `lib/palette.ts` | Design tokens, 5 rotating palettes, LENSES, `contrastColor()` |
| `app/api/pre-warm/route.ts` | Primary cron entrypoint |
| `app/api/warm/route.ts` | Manual regen entrypoint |
| `vercel.json` | Cron schedule |

## Writing Pipeline Change Rule (enforced everywhere)
Any meaningful change to the article generation pipeline — Pass 0 through Pass 2 prompts, word count rules, rhythm structure, mode logic, caching keys — **must be logged in `writing-changelog.md` before committing**. Each entry needs: what changed, why we tried it, what was observed, and why reverted (if applicable). This file is the institutional memory for the article quality improvement skill. Do not skip this step even for small prompt tweaks.

## Claude API Rule (enforced everywhere)
**Never write `msg.content[0].type` — always `msg.content[0]?.type` with `?? fallback`.** Claude can return `content: []` on rate limit / safety responses (HTTP 200, no rejection). A bare access crashes; optional chaining degrades gracefully. Any new Claude call must follow this pattern from day one.

## Bug Fixes Applied (2026-07-02 / 2026-07-03 / 2026-07-03 session 4)
- **Synthesis + FC writer mismatch**: `getSynthesis` and `getFeatureCreature` were computing writer index independently of day pool. Now both call `getSynthWriterIndex`/`getFCWriterIndex` — Signal Desk and generation are in sync.
- **Blank edition (getSynthesis crash)**: `getSynthesis` had bare `content[0].type` with no optional chaining and no try-catch. When Claude returned empty content, it threw, rejecting `Promise.all` in `buildPageData` before the edition blob was written → blank page. Fixed 2026-07-03.
- **content[0] TypeError (all paths)**: All Claude response reads now use `content[0]?.type` with `?? "{}"` fallback — getHowTo, analyzeSource, selectMode, getSynthesis, getFeatureCreature, getFullArticle (all passes).
- **Pass 1 body cut off**: `max_tokens` raised 950→1600. At 950, JSON metadata consumed the budget before the `---` separator + body could be written. Body was empty, Pass 2 never ran, article fell back to summary+bullets only.
- **`---` separator is correct architecture**: body as plain text after separator, metadata as JSON before. Do NOT split into two calls — title/summary/pullQuote/body must be written in one coherent voice pass.

- **Homepage date mismatch (session 4)**: `dateStr` was from `new Date()` (server UTC), but edition key uses UTC+14 date. Fixed: `getVisitorContext()` computes `dateStr` via `Intl.DateTimeFormat` with `x-vercel-ip-timezone`.
- **`getEditionForTimezone` used UTC+14 date (session 4)**: Visitor at 10pm local July 3 got key `2026-07-04_night`, creating two apparent "July 3 Night" editions. Fixed: now uses visitor's local date via `Intl.DateTimeFormat("en-CA", { timeZone })`.
- **Archive Next Edition leaked future UTC+14 editions (session 4)**: Archive pages showed Next Edition into UTC+14-built-but-visitor-future editions. Fixed: archive page caps `nextEdition` at visitor's current edition rank using `x-vercel-ip-timezone`.
- **S1FlightPaths: always 1 plane (session 4)**: Was probabilistic 1/2/3. Now hardcoded to 1.

### Future-edition leaks (2026-08-10) — read this before touching edition keys
Four fixes landed here; only the last was the bug that was actually visible. The first
three were real but were each downstream of something else, so the symptom survived.
- **Evening slot wraps midnight but its date did not** *(the actual cause)*: `slotFromHour`
  returns `evening` for h≥21 **and** h<6, but paired both with the same `date`. Between
  00:00 and 05:59 local that requested the *coming* evening's key — already built by the
  UTC+14 pre-warm, so the blob existed and was served. At 1:45am Monday readers got
  Monday's Digest, which publishes at 9pm that night. Fixed in `getEditionForTimezone`
  only (h<6 → previous local date). **`getEdition()` must stay unshifted** — the build
  clock is deliberately ahead and the 15:44 UTC cron fires at 05:44 UTC+14, inside the
  wrap window. Also normalise the hour with `% 24`: `en-US` + `hour12:false` reports
  midnight as `"24"`, which silently skips the correction at exactly 00:00.
- **`getPageData` fell forward to UTC+14**: when a visitor's local blob was unwarmed it
  served the UTC+14 edition relabeled with the visitor's label — the exact pattern
  5387bbf reverted ("each edition key owns its label, no cross-slot serving"). The branch
  survived that revert, and without 5e1a391's `sameDate` gate it could cross a date
  boundary, making it broader than the version that was rejected. Now walks *backward*
  via `getPreviousEditionKey` and returns that edition's own label.
- **Archive listing had no visitor filter**: e800ade capped `nextEdition` on
  `archive/[key]`, but `/archive` itself listed every key. Now filtered by `visitorRank`.
  `editionRank` is exported from `lib/stories.ts` — do not re-inline it, it was copy-pasted
  into three files before this.
- **`?? "UTC"` default**: UTC is 7–8h ahead of the US west coast, so an absent
  `x-vercel-ip-timezone` shifted readers forward. Now `FALLBACK_TIMEZONE`
  (`America/Los_Angeles`). Any fallback must lean *behind* the audience, never ahead;
  `getEditionForTimezone`'s catch must not fall through to `getEdition()`.
- **Rule of thumb**: the build clock (UTC+14) is ahead of every reader by design. Future
  keys legitimately exist in blob storage. Every reader-facing surface must therefore
  cap at `getEditionForTimezone(tz)`, and no fallback anywhere may resolve forward.

## Open Items
1. Share button on articles
2. Filter Anime/Film/Comics stories that lack a named cultural work (reject at pool-build time)
