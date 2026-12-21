const WORKER_INTERVAL_MS = 2 * 60_000
const FIRST_RUN_DELAY_MS = 30_000

/**
 * On the self-hosted server (`next start` under PM2) there is no Vercel cron,
 * so this keeps the email queue moving: scheduled campaigns start on time and
 * failed sends are retried even if nobody presses Send again. It calls the
 * queue route over localhost because the queue code is server-only and cannot
 * be imported here.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return
  if (process.env.NODE_ENV !== "production" || process.env.VERCEL) return
  if (process.env.NEWSLETTER_WORKER === "off") return

  const { randomBytes } = await import("crypto")
  const token = randomBytes(32).toString("hex")
  process.env.NEWSLETTER_WORKER_TOKEN = token
  const url = `http://127.0.0.1:${process.env.PORT || 3000}/api/cron/newsletters`

  let busy = false
  const tick = async () => {
    if (busy) return
    busy = true
    try {
      const res = await fetch(url, { headers: { authorization: `Bearer ${token}` }, cache: "no-store" })
      if (!res.ok) console.error(`[newsletters] background worker got HTTP ${res.status}`)
    } catch (err) {
      console.error("[newsletters] background worker failed:", err)
    } finally {
      busy = false
    }
  }

  setTimeout(tick, FIRST_RUN_DELAY_MS).unref()
  setInterval(tick, WORKER_INTERVAL_MS).unref()
}
