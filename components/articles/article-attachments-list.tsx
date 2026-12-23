import { Download, FileText } from "lucide-react"
import { attachmentLabel, formatFileSize, type ArticleAttachment } from "@/lib/article-attachments"

export function ArticleAttachmentsList({ attachments }: { attachments: ArticleAttachment[] }) {
  if (!attachments.length) return null
  return (
    <section aria-labelledby="article-documents" className="flex flex-col gap-3 rounded-xl border border-line bg-card p-5">
      <h2 id="article-documents" className="text-base font-semibold text-heading">
        Attached documents
      </h2>
      <ul className="flex flex-col gap-2">
        {attachments.map((item) => (
          <li key={item.url}>
            <a
              href={item.url}
              target="_blank"
              rel="noopener noreferrer"
              className="group flex items-center gap-3 rounded-lg border border-line bg-card p-3 transition-colors hover:border-green/40 hover:bg-mint/60"
            >
              <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-mint text-green">
                <FileText className="size-5" aria-hidden />
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-sm font-medium text-heading">{item.name}</span>
                <span className="text-xs text-muted-2">
                  {attachmentLabel(item.extension)}
                  {item.size ? ` · ${formatFileSize(item.size)}` : ""}
                </span>
              </span>
              <Download className="size-4 text-muted-2 group-hover:text-green" aria-hidden />
              <span className="sr-only">(opens in a new tab)</span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  )
}
