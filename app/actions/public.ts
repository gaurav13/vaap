"use server"

import { db } from "@/lib/db"
import { checkDeliverableEmail } from "@/lib/email-guard"
import { CAPTCHA_FIELD, verifyTurnstile } from "@/lib/turnstile"
import { news, events, eventRsvps, membershipApplications, contactMessages, user } from "@/lib/db/schema"
import { auth } from "@/lib/auth"
import { getSession } from "@/lib/session"
import { desc, eq, gte, and, isNotNull, sql } from "drizzle-orm"
import { headers, cookies } from "next/headers"
import { revalidatePath } from "next/cache"
import { createAttributionForApplication } from "@/lib/referral-engine"
import { notify } from "@/lib/notifications"
import { sendTemplateEmail } from "@/lib/email-templates/service"
import { CONTACT_EMAIL } from "@/lib/contact"
import { getCryptoPayment } from "@/lib/site-settings"
import { stripe } from "@/lib/stripe"
import { getMembershipPlans } from "@/app/actions/cms"
import { getLivePromotions, pricePlan } from "@/lib/promotions"
import { CHECKOUT_GRACE_MS, formatPKR } from "@/lib/promotions-shared"
import { formatAlertDate, sendAdminAlert } from "@/lib/admin-alerts"
import { registrationAlertKey, releaseRegistrationEmailClaims } from "@/lib/email-dedupe"
import { redirect } from "next/navigation"
import { accessForCategory, checkInvitationCode, redeemInvitationCode } from "@/app/actions/invitations"
import {
  consumeToken,
  isValidEmail,
  normalizeEmail,
  sendConfirmedEmail,
  sendVerification,
  type SendVerificationResult,
} from "@/lib/event-registration"

export type CryptoRates = {
  usdPerPkr: number
  xrpPerPkr: number
  source: "live" | "fallback"
}

// Indicative fallback used when the live rate service is unreachable.
const FALLBACK_PKR_PER_USD = 280
const FALLBACK_XRP_USD = 2.5

export async function getCryptoRates(): Promise<CryptoRates> {
  try {
    const res = await fetch(
      "https://api.coingecko.com/api/v3/simple/price?ids=ripple&vs_currencies=usd,pkr",
      { next: { revalidate: 300 }, signal: AbortSignal.timeout(4000) },
    )
    if (res.ok) {
      const data = (await res.json()) as { ripple?: { usd?: number; pkr?: number } }
      const xrpUsd = data?.ripple?.usd
      const xrpPkr = data?.ripple?.pkr
      if (xrpUsd && xrpPkr) {
        return {
          usdPerPkr: xrpUsd / xrpPkr, // (USD per XRP) / (PKR per XRP) = USD per PKR
          xrpPerPkr: 1 / xrpPkr, // XRP per PKR
          source: "live",
        }
      }
    }
  } catch {
    // fall through to indicative rate
  }
  return {
    usdPerPkr: 1 / FALLBACK_PKR_PER_USD,
    xrpPerPkr: 1 / (FALLBACK_PKR_PER_USD * FALLBACK_XRP_USD),
    source: "fallback",
  }
}

// Dynamic, self-serve crypto payment: each membership converts its PKR total
// into the live amount for the coin the applicant chooses, shown alongside the
// receiving wallet address and a QR code. Addresses live in env vars so they
// are never hard-coded and can be rotated without a redeploy.
export type CryptoCoinId = "USDT_TRC20" | "XRP" | "BTC" | "ETH"

export type CryptoCoinConfig = {
  id: CryptoCoinId
  label: string
  network: string
  address: string
  tag: string | null
  pkrPerUnit: number
  decimals: number
}

export type CryptoConfig = {
  coins: CryptoCoinConfig[]
  source: "live" | "fallback"
  instructions: string
}

// Indicative USD prices used only when the live rate service is unreachable.
const CRYPTO_FALLBACK_PKR_PER_USD = 280
const CRYPTO_FALLBACK_USD: Record<string, number> = {
  tether: 1,
  ripple: 2.5,
  bitcoin: 95000,
  ethereum: 3500,
}

const DEFAULT_BTC_ADDRESS = "1FJycQmfrfKkR2bfuuGqKH5CK6yjegqYvT"
const BTC_ADDRESS_PATTERN = /^(bc1[a-z0-9]{25,62}|[13][a-km-zA-HJ-NP-Z1-9]{25,34})$/

