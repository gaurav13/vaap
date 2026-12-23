"use client"

import { useRef, useState } from "react"
import { BetweenHorizontalEnd, BetweenVerticalEnd, Columns3, FileUp, Loader2, Rows3, Table2, Trash2 } from "lucide-react"
import { cleanPastedHtml } from "@/lib/paste-clean"

export const TABLE_EDITOR_STYLES =
  "[&_table]:my-4 [&_table]:w-full [&_table]:border-collapse [&_table]:text-sm " +
  "[&_th]:border [&_th]:border-line [&_th]:bg-muted [&_th]:px-3 [&_th]:py-2 [&_th]:text-left [&_th]:align-top [&_th]:font-semibold " +
  "[&_td]:border [&_td]:border-line [&_td]:px-3 [&_td]:py-2 [&_td]:align-top [&_td_p]:mb-1 [&_th_p]:mb-1"

const MAX_DOCX_BYTES = 20 * 1024 * 1024

export function isSelectionInTable(editor: HTMLElement | null, range: Range | null) {
  return Boolean(editor && range && currentCell(editor, range))
}

function currentCell(editor: HTMLElement, range: Range | null) {
  let node: Node | null = range?.startContainer ?? null
  while (node && node.nodeType !== Node.ELEMENT_NODE) node = node.parentNode
  const cell = (node as Element | null)?.closest("td, th")
  return cell && editor.contains(cell) ? (cell as HTMLTableCellElement) : null
}

function emptyCell(tag: "td" | "th") {
  const cell = document.createElement(tag)
  cell.appendChild(document.createElement("br"))
  return cell
}

function newTableHtml(rows: number, cols: number) {
  const head = `<tr>${Array.from({ length: cols }, (_, i) => `<th>Column ${i + 1}</th>`).join("")}</tr>`
  const body = Array.from({ length: rows }, () => `<tr>${"<td><br></td>".repeat(cols)}</tr>`).join("")
  return `<table><thead>${head}</thead><tbody>${body}</tbody></table><p><br></p>`
}

