import { useCallback, useEffect, useState } from "react"

/** Data that reloads every 30 seconds while its page is visible. `load` must be stable (useCallback). */
export function useLive<T>(load: () => Promise<T>) {
  const [state, setState] = useState<{ from: () => Promise<T>; value: T } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const reload = useCallback(
    () =>
      load().then(
        (value) => {
          setState({ from: load, value })
          setError(null)
        },
        (e: Error) => setError(e.message)
      ),
    [load]
  )
  useEffect(() => {
    void reload()
    const timer = setInterval(() => !document.hidden && void reload(), 30_000)
    return () => clearInterval(timer)
  }, [reload])
  // The old figures stay visible (dimmed) while the new ones load, so the page does not flicker.
  return { value: state?.value ?? null, fresh: state?.from === load, error, reload }
}