// The env var previously held a non-Bitcoin (0x…) value; only honour it when it is a real BTC address.
function resolveBtcAddress(): string {
  const fromEnv = (process.env.CRYPTO_WALLET_BTC || "").trim()
  return BTC_ADDRESS_PATTERN.test(fromEnv) ? fromEnv : DEFAULT_BTC_ADDRESS
}

function envWalletAddresses(): Record<CryptoCoinId, string> {
  return {
    USDT_TRC20: (process.env.CRYPTO_WALLET_USDT_TRC20 || "").trim(),
    XRP: (process.env.CRYPTO_WALLET_XRP || "").trim(),
    BTC: resolveBtcAddress(),
    ETH: (process.env.CRYPTO_WALLET_ETH || "").trim(),
  }
}

// Admin-saved wallets win; blank fields fall back to the env defaults.
async function resolveCryptoWallets() {
  const saved = await getCryptoPayment()
  const env = envWalletAddresses()
  const addresses = {} as Record<CryptoCoinId, string>
  const enabled = {} as Record<CryptoCoinId, boolean>
  for (const id of Object.keys(env) as CryptoCoinId[]) {
    addresses[id] = saved.coins[id].address.trim() || env[id]
    enabled[id] = saved.coins[id].enabled
  }
  return {
    addresses,
    enabled,
    xrpTag: saved.xrpTag.trim() || (process.env.CRYPTO_XRP_TAG || "").trim() || null,
    instructions: saved.instructions.trim(),
  }
}

const COIN_LABELS: Record<CryptoCoinId, string> = {
  USDT_TRC20: "USDT (TRC-20 · Tron)",
  XRP: "XRP (XRP Ledger)",
  BTC: "BTC (Bitcoin)",
  ETH: "ETH (Ethereum · ERC-20)",
}

function isCryptoCoinId(value: string): value is CryptoCoinId {
  return value in COIN_LABELS
}

export async function getCryptoConfig(): Promise<CryptoConfig> {
  const wallets = await resolveCryptoWallets()
  const addresses = wallets.addresses
  const xrpTag = wallets.xrpTag

  let source: "live" | "fallback" = "fallback"
  let prices: Record<string, number> = {
    tether: CRYPTO_FALLBACK_PKR_PER_USD * CRYPTO_FALLBACK_USD.tether,
    ripple: CRYPTO_FALLBACK_PKR_PER_USD * CRYPTO_FALLBACK_USD.ripple,
    bitcoin: CRYPTO_FALLBACK_PKR_PER_USD * CRYPTO_FALLBACK_USD.bitcoin,
    ethereum: CRYPTO_FALLBACK_PKR_PER_USD * CRYPTO_FALLBACK_USD.ethereum,
  }

  try {
    const res = await fetch(
      "https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,ethereum,ripple,tether&vs_currencies=pkr",
      { next: { revalidate: 300 }, signal: AbortSignal.timeout(4000) },
    )
    if (res.ok) {
      const data = (await res.json()) as Record<string, { pkr?: number }>
      const live = {
        tether: data?.tether?.pkr,
        ripple: data?.ripple?.pkr,
        bitcoin: data?.bitcoin?.pkr,
        ethereum: data?.ethereum?.pkr,
      }
      if (live.tether && live.ripple && live.bitcoin && live.ethereum) {
        prices = {
          tether: live.tether,
          ripple: live.ripple,
          bitcoin: live.bitcoin,
          ethereum: live.ethereum,
        }
        source = "live"
      }
    }
  } catch {
    // keep indicative prices
  }

  const coins: CryptoCoinConfig[] = [
    {
      id: "USDT_TRC20",
      label: "USDT",
      network: "TRC-20 · Tron",
      address: addresses.USDT_TRC20,
      tag: null,
      pkrPerUnit: prices.tether,
      decimals: 2,
    },
    {
      id: "XRP",
      label: "XRP",
      network: "XRP Ledger",
      address: addresses.XRP,
      tag: xrpTag,
      pkrPerUnit: prices.ripple,
      decimals: 4,
    },
    {
      id: "BTC",
      label: "BTC",
      network: "Bitcoin",
      address: addresses.BTC,
      tag: null,
      pkrPerUnit: prices.bitcoin,
      decimals: 8,
    },
    {
      id: "ETH",
      label: "ETH",
      network: "Ethereum · ERC-20",
      address: addresses.ETH,
      tag: null,
      pkrPerUnit: prices.ethereum,
      decimals: 6,
    },
  ]

  return { coins: coins.filter((c) => wallets.enabled[c.id]), source, instructions: wallets.instructions }
}