function base64ToBytes(base64: string) {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

/** Converts a Word file into the editor's clean HTML, uploading its pictures when possible. */
async function docxToHtml(file: File, uploadImage?: (file: File) => Promise<string>) {
  const mod = await import("mammoth/mammoth.browser")
  const mammoth = (mod as unknown as { default?: typeof mod }).default ?? mod
  let skippedImages = 0
  const result = await mammoth.convertToHtml(
    { arrayBuffer: await file.arrayBuffer() },
    {
      styleMap: ["p[style-name='Title'] => h2:fresh", "p[style-name='Subtitle'] => h3:fresh"],
      convertImage: mammoth.images.imgElement(async (image) => {
        if (!uploadImage) {
          skippedImages++
          return { src: "" }
        }
        try {
          const type = image.contentType || "image/png"
          const ext = type.split("/")[1]?.replace("jpeg", "jpg") ?? "png"
          const bytes = base64ToBytes(await image.read("base64"))
          const url = await uploadImage(new File([bytes], `word-image.${ext}`, { type }))
          const alt = (image as { altText?: string }).altText
          return alt ? { src: url, alt } : { src: url }
        } catch {
          skippedImages++
          return { src: "" }
        }
      }),
    },
  )
  return { html: cleanPastedHtml(result.value), skippedImages }
}

type Props = {
  editorRef: React.RefObject<HTMLDivElement | null>
  getRange: () => Range | null
  restoreSelection: () => void
  onChange: () => void
  inTable: boolean
  uploadImage?: (file: File) => Promise<string>
  onBusyChange?: (busy: boolean) => void
  onError: (message: string | null) => void
  renderButton: (props: { label: string; onClick: () => void; disabled?: boolean; children: React.ReactNode }) => React.ReactNode
}

/** Table and Word-import buttons shared by both rich-text editors. */
export function EditorTableAndImportTools({
  editorRef,
  getRange,
  restoreSelection,
  onChange,
  inTable,
  uploadImage,
  onBusyChange,
  onError,
  renderButton: Button,
}: Props) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [importing, setImporting] = useState(false)

  function insertHtml(html: string) {
    restoreSelection()
    document.execCommand("insertHTML", false, html)
    onChange()
  }

  function withCell(action: (cell: HTMLTableCellElement, table: HTMLTableElement) => void) {
    const editor = editorRef.current
    if (!editor) return
    const cell = currentCell(editor, getRange())
    const table = cell?.closest("table")
    if (!cell || !table) return
    action(cell, table)
    if (!table.querySelector("td, th")) table.remove()
    onChange()
  }

  const addRow = () =>
    withCell((cell, table) => {
      const row = cell.parentElement as HTMLTableRowElement
      const cols = Math.max(...Array.from(table.rows).map((r) => r.cells.length))
      const next = document.createElement("tr")
      for (let i = 0; i < cols; i++) next.appendChild(emptyCell("td"))
      if (row.parentElement?.tagName === "THEAD") {
        const body = table.tBodies[0] ?? table.appendChild(document.createElement("tbody"))
        body.insertBefore(next, body.firstChild)
      } else {
        row.after(next)
      }
    })

  const addColumn = () =>
    withCell((cell, table) => {
      const index = cell.cellIndex
      for (const row of Array.from(table.rows)) {
        const tag = row.parentElement?.tagName === "THEAD" ? "th" : "td"
        const ref = row.cells[index]
        const added = emptyCell(tag)
        if (ref) ref.after(added)
        else row.appendChild(added)
      }
    })

  const deleteRow = () =>
    withCell((cell) => {
      const row = cell.parentElement as HTMLTableRowElement
      const section = row.parentElement
      row.remove()
      if (section && !section.querySelector("tr")) section.remove()
    })

  const deleteColumn = () =>
    withCell((cell, table) => {
      const index = cell.cellIndex
      for (const row of Array.from(table.rows)) {
        row.cells[index]?.remove()
        if (!row.cells.length) row.remove()
      }
    })

  const deleteTable = () => withCell((_, table) => table.remove())

  async function onImport(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ""
    if (!file) return
    onError(null)
    if (!/\.docx$/i.test(file.name)) {
      onError("Please choose a Word file saved as .docx. In Word use File > Save As > Word Document (.docx).")
      return
    }
    if (file.size > MAX_DOCX_BYTES) {
      onError("This Word file is larger than 20 MB. Please reduce picture sizes and try again.")
      return
    }
    setImporting(true)
    onBusyChange?.(true)
    try {
      const { html, skippedImages } = await docxToHtml(file, uploadImage)
      if (!html.trim()) {
        onError("No text was found in this Word file.")
        return
      }
      insertHtml(html)
      if (skippedImages) {
        onError(
          `${skippedImages} picture${skippedImages === 1 ? "" : "s"} from the Word file could not be added. Use the image button to add ${skippedImages === 1 ? "it" : "them"}.`,
        )
      }
    } catch {
      onError("This Word file could not be read. Make sure it is a .docx file and not password protected.")
    } finally {
      setImporting(false)
      onBusyChange?.(false)
    }
  }

  return (
    <>
      <span className="mx-1 h-5 w-px bg-line" />
      <Button label="Insert table" onClick={() => insertHtml(newTableHtml(2, 3))}>
        <Table2 className="size-4" />
      </Button>
      {inTable && (
        <>
          <Button label="Add row below" onClick={addRow}>
            <BetweenHorizontalEnd className="size-4" />
          </Button>
          <Button label="Add column to the right" onClick={addColumn}>
            <BetweenVerticalEnd className="size-4" />
          </Button>
          <Button label="Delete this row" onClick={deleteRow}>
            <Rows3 className="size-4" />
          </Button>
          <Button label="Delete this column" onClick={deleteColumn}>
            <Columns3 className="size-4" />
          </Button>
          <Button label="Delete table" onClick={deleteTable}>
            <Trash2 className="size-4" />
          </Button>
        </>
      )}
      <Button label="Import Word document (.docx)" disabled={importing} onClick={() => fileRef.current?.click()}>
        {importing ? <Loader2 className="size-4 animate-spin" /> : <FileUp className="size-4" />}
      </Button>
      <input
        ref={fileRef}
        type="file"
        accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        onChange={onImport}
        className="hidden"
        aria-hidden="true"
        tabIndex={-1}
      />
    </>
  )
}
