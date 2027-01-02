/**
 * Copies text, also where the browser has no clipboard API: pages opened over plain http, such as http://192.168.1.10:8788.
 * `near` is the element that was clicked. The helper field goes next to it, because an open dialog takes focus back from anything outside.
 */
export async function copyText(text: string, near?: Element | null): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const field = document.createElement("textarea")
    field.value = text
    field.readOnly = true
    field.setAttribute("aria-hidden", "true")
    field.style.cssText = "position:fixed;top:0;left:0;opacity:0;pointer-events:none"
    const focused = document.activeElement
    ;(near?.closest("[role=dialog]") ?? document.body).append(field)
    field.select()
    try {
      return document.execCommand("copy")
    } catch {
      return false
    } finally {
      field.remove()
      if (focused instanceof HTMLElement) focused.focus({ preventScroll: true })
    }
  }
}