export async function getPublishedNews(limit?: number) {
  const rows = await db.select().from(news).where(eq(news.published, true)).orderBy(desc(news.createdAt))
  return typeof limit === "number" ? rows.slice(0, limit) : rows
}

export async function getCommitteeNews(limit?: number) {
  const rows = await db
    .select()
    .from(news)
    .where(and(eq(news.published, true), isNotNull(news.committeeId)))
    .orderBy(desc(news.createdAt))
  return typeof limit === "number" ? rows.slice(0, limit) : rows
}

export async function getPublishedEvents(limit?: number) {
  const rows = await db
    .select()
    .from(events)
    .where(
      and(
        eq(events.published, true),
        eq(events.status, "approved"),
        gte(events.startsAt, new Date(Date.now() - 1000 * 60 * 60 * 24)),
      ),
    )
    .orderBy(events.startsAt)
  return typeof limit === "number" ? rows.slice(0, limit) : rows
}

/** Every approved, published event (upcoming and past), soonest first. */
export async function getAllPublicEvents() {
  return db
    .select()
    .from(events)
    .where(and(eq(events.published, true), eq(events.status, "approved")))
    .orderBy(events.startsAt)
}

export async function getEventById(id: number) {
  const rows = await db
    .select()
    .from(events)
    .where(and(eq(events.id, id), eq(events.published, true), eq(events.status, "approved")))
    .limit(1)
  return rows[0] ?? null
}

export async function getEventBySlug(slug: string) {
  const rows = await db
    .select()
    .from(events)
    .where(and(eq(events.slug, slug), eq(events.published, true), eq(events.status, "approved")))
    .limit(1)
  return rows[0] ?? null
}

export async function getEventRsvps(eventId: number) {
  return db
    .select({
      id: eventRsvps.id,
      name: eventRsvps.name,
      createdAt: eventRsvps.createdAt,
    })
    .from(eventRsvps)
    .where(and(eq(eventRsvps.eventId, eventId), eq(eventRsvps.status, "confirmed")))
    .orderBy(eventRsvps.createdAt)
}

export async function getEventRsvpCount(eventId: number) {
  const rows = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(eventRsvps)
    .where(and(eq(eventRsvps.eventId, eventId), eq(eventRsvps.status, "confirmed")))
  return rows[0]?.count ?? 0
}

export type RsvpResult =
  | { ok: true; status: "confirmed"; already?: boolean }
  | { ok: true; status: "pending"; email: string; notice?: string }
  | { ok: false; error: string }

function verificationNotice(res: SendVerificationResult) {
  if (res.ok) return undefined
  if (res.reason === "cooldown") return `We just sent a link. You can request another in ${res.retryAfterSec}s.`
  if (res.reason === "limit") return "Too many verification emails were requested. Please try again later."
  return "We couldn't send the verification email right now. Please try resending in a moment."
}

function refreshEventPaths(ev: { id: number; slug: string | null }) {
  revalidatePath(`/events/${ev.slug || ev.id}`)
  revalidatePath(`/admin/events/${ev.id}/participants`)
  revalidatePath("/admin/participants")
  revalidatePath("/events")
}

/** One admin alert per registration ID, no matter how often the form is resubmitted. */
function alertRegistration(
  rsvpId: number,
  name: string,
  email: string,
  ev: { id: number; title: string },
  verified: boolean,
) {
  sendAdminAlert(
    "registration",
    {
      name,
      email,
      eventName: ev.title,
      registeredAt: formatAlertDate(),
      emailVerified: verified ? "Yes" : "Not yet — verification link sent",
      status: verified ? "Confirmed" : "Pending verification",
      reviewUrl: `/admin/events/${ev.id}/participants`,
    },
    { dedupeKey: (to) => registrationAlertKey(rsvpId, to) },
  )
}

/**
 * Registers an attendee. Registrations stay "pending" until the email is verified
 * through a single-use link; members whose account email is already verified and
 * matches the email entered are confirmed straight away.
 */
