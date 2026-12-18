import { note } from '@/components/common'

export async function copy(text: string, message = '已复制到剪贴板') {
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    const field = document.createElement('textarea')
    field.value = text
    field.style.cssText = 'position:fixed;opacity:0'
    const parent = document.querySelector('[role=dialog]') || document.body
    parent.append(field)
    field.select()
    let ok = false
    try { ok = document.execCommand('copy') } catch { ok = false }
    field.remove()
    if (!ok) { note('复制失败，请手动复制'); return }
  }
  note(message, 'success')
}
