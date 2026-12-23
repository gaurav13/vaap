export const PUBLICATION_TYPES = ["Research", "White Paper", "Policy", "Guide", "Report", "Other"] as const
export type PublicationType = (typeof PUBLICATION_TYPES)[number]

const RULES: [RegExp, PublicationType][] = [
  [/white\s*paper/i, "White Paper"],
  [/polic|position|governance|regulat|framework|brief/i, "Policy"],
  [/guide|handbook|manual|toolkit|education/i, "Guide"],
  [/research|study|insight|analysis/i, "Research"],
  [/report|annual|survey/i, "Report"],
]

/** Maps a free-text CMS category onto one of the fixed publication types shown in the table. */
export function publicationTypeFor(category: string | null | undefined): PublicationType {
  const value = category ?? ""
  for (const [pattern, type] of RULES) if (pattern.test(value)) return type
  return "Other"
}

export type PublicationRow = {
  key: string
  title: string
  description: string
  category: string
  type: PublicationType
  date: string | null
  url: string | null
  membersOnly: boolean
}
