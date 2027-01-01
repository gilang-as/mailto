import { CheckIcon, CopyIcon } from "lucide-react"
import { useState } from "react"

import { Button } from "@/components/ui/button"
import { tr } from "@/lib/i18n"

export function CopyButton({ text, label = tr("Copy") }: { text: string; label?: string }) {
  const [copied, setCopied] = useState<string | null>(null)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(text)
    } catch {
      // Without HTTPS the browser refuses; the text can still be copied by hand.
    }
  }
  const done = copied === text
  return (
    <Button type="button" className="shrink-0" onClick={() => void copy()}>
      {done ? <CheckIcon /> : <CopyIcon />}
      {done ? tr("Copied") : label}
    </Button>
  )
}
