"use server"

import { and, eq, lt, ne } from "drizzle-orm"
import { revalidatePath } from "next/cache"
import { db } from "@/lib/db"
import { emailSuppressions, newsletterSubscribers } from "@/lib/db/schema"
import { checkDeliverableEmail } from "@/lib/email-guard"
import { createToken, verifyToken } from "@/lib/email-tokens"
import { appBaseUrl } from "@/lib/email-templates/service"
import { sendEmail } from "@/lib/mailer"
import { NEWSLETTER_TOPIC } from "@/lib/newsletter/audience"
import { CAPTCHA_FIELD, verifyTurnstile } from "@/lib/turnstile"

const RESEND_COOLDOWN_MS = 60 * 60 * 1000
const CONFIRM_TTL_DAYS = 3

type SignupResult = { ok: true } | { ok: false; error: string }

/**
 * Footer signups start as "pending" and only join the newsletter audience once
 * the owner of the address clicks the confirmation link. The response is the
 * same whether or not the address is already known, so it can't be used to
 * probe the subscriber list.
 */
export async function subscribeToNewsletter(formData: FormData): Promise<SignupResult> {
  const email = String(formData.get("email") ?? "").trim().toLowerCase()
  if (!email || email.length > 254) return { ok: false, error: "Please enter a valid email address." }

  const human = await verifyTurnstile(String(formData.get(CAPTCHA_FIELD) ?? ""), "newsletter")
  if (!human.ok) return { ok: false, error: human.error }

  const deliverable = await checkDeliverableEmail(email)
  if (!deliverable.ok) return { ok: false, error: deliverable.error }

  try {
    const inserted = await db
      .insert(newsletterSubscribers)
      .values({ email, source: "footer", status: "pending", consentNote: "Footer signup, awaiting email confirmation" })
      .onConflictDoNothing()
      .returning({ id: newsletterSubscribers.id })

    let shouldSend = inserted.length > 0
    if (!shouldSend) {
      // Re-request for a known, unconfirmed address: claim the resend slot atomically
      // so repeated submissions can't flood someone's inbox.
      const now = new Date()
      const claimed = await db
        .update(newsletterSubscribers)
        .set({ status: "pending", createdAt: now })
        .where(
          and(
            eq(newsletterSubscribers.email, email),
            ne(newsletterSubscribers.status, "subscribed"),
            lt(newsletterSubscribers.createdAt, new Date(now.getTime() - RESEND_COOLDOWN_MS)),
          ),
        )
        .returning({ id: newsletterSubscribers.id })
      shouldSend = claimed.length > 0
    }

    if (shouldSend) {
      const url = `${appBaseUrl()}/newsletter/confirm?token=${encodeURIComponent(
        createToken("newsletter", email, { ttlDays: CONFIRM_TTL_DAYS }),
      )}`
      await sendEmail({
        to: email,
        subject: "Confirm your VAAP newsletter subscription",
        templateKey: "newsletter.confirm-signup",
        html: `<p>Hello,</p><p>Someone (hopefully you) asked to receive the VAAP newsletter at this address.</p><p><a href="${url}">Confirm my subscription</a></p><p>If you didn't request this, ignore this email and you won't hear from us.</p>`,
        text: `Someone (hopefully you) asked to receive the VAAP newsletter at this address.\n\nConfirm your subscription: ${url}\n\nIf you didn't request this, ignore this email and you won't hear from us.`,
      })
    }
    return { ok: true }
  } catch (err) {
    console.error("[v0] newsletter signup failed:", err instanceof Error ? err.message : err)
    return { ok: false, error: "We couldn't save your signup. Please try again." }
  }
}

/** Called from the confirmation page's button, never from a bare link visit. */
export async function confirmNewsletterSignup(token: string): Promise<"done" | "invalid"> {
  const payload = verifyToken(token, "newsletter")
  if (!payload) return "invalid"

  const updated = await db
    .update(newsletterSubscribers)
    .set({ status: "subscribed", consentNote: `Confirmed by email link on ${new Date().toISOString().slice(0, 10)}` })
    .where(eq(newsletterSubscribers.email, payload.email))
    .returning({ id: newsletterSubscribers.id })
  if (updated.length === 0) return "invalid"

  // An explicit re-opt-in lifts a past newsletter unsubscribe (not hard bounces or "all").
  await db
    .delete(emailSuppressions)
    .where(
      and(
        eq(emailSuppressions.email, payload.email),
        eq(emailSuppressions.topic, NEWSLETTER_TOPIC),
        eq(emailSuppressions.reason, "unsubscribed"),
      ),
    )
  revalidatePath("/admin/newsletters")
  return "done"
}