export async function rsvpToEvent(formData: FormData): Promise<RsvpResult> {
  const eventId = Number.parseInt(String(formData.get("eventId") ?? ""), 10)
  const name = String(formData.get("name") ?? "").trim().slice(0, 120)
  const email = normalizeEmail(formData.get("email"))
  const organization = String(formData.get("organization") ?? "").trim().slice(0, 160)

  if (!Number.isFinite(eventId)) return { ok: false, error: "Invalid event." }
  if (!name) return { ok: false, error: "Please enter your name." }
  if (!isValidEmail(email)) return { ok: false, error: "Please enter a valid email address." }
  const deliverable = await checkDeliverableEmail(email)
  if (!deliverable.ok) return { ok: false, error: deliverable.error }

  const ev = await getEventById(eventId)
  if (!ev) return { ok: false, error: "This event is no longer available." }

  let userId: string | null = null
  let inboxAlreadyVerified = false
  try {
    const session = await auth.api.getSession({ headers: await headers() })
    userId = session?.user?.id ?? null
    inboxAlreadyVerified = Boolean(session?.user?.emailVerified) && normalizeEmail(session?.user?.email) === email
  } catch {
    userId = null
  }

  const findExisting = async () =>
    (await db.select().from(eventRsvps).where(and(eq(eventRsvps.eventId, eventId), eq(eventRsvps.email, email))).limit(1))[0]

  let rsvp = await findExisting()
  if (rsvp?.status === "confirmed") return { ok: true, status: "confirmed", already: true }

  try {
    if (rsvp) {
      if (rsvp.status === "cancelled") await releaseRegistrationEmailClaims(rsvp.id)
      ;[rsvp] = await db
        .update(eventRsvps)
        .set({ name, organization, userId: rsvp.userId ?? userId, status: "pending", cancelledAt: null })
        .where(eq(eventRsvps.id, rsvp.id))
        .returning()
    } else {
      const [inserted] = await db
        .insert(eventRsvps)
        .values({ eventId, userId, name, email, organization, status: "pending" })
        .onConflictDoNothing()
        .returning()
      rsvp = inserted ?? (await findExisting())
    }
  } catch (err) {
    console.log("[v0] rsvp save failed:", err instanceof Error ? err.message : err)
    return { ok: false, error: "Could not register. Please try again." }
  }
  if (!rsvp) return { ok: false, error: "Could not register. Please try again." }
  if (rsvp.status === "confirmed") return { ok: true, status: "confirmed", already: true }

  if (inboxAlreadyVerified) {
    await db
      .update(eventRsvps)
      .set({ status: "confirmed", verifiedAt: new Date(), verifyTokenHash: null, verifyExpiresAt: null })
      .where(eq(eventRsvps.id, rsvp.id))
    await sendConfirmedEmail(rsvp, ev)
    alertRegistration(rsvp.id, name, email, ev, true)
    refreshEventPaths(ev)
    return { ok: true, status: "confirmed" }
  }

  const sent = await sendVerification(rsvp, ev)
  alertRegistration(rsvp.id, name, email, ev, false)
  refreshEventPaths(ev)
  return { ok: true, status: "pending", email, notice: verificationNotice(sent) }
}

/** Sends a new verification link. The response is identical whether or not a registration exists. */
export async function resendRsvpVerification(formData: FormData): Promise<{ ok: boolean; message: string }> {
  const eventId = Number.parseInt(String(formData.get("eventId") ?? ""), 10)
  const email = normalizeEmail(formData.get("email"))
  const generic = "If there's a pending registration for this email, a new verification link is on its way."
  if (!Number.isFinite(eventId) || !isValidEmail(email)) return { ok: false, message: "Please enter a valid email address." }

  const [row] = await db
    .select({ rsvp: eventRsvps, event: events })
    .from(eventRsvps)
    .innerJoin(events, eq(events.id, eventRsvps.eventId))
    .where(and(eq(eventRsvps.eventId, eventId), eq(eventRsvps.email, email), eq(eventRsvps.status, "pending")))
    .limit(1)
  if (!row) return { ok: true, message: generic }

  const sent = await sendVerification(row.rsvp, row.event)
  return sent.ok ? { ok: true, message: generic } : { ok: false, message: verificationNotice(sent) ?? generic }
}

export async function confirmRsvpAction(formData: FormData) {
  const token = String(formData.get("token") ?? "")
  const res = await consumeToken(token)
  if (!res.ok) redirect(`/rsvp/confirm?token=${encodeURIComponent(token)}`)
  refreshEventPaths(res.event)
  redirect(`/rsvp/confirm?confirmed=${res.event.id}`)
}

const VERIFY_TO_APPLY = "Please sign in with a verified email address before applying for membership."

