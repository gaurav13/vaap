"use client"

import { useState, useTransition } from "react"
import { ArrowLeft, Loader2, Save } from "lucide-react"
import { cn } from "@/lib/utils"
import { createAdminArticle, updateAdminArticle } from "@/app/actions/articles"
import { RichTextField } from "@/components/admin/rich-text-editor"
import { CoverImageField } from "@/components/member/cover-image-field"
import { ArticleAttachmentsField } from "@/components/articles/article-attachments-field"
import { postImageUpload } from "@/lib/client-image"
import type { ArticleAttachment } from "@/lib/article-attachments"

export type AdminArticle = {
  id: number
  title: string
  slug: string
  category: string
  excerpt: string
  content: string
  tags: string
  seoTitle: string
  seoDescription: string
  attachments: ArticleAttachment[]
  authorName: string
  authorRole: string
  image: string | null
  status: string
  updatedAt: string
  publishedAt: string | null
}

export const ARTICLE_CATEGORIES = ["Insight", "Policy", "Research", "Community", "Announcement", "Education"]

const inputCls =
  "w-full rounded-lg border border-line bg-card px-3 py-2.5 text-sm text-heading outline-none focus:border-green"

function uploadAdminArticleImage(file: File) {
  return postImageUpload("/api/admin/upload", file, { folder: "articles" })
}

type Draft = Omit<AdminArticle, "id" | "slug" | "authorName" | "authorRole" | "status" | "updatedAt" | "publishedAt">

function toDraft(article: AdminArticle | null): Draft {
  return {
    title: article?.title ?? "",
    category: article?.category ?? ARTICLE_CATEGORIES[0],
    excerpt: article?.excerpt ?? "",
    content: article?.content ?? "",
    tags: article?.tags ?? "",
    seoTitle: article?.seoTitle ?? "",
    seoDescription: article?.seoDescription ?? "",
    attachments: article?.attachments ?? [],
    image: article?.image ?? null,
  }
}

export function ArticleEditor({
  article,
  onCancel,
  onSaved,
}: {
  article: AdminArticle | null
  onCancel: () => void
  onSaved: (article: AdminArticle, created: boolean) => void
}) {
  const [draft, setDraft] = useState<Draft>(() => toDraft(article))
  const [publishNow, setPublishNow] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  function set<K extends keyof Draft>(key: K, value: Draft[K]) {
    setDraft((prev) => ({ ...prev, [key]: value }))
  }

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setError(null)
    startTransition(async () => {
      const payload = { ...draft, image: draft.image ?? "" }
      const res = article
        ? await updateAdminArticle({ id: article.id, ...payload })
        : await createAdminArticle({ ...payload, published: publishNow })
      if (!res.ok) {
        setError(res.error)
        return
      }
      onSaved(res.article as AdminArticle, !article)
    })
  }

  return (
    <div className="mx-auto w-full max-w-4xl">
      <button
        type="button"
        onClick={onCancel}
        className="mb-5 inline-flex items-center gap-1.5 text-sm font-semibold text-muted-2 hover:text-heading"
      >
        <ArrowLeft className="size-4" /> Back
      </button>

      <form onSubmit={onSubmit} className="rounded-2xl border border-line bg-card p-6 lg:p-8">
        <h1 className="text-xl font-bold text-heading">{article ? "Edit article" : "New article"}</h1>
        <p className="mt-1 text-sm text-muted-2">
          {article
            ? "Changes are saved as a new revision. Published articles update on the live site right away."
            : "Write an insight and publish it to the public insights page, or save it as approved to publish later."}
        </p>

        <div className="mt-6 grid gap-5">
          <label className="block">
            <span className="mb-1.5 block text-sm font-semibold text-heading">Title</span>
            <input
              required
              value={draft.title}
              onChange={(e) => set("title", e.target.value)}
              className={inputCls}
              placeholder="A clear, compelling headline"
            />
          </label>

          <div className="grid gap-5 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1.5 block text-sm font-semibold text-heading">Category</span>
              <select value={draft.category} onChange={(e) => set("category", e.target.value)} className={inputCls}>
                {(ARTICLE_CATEGORIES.includes(draft.category)
                  ? ARTICLE_CATEGORIES
                  : [draft.category, ...ARTICLE_CATEGORIES]
                ).map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="mb-1.5 block text-sm font-semibold text-heading">Tags (comma separated)</span>
              <input
                value={draft.tags}
                onChange={(e) => set("tags", e.target.value)}
                className={inputCls}
                placeholder="regulation, defi, pakistan"
              />
            </label>
          </div>

          <div>
            <span className="mb-1.5 block text-sm font-semibold text-heading">Cover image</span>
            <CoverImageField
              value={draft.image}
              onChange={(url) => set("image", url)}
              onUpload={uploadAdminArticleImage}
            />
          </div>

          <label className="block">
            <span className="mb-1.5 block text-sm font-semibold text-heading">Excerpt</span>
            <textarea
              rows={2}
              value={draft.excerpt}
              onChange={(e) => set("excerpt", e.target.value)}
              className={cn(inputCls, "resize-y")}
              placeholder="A one or two sentence summary shown on cards."
            />
          </label>

          <div>
            <span className="mb-1.5 block text-sm font-semibold text-heading">Content</span>
            <RichTextField
              key={article?.id ?? "new"}
              value={draft.content}
              onChange={(html) => set("content", html)}
              onUploadImage={uploadAdminArticleImage}
              placeholder="Write the article here, or paste it from Word or Google Docs."
            />
          </div>

          <div>
            <span className="mb-1.5 block text-sm font-semibold text-heading">Attached documents (optional)</span>
            <ArticleAttachmentsField value={draft.attachments} onChange={(attachments) => set("attachments", attachments)} />
          </div>

          <details className="rounded-lg border border-line bg-muted/40 p-4">
            <summary className="cursor-pointer text-sm font-semibold text-heading">SEO settings (optional)</summary>
            <div className="mt-4 grid gap-4">
              <label className="block">
                <span className="mb-1.5 block text-sm font-semibold text-heading">SEO title</span>
                <input value={draft.seoTitle} onChange={(e) => set("seoTitle", e.target.value)} className={inputCls} />
              </label>
              <label className="block">
                <span className="mb-1.5 block text-sm font-semibold text-heading">SEO description</span>
                <textarea
                  rows={2}
                  value={draft.seoDescription}
                  onChange={(e) => set("seoDescription", e.target.value)}
                  className={cn(inputCls, "resize-y")}
                />
              </label>
            </div>
          </details>

          {!article && (
            <label className="flex items-center gap-2 text-sm text-body">
              <input
                type="checkbox"
                checked={publishNow}
                onChange={(e) => setPublishNow(e.target.checked)}
                className="size-4 accent-[var(--color-green)]"
              />
              Publish now (visible on the public insights page)
            </label>
          )}
        </div>

        {error && (
          <p className="mt-5 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
            {error}
          </p>
        )}

        <div className="mt-7 flex flex-wrap gap-3">
          <button
            type="submit"
            disabled={pending}
            className="inline-flex items-center gap-2 rounded-lg bg-green px-4 py-2.5 text-sm font-semibold text-white hover:bg-green/90 disabled:opacity-50"
          >
            {pending ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
            {pending ? "Saving…" : article ? "Save changes" : "Save article"}
          </button>
          <button
            type="button"
            onClick={onCancel}
            className="inline-flex items-center gap-2 rounded-lg border border-line bg-card px-4 py-2.5 text-sm font-semibold text-heading hover:bg-muted"
          >
            Cancel
          </button>
        </div>
      </form>
    </div>
  )
}
