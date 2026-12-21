import { NextResponse } from "next/server"
import { runNewsletterQueue } from "@/lib/newsletter/engine"

export const maxDuration = 300

function isAuthorized(request: Request) {
  const auth = request.headers.get("authorization")
  const secret = process.env.CRON_SECRET
  if (secret && auth === `Bearer ${secret}`) return true
  // Random per-process token set by instrumentation.ts for the self-hosted background worker.
  const workerToken = process.env.NEWSLETTER_WORKER_TOKEN
  if (workerToken && auth === `Bearer ${workerToken}`) return true
  // Fail closed in production so the queue cannot be triggered publicly.
  return !secret && process.env.NODE_ENV !== "production"
}

export async function GET(request: Request) {
  if (!isAuthorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  try {
    const result = await runNewsletterQueue({ budgetMs: 270_000 })
    return NextResponse.json({ ok: true, ...result })
  } catch (err) {
    console.error("[newsletters] queue run failed:", err)
    return NextResponse.json({ ok: false, error: err instanceof Error ? err.message : "failed" }, { status: 500 })
  }
}
