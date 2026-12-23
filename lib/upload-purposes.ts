import { getSession, isStaff } from "@/lib/session"
import { can } from "@/lib/permissions"

export const UPLOAD_PURPOSES = ["publication-pdf", "article-attachment"] as const
export type UploadPurpose = (typeof UPLOAD_PURPOSES)[number]

const UPLOAD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

export function isUploadId(value: unknown): value is string {
  return typeof value === "string" && UPLOAD_ID.test(value)
}

export function isUploadPurpose(value: unknown): value is UploadPurpose {
  return typeof value === "string" && (UPLOAD_PURPOSES as readonly string[]).includes(value)
}

function allowed(role: string, purpose: UploadPurpose) {
  if (purpose === "publication-pdf") return isStaff(role)
  return can(role as Parameters<typeof can>[0], "articles.create")
}

/** Returns the signed-in user allowed to upload for this purpose, or a ready error response. */
export async function authorizeUpload(purpose: UploadPurpose) {
  const session = await getSession()
  if (!session?.user) {
    return { error: Response.json({ error: "Please sign in to upload files." }, { status: 401 }) }
  }
  if (!allowed(session.user.role, purpose)) {
    return { error: Response.json({ error: "You do not have permission to upload this file." }, { status: 403 }) }
  }
  return { user: session.user }
}
