import { csv } from '../shared/catalog.ts'
import type { RankedPatent } from '../shared/model.ts'

export function download(rows: RankedPatent[], view: string) {
  const blob = new Blob([csv(rows)], { type: 'text/csv;charset=utf-8' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `invitris-${view}-${new Date().toISOString().slice(0,10)}.csv`
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 30000)
}

export async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const field = document.createElement('textarea')
    field.value = text
    field.className = 'clipboard'
    field.readOnly = true
    const focused = document.activeElement
    document.body.append(field)
    field.select()
    field.setSelectionRange(0, text.length)
    try { return document.execCommand('copy') }
    catch { return false }
    finally {
      field.remove()
      if (focused instanceof HTMLElement) focused.focus({ preventScroll: true })
    }
  }
}
