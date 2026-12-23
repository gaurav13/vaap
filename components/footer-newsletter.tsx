'use client'

import { useState, useTransition } from 'react'
import { ArrowRight, Check, Lock } from 'lucide-react'
import { subscribeToNewsletter } from '@/app/actions/newsletter-signup'
import { TurnstileWidget, turnstileSiteKey } from '@/components/turnstile-widget'

export function FooterNewsletter({
  cta,
  privacyNote,
}: {
  cta: string
  privacyNote: string
}) {
  const [email, setEmail] = useState('')
  const [done, setDone] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  const [captchaToken, setCaptchaToken] = useState<string | null>(null)
  const [captchaKey, setCaptchaKey] = useState(0)
  const captchaMissing = Boolean(turnstileSiteKey) && !captchaToken

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!email.trim() || captchaMissing) return
    const formData = new FormData()
    formData.set('email', email)
    formData.set('cf-turnstile-response', captchaToken ?? '')
    setError(null)
    startTransition(async () => {
      const res = await subscribeToNewsletter(formData)
      if (res.ok) {
        setDone(true)
      } else {
        setError(res.error)
        setCaptchaKey((k) => k + 1)
      }
    })
  }

  return (
    <div>
      {done ? (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-xl border border-green-border/40 bg-green/10 px-4 py-3.5 text-sm leading-relaxed text-white"
        >
          <Check className="mt-0.5 size-4 shrink-0 text-green" />
          <span>Almost done. Check your inbox and click the link to confirm your subscription.</span>
        </div>
      ) : (
        <form onSubmit={onSubmit} className="flex flex-col gap-2.5">
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-stretch">
            <label htmlFor="footer-newsletter-email" className="sr-only">
              Email address
            </label>
            <input
              id="footer-newsletter-email"
              type="email"
              required
              maxLength={254}
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Enter your email address"
              aria-invalid={Boolean(error)}
              aria-describedby={error ? 'footer-newsletter-error' : undefined}
              className="min-w-0 flex-1 rounded-xl border border-white/15 bg-white/5 px-4 py-3 text-sm text-white outline-none transition-colors placeholder:text-white/40 focus:border-green-border focus:ring-2 focus:ring-green/25"
            />
            <button
              type="submit"
              disabled={pending || captchaMissing}
              className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-green px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-green/90 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {pending ? 'Sending…' : cta} <ArrowRight className="size-4" />
            </button>
          </div>
          <TurnstileWidget key={captchaKey} action="newsletter" onToken={setCaptchaToken} />
          {error && (
            <p id="footer-newsletter-error" role="alert" className="text-sm text-red-300">
              {error}
            </p>
          )}
        </form>
      )}
      {privacyNote && (
        <p className="mt-3 flex items-center gap-2 text-xs text-white/50">
          <Lock className="size-3.5 text-green" />
          {privacyNote}
        </p>
      )}
    </div>
  )
}