// Applications are only accepted from a signed-in account whose email is verified, and always
// under that account's email, so throwaway or fake addresses can no longer create applications.
async function verifiedApplicantEmail(): Promise<string | null> {
  const session = await getSession().catch(() => null)
  const u = session?.user as { email?: string; emailVerified?: boolean } | undefined
  return u?.email && u.emailVerified ? u.email.trim().toLowerCase() : null
}

export async function submitMembershipApplication(formData: FormData) {
  const name = String(formData.get("name") ?? "").trim()
  const email = await verifiedApplicantEmail()
  if (!email) return { ok: false, error: VERIFY_TO_APPLY }
  const organization = String(formData.get("organization") ?? "").trim()
  const category = String(formData.get("category") ?? "Corporate Members")
  const message = String(formData.get("message") ?? "").trim()

  if (!name || !email) {
    return { ok: false, error: "Name and email are required." }
  }
  const human = await verifyTurnstile(String(formData.get(CAPTCHA_FIELD) ?? ""), "membership")
  if (!human.ok) return { ok: false, error: human.error }
  const deliverable = await checkDeliverableEmail(email)
  if (!deliverable.ok) return { ok: false, error: deliverable.error }

  await db.insert(membershipApplications).values({
    name,
    email,
    organization: organization || null,
    category,
    message,
  })

  await notify({
    email,
    type: "application",
    title: "Membership application received",
    body: `Thank you, ${name}. We've received your ${category} application and will be in touch shortly.`,
    link: "/dashboard/applications",
    emailKey: "application.enquiry-received",
    emailVars: { name, category },
  })
  await notify({
    role: "staff",
    type: "application",
    title: "New membership enquiry",
    body: `${name} submitted a ${category} membership enquiry.`,
    link: "/admin/applications",
  })

  return { ok: true }
}

export type ApplicationInput = {
  // Set when a draft (incomplete) record already exists for this applicant, so
  // we complete that row instead of creating a duplicate.
  applicationId?: number | null
  category: string
  name: string
  email: string
  organization?: string
  registrationNumber?: string
  website?: string
  industrySector?: string
  designation?: string
  phone?: string
  cnic?: string
  paymentMethod?: string
  txid?: string
  cryptoCoin?: string
  admissionFee?: string
  annualFee?: string
  totalAmount?: string
  // Referral code captured from a /join?ref= link (or the vaap_ref cookie).
  refCode?: string
  // Required for invite-only categories (Academic & Research).
  invitationCode?: string
  captchaToken?: string
}

export type IncompleteInput = {
  applicationId?: number | null
  category: string
  name: string
  email: string
  organization?: string
  registrationNumber?: string
  website?: string
  industrySector?: string
  designation?: string
  phone?: string
  cnic?: string
  paymentMethod?: string
  admissionFee?: string
  annualFee?: string
  totalAmount?: string
}

function clean(value: string | undefined): string {
  return (value ?? "").trim()
}

async function canUpdateApplication(id: number, email: string) {
  const [row] = await db
    .select({ email: membershipApplications.email, completed: membershipApplications.completed })
    .from(membershipApplications)
    .where(eq(membershipApplications.id, id))
    .limit(1)
  if (!row || row.completed) return false
  return row.email.trim().toLowerCase() === email.trim().toLowerCase()
}

function buildReference(id: number, createdAt?: Date | null): string {
  const year = new Date(createdAt ?? Date.now()).getFullYear()
  return `VAAP-${year}-${String(id).padStart(6, "0")}`
}

function generateTempPassword(): string {
  const rand = () => Math.random().toString(36).slice(2, 8)
  // Mixed case + digits to satisfy common password rules; shown once to the applicant.
  return `Vaap-${rand()}${rand().toUpperCase()}`
}

// Creates a Better Auth login for the applicant so they immediately get member
// access. Idempotent: skips silently if an account with this email exists.
// Role defaults to "member" (roles are never settable at sign-up).
async function provisionMemberAccount(
  name: string,
  email: string,
): Promise<{ created: boolean; tempPassword?: string }> {
  try {
    const [existing] = await db.select({ id: user.id }).from(user).where(eq(user.email, email)).limit(1)
    if (existing) return { created: false }
    const tempPassword = generateTempPassword()
    await auth.api.signUpEmail({ body: { name, email, password: tempPassword } })
    return { created: true, tempPassword }
  } catch {
    // Never block application submission on account creation.
    return { created: false }
  }
}

