import { isSameOrigin } from "@/lib/request-origin"
import { getSession } from "@/lib/session"
import { putUploadChunk, UPLOAD_CHUNK_MAX_BYTES, UPLOAD_MAX_CHUNKS } from "@/lib/spaces"
import { authorizeUpload, isUploadId, isUploadPurpose } from "@/lib/upload-purposes"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function POST(request: Request) {
  if (!isSameOrigin(request)) {
    return Response.json({ error: "Cross-origin uploads are rejected." }, { status: 403 })
  }
  if (!(await getSession())?.user) {
    return Response.json({ error: "Unauthorized" }, { status: 401 })
  }

  let form: FormData
  try {
    form = await request.formData()
  } catch {
    return Response.json({ error: "Upload could not be read." }, { status: 400 })
  }

  const purpose = form.get("purpose")
  if (!isUploadPurpose(purpose)) return Response.json({ error: "Unknown upload type." }, { status: 400 })
  const auth = await authorizeUpload(purpose)
  if (auth.error) return auth.error

  const uploadId = form.get("uploadId")
  const index = Number(form.get("index"))
  const chunk = form.get("chunk")
  if (!isUploadId(uploadId) || !Number.isInteger(index) || index < 0 || index >= UPLOAD_MAX_CHUNKS) {
    return Response.json({ error: "Invalid upload part." }, { status: 400 })
  }
  if (!(chunk instanceof File) || chunk.size === 0 || chunk.size > UPLOAD_CHUNK_MAX_BYTES) {
    return Response.json({ error: "Invalid upload part." }, { status: 400 })
  }

  try {
    await putUploadChunk({
      ownerId: auth.user.id,
      uploadId,
      index,
      bytes: new Uint8Array(await chunk.arrayBuffer()),
    })
    return Response.json({ ok: true })
  } catch {
    return Response.json({ error: "Could not store part of the file. Please try again." }, { status: 502 })
  }
}
