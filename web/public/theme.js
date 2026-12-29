// Dimuat sebelum halaman digambar supaya tema tidak berkedip. File terpisah karena CSP melarang script inline.
;(() => {
  const KEY = "mailto-theme"
  const PALETTES = ["sakura", "spring", "winter", "summer", "fall", "java"]
  const media = matchMedia("(prefers-color-scheme: dark)")
  const root = document.documentElement

  function read() {
    let saved = null
    try {
      saved = JSON.parse(localStorage.getItem(KEY))
    } catch {
      // Pengaturan rusak atau penyimpanan diblokir: pakai bawaan.
    }
    const palette = (value) => (PALETTES.includes(value) ? value : "winter")
    return {
      mode: ["light", "dark"].includes(saved?.mode) ? saved.mode : "system",
      light: palette(saved?.light),
      dark: palette(saved?.dark),
    }
  }

  function apply(theme = read()) {
    const dark = theme.mode === "dark" || (theme.mode === "system" && media.matches)
    root.classList.toggle("dark", dark)
    root.dataset.palette = dark ? theme.dark : theme.light
    const color = getComputedStyle(root).getPropertyValue("--sidebar").trim()
    if (color) document.querySelector('meta[name="theme-color"]')?.setAttribute("content", color)
    favicon()
  }

  // Ikon tab: logo yang sama dengan warna tema saat ini. Sebelum halaman siap, dipakai ikon bawaan.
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
        // Tetap diterapkan untuk sesi ini.
      }
      apply(theme)
    },
  }
  media.addEventListener("change", () => apply())
  addEventListener("storage", (e) => e.key === KEY && apply())
  addEventListener("load", () => apply())
  apply()
})()
