// Loaded before the page is drawn so the theme does not flicker. A separate file because the CSP forbids inline scripts.
;(() => {
  const KEY = "mailto-theme"
  const COLORS = ["default", "sakura", "spring", "winter", "summer", "fall", "java"]
  const media = matchMedia("(prefers-color-scheme: dark)")
  const root = document.documentElement

  function read() {
    let saved = null
    try {
      saved = JSON.parse(localStorage.getItem(KEY))
    } catch {
      // The setting is damaged or storage is blocked: use the default.
    }
    const mode = ["light", "dark"].includes(saved?.mode) ? saved.mode : "system"
    // Light and dark colours used to be chosen separately; the one of the current mode becomes the colour.
    const color = saved?.color ?? (mode === "dark" ? saved?.dark : saved?.light)
    return { mode, color: COLORS.includes(color) ? color : "default" }
  }

  function apply(theme = read()) {
    const dark = theme.mode === "dark" || (theme.mode === "system" && media.matches)
    root.classList.toggle("dark", dark)
    root.dataset.palette = theme.color
    const color = getComputedStyle(root).getPropertyValue("--sidebar").trim()
    if (color) document.querySelector('meta[name="theme-color"]')?.setAttribute("content", color)
    favicon()
  }

  // Tab icon: the same logo in the colours of the current theme. Until the page is ready, the default icon is used.
  function favicon() {
    const logo = document.getElementById("logo")
    const css = getComputedStyle(root)
    const names = ["--logo-1", "--logo-2", "--logo-3", "--logo-dot"]
    if (!logo || !css.getPropertyValue(names[0])) return
    const vars = names.map((n) => `${n}:${css.getPropertyValue(n)}`).join(";")
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" style="${vars}">${logo.innerHTML}</svg>`
    const link = document.createElement("link")
    link.rel = "icon"
    link.type = "image/svg+xml"
    link.href = "data:image/svg+xml," + encodeURIComponent(svg)
    document.querySelectorAll('link[rel="icon"]').forEach((old) => old.remove())
    document.head.append(link)
  }

  window.mailtoTheme = {
    read,
    save(theme) {
      try {
        localStorage.setItem(KEY, JSON.stringify(theme))
      } catch {
        // Still applied for this session.
      }
      apply(theme)
    },
  }
  media.addEventListener("change", () => apply())
  addEventListener("storage", (e) => e.key === KEY && apply())
  addEventListener("load", () => apply())
  apply()
})()
