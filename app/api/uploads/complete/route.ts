import { isSameOrigin } from "@/lib/request-origin"
import { takeUploadChunks, uploadArticleAttachment, uploadPageImage, UPLOAD_MAX_CHUNKS } from "@/lib/spaces"
import { authorizeUpload, isUploadId, isUploadPurpose } from "@/lib/upload-purposes"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function POST(request: Request) {
  if (!isSameOrigin(request)) {
    return Response.json({ error: "Cross-origin uploads are rejected." }, { status: 403 })
  }

  const body = (await request.json().catch(() => null)) as {
    purpose?: unknown
    uploadId?: unknown
    total?: unknown
    fileName?: unknown
  } | null
  if (!body || !isUploadPurpose(body.purpose)) {
    return Response.json({ error: "Unknown upload type." }, { status: 400 })
  }
  const auth = await authorizeUpload(body.purpose)
  if (auth.error) return auth.error

  const total = Number(body.total)
  const fileName = typeof body.fileName === "string" ? body.fileName.trim().slice(0, 200) : ""
  if (!isUploadId(body.uploadId) || !Number.isInteger(total) || total < 1 || total > UPLOAD_MAX_CHUNKS || !fileName) {
    return Response.json({ error: "Invalid upload." }, { status: 400 })
  }

  try {
    const bytes = await takeUploadChunks({ ownerId: auth.user.id, uploadId: body.uploadId, total })
    if (body.purpose === "publication-pdf") {
      const url = await uploadPageImage({ bytes, contentType: "application/pdf", folder: "publications", fileName })
      return Response.json({ url, name: fileName, size: bytes.byteLength, extension: "pdf" })
    }
    const stored = await uploadArticleAttachment({ bytes, fileName })
    return Response.json({ ...stored, name: fileName })
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Upload failed." }, { status: 400 })
  }
}