// Persists the applicant's basic details (name, email, phone, CNIC) as an
// INCOMPLETE application the moment they finish the Information step. If they
// abandon the flow at the payment stage, this row remains so the admin team can
// follow up. Returns the row id so a later full submit completes the same row.
export async function saveIncompleteApplication(input: IncompleteInput) {
  const name = clean(input.name)
  const email = await verifiedApplicantEmail()
  if (!email) return { ok: false as const }
  const category = clean(input.category) || "Corporate Membership"

  if (!name || !email) return { ok: false as const }
  if (!(await checkDeliverableEmail(email)).ok) return { ok: false as const }
  if ((await accessForCategory(category)) === "admin") return { ok: false as const }

  const values = {
    name,
    email,
    category,
    organization: clean(input.organization) || null,
    registrationNumber: clean(input.registrationNumber) || null,
    website: clean(input.website) || null,
    industrySector: clean(input.industrySector) || null,
    designation: clean(input.designation) || null,
    phone: clean(input.phone) || null,
    cnic: clean(input.cnic) || null,
    paymentMethod: clean(input.paymentMethod) || null,
    admissionFee: clean(input.admissionFee) || null,
    annualFee: clean(input.annualFee) || null,
    totalAmount: clean(input.totalAmount) || null,
    message: `Incomplete application for ${category} — stopped before final submit.`,
  }

  try {
    if (input.applicationId) {
      if (!(await canUpdateApplication(input.applicationId, email))) {
        return { ok: false as const }
      }
      await db
        .update(membershipApplications)
        .set(values)
        .where(
          and(eq(membershipApplications.id, input.applicationId), eq(membershipApplications.completed, false)),
        )
      revalidatePath("/admin/applications")
      return { ok: true as const, applicationId: input.applicationId }
    }

    const [inserted] = await db
      .insert(membershipApplications)
      .values({ ...values, completed: false, status: "pending" })
      .returning({ id: membershipApplications.id, createdAt: membershipApplications.createdAt })

    const reference = buildReference(inserted.id, inserted.createdAt)
    await db
      .update(membershipApplications)
      .set({ reference })
      .where(eq(membershipApplications.id, inserted.id))

    revalidatePath("/admin/applications")
    return { ok: true as const, applicationId: inserted.id, reference }
  } catch {
    return { ok: false as const }
  }
}

// Full multi-step membership application submitted from /membership/apply.
// Card / crypto card details are intentionally never persisted — only the
// chosen payment method and (for crypto) the transaction ID are stored.
// Completing an application also provisions the applicant a member login.
/**
 * The discount the applicant is entitled to, decided on the server only.
 * Card: read from the Stripe session, which locked the price when it was created.
 * Crypto: the live promotion, honouring payments made just before it ended.
 */
async function resolveAgreedPromotion(
  category: string,
  paymentMethod: string,
  txid: string | null,
): Promise<{ promotionId: number; promotionName: string; discountPkr: number; totalPkr: number } | null> {
  try {
    if (paymentMethod === "card") {
      if (!txid?.startsWith("cs_")) return null
      const session = await stripe.checkout.sessions.retrieve(txid)
      const promotionId = Number(session.metadata?.promotionId)
      if (!promotionId || session.payment_status !== "paid") return null
      return {
        promotionId,
        promotionName: session.metadata?.promotionName || "Promotion",
        discountPkr: Number(session.metadata?.discountPkr) || 0,
        totalPkr: Math.round((session.amount_total ?? 0) / 100),
      }
    }
    if (paymentMethod === "crypto") {
      const plan = (await getMembershipPlans()).find((p) => p.title === category)
      if (!plan) return null
      const pricing = pricePlan(plan, await getLivePromotions(new Date(), CHECKOUT_GRACE_MS))
      if (!pricing.promotion) return null
      return {
        promotionId: pricing.promotion.id,
        promotionName: pricing.promotion.name,
        discountPkr: pricing.discountPkr,
        totalPkr: pricing.finalPkr,
      }
    }
  } catch (err) {
    console.error("[promotions] could not resolve agreed price:", err)
  }
  return null
}

