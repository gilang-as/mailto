import { useCallback, useEffect, useState } from "react"

/** Data yang dimuat ulang tiap 30 detik selama halamannya terlihat. `load` harus stabil (useCallback). */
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
  // Angka lama tetap tampil (redup) selagi yang baru dimuat, supaya halamannya tidak berkedip.
  return { value: state?.value ?? null, fresh: state?.from === load, error, reload }
}
