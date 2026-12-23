import { SiteHeaderServer } from "@/components/site-header-server"
import { SiteFooter } from "@/components/site-footer"
import { PageHero } from "@/components/page-hero"
import { PublicationsTable } from "@/components/publications/publications-table"
import { getHeaderUser } from "@/lib/header-user"
import { getPublications, getDocuments } from "@/app/actions/cms"
import { publicationTypeFor, type PublicationRow } from "@/lib/publication-types"
import { seoMetadata } from "@/lib/seo"
import { staticSubjectByPath } from "@/lib/seo/subjects"
import { SeoJsonLd } from "@/components/seo/json-ld"

export function generateMetadata() {
  return seoMetadata(staticSubjectByPath("/publications"))
}

function toIso(value: unknown) {
  return value instanceof Date ? value.toISOString() : typeof value === "string" ? value : null
}

export default async function PublicationsPage() {
  const [user, publications, documents] = await Promise.all([getHeaderUser(), getPublications(), getDocuments()])

  const rows: PublicationRow[] = [
    ...publications.map((p) => ({
      key: `p-${p.id}`,
      title: p.title,
      description: p.description ?? "",
      category: p.category ?? "",
      type: publicationTypeFor(p.category),
      date: toIso(p.createdAt),
      url: p.pdfUrl || null,
      membersOnly: Boolean(p.membersOnly),
    })),
    ...documents.map((d) => ({
      key: `d-${d.id}`,
      title: d.title,
      description: d.description ?? "",
      category: d.category ?? "",
      type: publicationTypeFor(d.category),
      date: toIso(d.createdAt),
      url: d.fileUrl || null,
      membersOnly: false,
    })),
  ].sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""))

  return (
    <>
      <SeoJsonLd subject={staticSubjectByPath("/publications")} />
      <SiteHeaderServer active="Publications" user={user} />
      <main>
        <PageHero
          eyebrow="Publications"
          title="Research, policy & guides"
          description="Research papers, white papers, policy positions and practical guides on virtual assets in Pakistan. Open any document to read it or download a copy."
        />
        <section className="mx-auto max-w-7xl px-5 py-12 lg:px-8 lg:py-16">
          <PublicationsTable rows={rows} />
        </section>
      </main>
      <SiteFooter />
    </>
  )
}
