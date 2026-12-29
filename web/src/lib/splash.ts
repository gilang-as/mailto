const MIN_VISIBLE_MS = 700

/** Splash ada di index.html supaya tampil sebelum JavaScript aplikasi selesai dimuat. */
export function hideSplash() {
  const splash = document.getElementById("splash")
  if (!splash || splash.dataset.done) return
  splash.dataset.done = "true"
  setTimeout(
    () => {
      splash.classList.add("splash-out")
      setTimeout(() => splash.remove(), 300)
    },
    Math.max(0, MIN_VISIBLE_MS - performance.now())
  )
}
