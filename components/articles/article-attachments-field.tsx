"use client"

import { useRef, useState } from "react"
import { FileText, Loader2, Paperclip, X } from "lucide-react"
import { uploadLargeFile } from "@/lib/chunked-upload"
import {
  ATTACHMENT_ACCEPT,
  MAX_ARTICLE_ATTACHMENTS,
  attachmentLabel,
  formatFileSize,
  type ArticleAttachment,
} from "@/lib/article-attachments"

export function ArticleAttachmentsField({
  value,
  onChange,
}: {
  value: ArticleAttachment[]
  onChange: (next: ArticleAttachment[]) => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [progress, setProgress] = useState<{ name: string; fraction: number } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const full = value.length >= MAX_ARTICLE_ATTACHMENTS

  async function handleFiles(files: FileList | null) {
    if (!files?.length) return
    setError(null)
    let next = value
    for (const file of Array.from(files)) {
      if (next.length >= MAX_ARTICLE_ATTACHMENTS) {
        setError(`You can attach up to ${MAX_ARTICLE_ATTACHMENTS} documents.`)
        break
      }
      setProgress({ name: file.name, fraction: 0 })
      try {
        const uploaded = await uploadLargeFile(file, "article-attachment", (fraction) =>
          setProgress({ name: file.name, fraction }),
        )
        next = [...next, uploaded]
        onChange(next)
      } catch (err) {
        setError(`${file.name}: ${err instanceof Error ? err.message : "Upload failed."}`)
        break
      }
    }
    setProgress(null)
    if (inputRef.current) inputRef.current.value = ""
  }

  function rename(index: number, name: string) {
    onChange(value.map((item, i) => (i === index ? { ...item, name } : item)))
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={!!progress || full}
          className="inline-flex items-center gap-2 rounded-lg border border-line bg-card px-3 py-2 text-sm font-medium text-heading hover:bg-muted disabled:cursor-not-allowed disabled:opacity-60"
        >
          {progress ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Paperclip className="size-4" aria-hidden />}
          {progress ? "Uploading…" : "Attach document"}
        </button>
        <p className="text-xs text-muted-2">
          PDF, Word, Excel, PowerPoint, CSV, text or image. Max 20MB each, up to {MAX_ARTICLE_ATTACHMENTS} files.
        </p>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept={ATTACHMENT_ACCEPT}
          className="sr-only"
          aria-label="Attach documents"
          onChange={(e) => handleFiles(e.target.files)}
        />
      </div>

      {progress && (
        <div className="flex flex-col gap-1" role="status">
          <p className="truncate text-xs text-muted-2">Uploading {progress.name}</p>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
            <div className="h-full bg-green transition-all" style={{ width: `${Math.round(progress.fraction * 100)}%` }} />
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}

      {value.length > 0 && (
        <ul className="flex flex-col gap-2">
          {value.map((item, index) => (
            <li key={item.url} className="flex items-center gap-3 rounded-lg border border-line bg-muted/40 p-2">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-mint text-green">
                <FileText className="size-4" aria-hidden />
              </span>
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <label className="sr-only" htmlFor={`attachment-${index}`}>
                  Document title
                </label>
                <input
                  id={`attachment-${index}`}
                  value={item.name}
                  onChange={(e) => rename(index, e.target.value)}
                  maxLength={200}
                  className="w-full rounded border border-transparent bg-transparent px-1 text-sm font-medium text-heading focus:border-line focus:bg-card focus:outline-none"
                />
                <span className="px-1 text-xs text-muted-2">
                  {attachmentLabel(item.extension)} · {item.size ? formatFileSize(item.size) : item.extension.toUpperCase()}
                </span>
              </div>
              <a
                href={item.url}
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs font-medium text-green hover:underline"
              >
                Open
              </a>
              <button
                type="button"
                onClick={() => onChange(value.filter((_, i) => i !== index))}
                className="rounded p-1 text-muted-2 hover:bg-muted hover:text-heading"
                aria-label={`Remove ${item.name}`}
              >
                <X className="size-4" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
