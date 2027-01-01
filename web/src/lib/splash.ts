const MIN_VISIBLE_MS = 700

/** The splash is in index.html so it shows before the app's JavaScript has loaded. */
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
