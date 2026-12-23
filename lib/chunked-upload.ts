import type { UploadPurpose } from "@/lib/upload-purposes"

// Each request stays under the production proxy's 1MB body limit.
const CHUNK_BYTES = 768 * 1024
export const MAX_LARGE_UPLOAD_BYTES = 20 * 1024 * 1024

export type UploadedFile = { url: string; name: string; size: number; extension: string }

async function readError(response: Response, fallback: string) {
  const payload = (await response.json().catch(() => null)) as { error?: string } | null
  return payload?.error || fallback
}

/** Uploads a file of up to 20MB in parts and returns the stored public file. */
export async function uploadLargeFile(
  file: File,
  purpose: UploadPurpose,
  onProgress?: (fraction: number) => void,
): Promise<UploadedFile> {
  if (file.size === 0) throw new Error("That file is empty.")
  if (file.size > MAX_LARGE_UPLOAD_BYTES) throw new Error("File is too large (max 20MB).")

  const uploadId = crypto.randomUUID()
  const total = Math.ceil(file.size / CHUNK_BYTES)
  for (let index = 0; index < total; index++) {
    const body = new FormData()
    body.set("purpose", purpose)
    body.set("uploadId", uploadId)
    body.set("index", String(index))
    body.set("chunk", file.slice(index * CHUNK_BYTES, (index + 1) * CHUNK_BYTES), "part")
    const response = await fetch("/api/uploads/chunk", { method: "POST", body })
    if (!response.ok) throw new Error(await readError(response, `Upload failed (error ${response.status}).`))
    onProgress?.((index + 1) / (total + 1))
  }

  const response = await fetch("/api/uploads/complete", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ purpose, uploadId, total, fileName: file.name }),
  })
  const payload = (await response.json().catch(() => null)) as (UploadedFile & { error?: string }) | null
  if (!response.ok || !payload?.url) {
    throw new Error(payload?.error || `Upload failed (error ${response.status}).`)
  }
  onProgress?.(1)
  return payload
}
