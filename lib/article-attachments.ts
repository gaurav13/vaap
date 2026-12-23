export type ArticleAttachment = { url: string; name: string; size: number; extension: string }

export const MAX_ARTICLE_ATTACHMENTS = 10

export const ATTACHMENT_ACCEPT =
  ".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.csv,.txt,.jpg,.jpeg,.png"

export function formatFileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function attachmentLabel(extension: string) {
  const ext = extension.toLowerCase()
  if (ext === "pdf") return "PDF"
  if (ext === "doc" || ext === "docx") return "Word"
  if (ext === "xls" || ext === "xlsx" || ext === "csv") return "Spreadsheet"
  if (ext === "ppt" || ext === "pptx") return "Slides"
  if (ext === "jpg" || ext === "jpeg" || ext === "png") return "Image"
  return ext.toUpperCase()
}

/** Normalizes stored or submitted attachments, keeping only files hosted in `allowedPrefix`. */
export function sanitizeAttachments(value: unknown, allowedPrefix: string): ArticleAttachment[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const out: ArticleAttachment[] = []
  for (const item of value) {
    if (!item || typeof item !== "object") continue
    const { url, name, size, extension } = item as Record<string, unknown>
    if (typeof url !== "string" || !url.startsWith(allowedPrefix) || seen.has(url)) continue
    if (!/^[a-z0-9]{2,5}$/.test(String(extension))) continue
    seen.add(url)
    out.push({
      url,
      name: (typeof name === "string" && name.trim() ? name.trim() : "Document").slice(0, 200),
      size: typeof size === "number" && Number.isFinite(size) && size > 0 ? Math.round(size) : 0,
      extension: String(extension),
    })
    if (out.length >= MAX_ARTICLE_ATTACHMENTS) break
  }
  return out
}
