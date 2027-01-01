import { CheckIcon, CopyIcon } from "lucide-react"
import { useState } from "react"

import { Button } from "@/components/ui/button"

export function CopyButton({ text, label = "Salin" }: { text: string; label?: string }) {
  const [copied, setCopied] = useState<string | null>(null)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(text)
    } catch {
      // Tanpa HTTPS browser menolak; teksnya tetap bisa disalin manual.
    }
  }
  const done = copied === text
  return (
    <Button type="button" className="shrink-0" onClick={() => void copy()}>
      {done ? <CheckIcon /> : <CopyIcon />}
      {done ? "Tersalin" : label}
    </Button>
  )
}
