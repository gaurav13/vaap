"use client"

import { useMemo, useState } from "react"
import { Download, ExternalLink, Lock, Search } from "lucide-react"
import { PUBLICATION_TYPES, type PublicationRow, type PublicationType } from "@/lib/publication-types"

const dateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" })

export function PublicationsTable({ rows }: { rows: PublicationRow[] }) {
  const [query, setQuery] = useState("")
  const [type, setType] = useState<PublicationType | "All">("All")

  const availableTypes = useMemo(
    () => PUBLICATION_TYPES.filter((t) => rows.some((r) => r.type === t)),
    [rows],
  )

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return rows.filter(
      (r) =>
        (type === "All" || r.type === type) &&
        (!q || r.title.toLowerCase().includes(q) || r.description.toLowerCase().includes(q) || r.category.toLowerCase().includes(q)),
    )
  }, [rows, query, type])

  return (
    <div className="overflow-hidden rounded-xl border border-line bg-card">
      <div className="flex flex-col gap-3 border-b border-line p-4 sm:flex-row sm:items-center sm:justify-end">
        <label className="sr-only" htmlFor="publication-type">
          Filter by type
        </label>
        <select
          id="publication-type"
          value={type}
          onChange={(e) => setType(e.target.value as PublicationType | "All")}
          className="h-10 rounded-lg border border-line bg-card px-3 text-sm text-heading focus:border-green focus:outline-none"
        >
          <option value="All">All types</option>
          {availableTypes.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
        <div className="flex h-10 w-full overflow-hidden rounded-lg border border-line focus-within:border-green sm:w-80">
          <label className="sr-only" htmlFor="publication-search">
            Search publications
          </label>
          <input
            id="publication-search"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search"
            className="min-w-0 flex-1 bg-card px-3 text-sm text-heading placeholder:text-muted-2 focus:outline-none"
          />
          <span className="flex w-11 items-center justify-center bg-green text-primary-foreground" aria-hidden="true">
            <Search className="size-4" />
          </span>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-left text-sm">
          <thead className="bg-green text-primary-foreground">
            <tr>
              <th scope="col" className="w-16 px-4 py-3.5 font-bold">
                S.No
              </th>
              <th scope="col" className="px-4 py-3.5 font-bold">
                Publications
              </th>
              <th scope="col" className="w-36 px-4 py-3.5 font-bold">
                Type
              </th>
              <th scope="col" className="w-32 px-4 py-3.5 font-bold">
                Date
              </th>
              <th scope="col" className="w-40 px-4 py-3.5 font-bold">
                Read / Download
              </th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-10 text-center text-muted-2">
                  {rows.length === 0 ? "Publications will appear here once released." : "No publications match your search."}
                </td>
              </tr>
            ) : (
              filtered.map((r, i) => (
                <tr key={r.key} className="border-t border-line even:bg-surface">
                  <td className="px-4 py-3.5 align-top text-body">{i + 1}</td>
                  <td className="px-4 py-3.5 align-top">
                    {r.url ? (
                      <a
                        href={r.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-semibold text-heading text-pretty hover:text-green hover:underline"
                      >
                        {r.title}
                      </a>
                    ) : (
                      <span className="font-semibold text-heading text-pretty">{r.title}</span>
                    )}
                    {r.membersOnly && (
                      <span className="ml-2 inline-flex items-center gap-1 align-middle text-xs text-muted-2">
                        <Lock className="size-3" aria-hidden="true" /> Members
                      </span>
                    )}
                    {r.description && <p className="mt-1 line-clamp-1 text-xs text-muted-2">{r.description}</p>}
                  </td>
                  <td className="px-4 py-3.5 align-top">
                    <span className="inline-flex rounded-full bg-mint px-2.5 py-1 text-xs font-bold text-green">{r.type}</span>
                  </td>
                  <td className="px-4 py-3.5 align-top whitespace-nowrap text-body">
                    {r.date ? dateFormat.format(new Date(r.date)) : "—"}
                  </td>
                  <td className="px-4 py-3.5 align-top">
                    {r.url ? (
                      <div className="flex items-center gap-3">
                        <a
                          href={r.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-semibold text-green hover:text-green-hover"
                        >
                          <ExternalLink className="size-4" aria-hidden="true" /> Open
                        </a>
                        <a
                          href={r.url}
                          download
                          aria-label={`Download ${r.title}`}
                          className="text-heading hover:text-green"
                        >
                          <Download className="size-4" aria-hidden="true" />
                        </a>
                      </div>
                    ) : (
                      <span className="text-xs text-muted-2">Coming soon</span>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <p className="border-t border-line px-4 py-3 text-xs text-muted-2">
        Showing {filtered.length} of {rows.length}
      </p>
    </div>
  )
}