export async function submitFullApplication(input: ApplicationInput) {
  const name = clean(input.name)
  const email = await verifiedApplicantEmail()
  if (!email) return { ok: false as const, error: VERIFY_TO_APPLY }
  const category = clean(input.category) || "Corporate Membership"

  if (!name || !email) {
    return { ok: false as const, error: "Full name and email address are required." }
  }
  const human = await verifyTurnstile(input.captchaToken, "membership")
  if (!human.ok) return { ok: false as const, error: human.error }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false as const, error: "Please enter a valid email address." }
  }
  const deliverable = await checkDeliverableEmail(email)
  if (!deliverable.ok) return { ok: false as const, error: deliverable.error }

  const access = await accessForCategory(category)
  if (access === "admin") {
    return {
      ok: false as const,
      error: "Government & Public Institution memberships are enrolled by the VAAP team. Please contact us.",
    }
  }
  if (access === "invite") {
    const check = await checkInvitationCode(clean(input.invitationCode))
    if (!check.ok) return { ok: false as const, error: check.error }
  }

  // Invite-only memberships carry no payment; ignore any payment fields sent by the client.
  const paymentRequired = access === "open"
  const paymentMethod = paymentRequired ? clean(input.paymentMethod) : ""
  const requestedCoin = clean(input.cryptoCoin)
  // The wallet address is resolved server-side so a tampered client cannot change what is recorded.
  const cryptoCoin = paymentMethod === "crypto" && isCryptoCoinId(requestedCoin) ? requestedCoin : null
  const cryptoAddress = cryptoCoin ? (await resolveCryptoWallets()).addresses[cryptoCoin] || null : null

  const values = {
    name,
    email,
    category,
    organization: clean(input.organization) || null,
    registrationNumber: clean(input.registrationNumber) || null,
    website: clean(input.website) || null,
    industrySector: clean(input.industrySector) || null,
    designation: clean(input.designation) || null,
    phone: clean(input.phone) || null,
    cnic: clean(input.cnic) || null,
    paymentMethod: paymentMethod || null,
    txid: paymentRequired ? clean(input.txid) || null : null,
    cryptoCoin,
    cryptoAddress,
    admissionFee: clean(input.admissionFee) || null,
    annualFee: clean(input.annualFee) || null,
    totalAmount: paymentRequired ? clean(input.totalAmount) || null : "No payment required",
    message: paymentRequired ? `Application for ${category}.` : `Invited application for ${category} — no payment required.`,
    completed: true,
    promotionId: null as number | null,
    promotionName: null as string | null,
    discountAmount: null as number | null,
  }

  if (paymentRequired) {
    const agreed = await resolveAgreedPromotion(category, paymentMethod, values.txid)
    if (agreed) {
      values.promotionId = agreed.promotionId
      values.promotionName = agreed.promotionName
      values.discountAmount = agreed.discountPkr
      values.totalAmount = formatPKR(agreed.totalPkr)
      values.message = `Application for ${category} (${agreed.promotionName}: ${formatPKR(agreed.discountPkr)} discount).`
    }
  }

  try {
    let reference: string | null = null

    // Consume one use of the code right before persisting so concurrent
    // submissions cannot exceed the code's usage limit.
    let invitationCode: string | null = null
    if (access === "invite") {
      invitationCode = await redeemInvitationCode(clean(input.invitationCode))
      if (!invitationCode) {
        return { ok: false as const, error: "This invitation code is invalid, expired, or has already been used." }
      }
    }
    Object.assign(values, { invitationCode })

    if (input.applicationId) {
      if (!(await canUpdateApplication(input.applicationId, email))) {
        return { ok: false as const, error: "This application can no longer be updated." }
      }
      await db
        .update(membershipApplications)
        .set(values)
        .where(
          and(eq(membershipApplications.id, input.applicationId), eq(membershipApplications.completed, false)),
        )

      const [row] = await db
        .select({ reference: membershipApplications.reference, createdAt: membershipApplications.createdAt })
        .from(membershipApplications)
        .where(eq(membershipApplications.id, input.applicationId))
        .limit(1)

      reference = row?.reference ?? null
      if (!reference) {
        reference = buildReference(input.applicationId, row?.createdAt)
        await db
          .update(membershipApplications)
          .set({ reference })
          .where(eq(membershipApplications.id, input.applicationId))
      }
    } else {
      const [inserted] = await db
        .insert(membershipApplications)
        .values(values)
        .returning({ id: membershipApplications.id, createdAt: membershipApplications.createdAt })

      reference = buildReference(inserted.id, inserted.createdAt)
      await db
        .update(membershipApplications)
        .set({ reference })
        .where(eq(membershipApplications.id, inserted.id))
    }

    const account = await provisionMemberAccount(name, email)

    // Lock referral attribution (if any) to this application. The code arrives
    // either from the form or the `vaap_ref` cookie set by a /join?ref= link.
    // A reward is NOT created here — only later, on official approval.
    try {
      const cookieStore = await cookies()
      const refCode = clean(input.refCode) || cookieStore.get("vaap_ref")?.value || ""
      if (refCode) {
        const appId =
          input.applicationId ??
          (
            await db
              .select({ id: membershipApplications.id })
              .from(membershipApplications)
              .where(eq(membershipApplications.email, email))
              .orderBy(desc(membershipApplications.createdAt))
              .limit(1)
          )[0]?.id
        if (appId) {
          await createAttributionForApplication({ applicationId: appId, email, code: refCode })
        }
      }
    } catch (err) {
      console.log("[v0] attribution error:", err instanceof Error ? err.message : err)
    }

    revalidatePath("/admin/applications")

    // Confirm submission to the applicant (email + in-app once their account
    // exists) and alert staff to the new application. Never block on this.
    await notify({
      email,
      type: "application",
      title: "Membership application received",
      body: `Thank you, ${name}. We've received your ${category} application${reference ? ` (ref ${reference})` : ""} and our team will review it shortly.`,
      link: "/dashboard/applications",
      emailKey: "application.received",
      emailVars: { name, category, reference: reference ?? "" },
    })
    const paymentLabel =
      paymentMethod === "crypto" ? "Crypto Payment" : paymentMethod === "card" ? "Credit / Debit Card" : "Not specified"
    const coinLabel = cryptoCoin ? COIN_LABELS[cryptoCoin] : "N/A (not a crypto payment)"
    const paymentSummary = cryptoCoin
      ? ` via ${COIN_LABELS[cryptoCoin]} to ${cryptoAddress ?? "an unconfigured wallet"}`
      : ` via ${paymentLabel}`

    await notify({
      role: "staff",
      type: "application",
      title: paymentRequired ? "New paid membership application" : "New invited membership application",
      body: `${name} applied for ${category}${reference ? ` (ref ${reference})` : ""}${paymentSummary}.${values.txid ? ` TXID: ${values.txid}` : ""}`,
      link: "/admin/applications",
    })
    await notify({
      role: "admin",
      type: "application",
      title: paymentRequired ? "New paid membership application" : "New invited membership application",
      body: `${name} applied for ${category}${reference ? ` (ref ${reference})` : ""}${paymentSummary}.${values.txid ? ` TXID: ${values.txid}` : ""}`,
      link: "/admin/applications",
    })
    try {
      await sendTemplateEmail({
        to: CONTACT_EMAIL,
        key: "admin.new-paid-application",
        vars: {
          name,
          category,
          email,
          phone: values.phone ?? "Not provided",
          organization: values.organization ?? "Not provided",
          reference: reference ?? "Not assigned",
          paymentMethod: paymentLabel,
          cryptoCoin: coinLabel,
          walletAddress: cryptoAddress ?? "N/A",
          transactionId: values.txid ?? "Not provided",
          totalAmount: values.totalAmount ?? "Not provided",
        },
      })
    } catch (err) {
      console.log("[v0] admin application alert failed:", err instanceof Error ? err.message : err)
    }

    return { ok: true as const, reference, account }
  } catch {
    return { ok: false as const, error: "We couldn't submit your application. Please try again." }
  }
}

export async function submitContactMessage(formData: FormData) {
  const name = String(formData.get("name") ?? "").trim()
  const email = String(formData.get("email") ?? "").trim()
  const subject = String(formData.get("subject") ?? "").trim()
  const message = String(formData.get("message") ?? "").trim()

  if (!name || !email || !message) {
    return { ok: false, error: "Please fill in all required fields." }
  }
  const human = await verifyTurnstile(String(formData.get(CAPTCHA_FIELD) ?? ""), "contact")
  if (!human.ok) return { ok: false, error: human.error }
  const deliverable = await checkDeliverableEmail(email)
  if (!deliverable.ok) return { ok: false, error: deliverable.error }

  await db.insert(contactMessages).values({ name, email, subject, message })

  sendAdminAlert("contact", {
    name: name.slice(0, 120),
    email: email.slice(0, 200),
    subject: subject.slice(0, 200) || "(no subject)",
    message: message.slice(0, 3000),
    submittedAt: formatAlertDate(),
    reviewUrl: "/admin/messages",
  })

  return { ok: true }
}
