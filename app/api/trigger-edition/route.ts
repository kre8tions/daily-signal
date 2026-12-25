import { NextRequest, NextResponse } from "next/server";
import { buildPageData, labelFromKey } from "@/lib/stories";

export async function POST(req: NextRequest) {
  // Same secret gate as /api/warm and /api/clear-warm. Building an edition spends Anthropic
  // tokens, so an open POST here is a spend-abuse vector; before 2026-12-21 this was the
  // only build route with no gate at all (confirmed open in production).
  const secret = new URL(req.url).searchParams.get("secret");
  if (secret !== process.env.CRON_SECRET) {
    // Fingerprint the caller: a silent 401 is unobservable in Vercel runtime logs
    // (they only show what functions print). UA names the tool, x-forwarded-for
    // its origin. Scheduler hunt: audit-reports/quality-2026-12-21.md.
    console.warn(`[gate-401] /api/trigger-edition ua=${req.headers.get("user-agent") ?? "-"} ip=${req.headers.get("x-forwarded-for") ?? "-"}`);
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { key } = await req.json().catch(() => ({}));
  if (!key || typeof key !== "string") {
    return NextResponse.json({ error: "Missing key" }, { status: 400 });
  }

  const label = labelFromKey(key);
  const pageData = await buildPageData(key, label);
  return NextResponse.json({ ok: true, key, stories: pageData.stories.length, hasWeeklySignal: !!pageData.weeklySignal });
}
