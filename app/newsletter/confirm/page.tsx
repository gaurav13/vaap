import Link from "next/link"
import { redirect } from "next/navigation"
import { confirmNewsletterSignup } from "@/app/actions/newsletter-signup"
import { verifyToken } from "@/lib/email-tokens"

export const metadata = { title: "Confirm newsletter | VAAP", robots: { index: false } }

async function confirm(formData: FormData) {
  "use server"
  const result = await confirmNewsletterSignup(String(formData.get("token") ?? ""))
  redirect(`/newsletter/confirm?status=${result}`)
}

export default async function ConfirmNewsletterPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string; status?: string }>
}) {
  const sp = await searchParams
  const payload = sp.status ? null : verifyToken(sp.token, "newsletter")
  const invalid = sp.status === "invalid" || (!sp.status && !payload)

  return (
    <main className="flex min-h-svh items-center justify-center bg-surface px-5 py-16">
      <div className="w-full max-w-md rounded-xl border border-line bg-card p-8 shadow-sm">
        <p className="text-xs font-semibold uppercase tracking-widest text-green">VAAP newsletter</p>
        {sp.status === "done" ? (
          <>
            <h1 className="mt-3 text-2xl font-semibold text-balance text-ink">You&apos;re subscribed</h1>
            <p className="mt-2 leading-relaxed text-body">Thanks for confirming. You&apos;ll receive our next newsletter.</p>
          </>
        ) : invalid ? (
          <>
            <h1 className="mt-3 text-2xl font-semibold text-balance text-ink">This link has expired</h1>
            <p className="mt-2 leading-relaxed text-body">
              Confirmation links last 3 days. Sign up again from the footer of any page to get a new one.
            </p>
          </>
        ) : (
          <>
            <h1 className="mt-3 text-2xl font-semibold text-balance text-ink">Confirm your subscription</h1>
            <p className="mt-2 leading-relaxed text-body">
              Subscribe <span className="font-medium text-ink">{payload?.email}</span> to the VAAP newsletter?
            </p>
            <form action={confirm} className="mt-6">
              <input type="hidden" name="token" value={sp.token ?? ""} />
              <button
                type="submit"
                className="inline-flex w-full items-center justify-center rounded-xl bg-green px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-green/90"
              >
                Confirm subscription
              </button>
            </form>
          </>
        )}
        <Link href="/" className="mt-6 inline-block text-sm font-medium text-green hover:underline">
          Back to VAAP
        </Link>
      </div>
    </main>
  )
}
