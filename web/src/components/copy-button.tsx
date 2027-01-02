import { CheckIcon, CopyIcon } from "lucide-react"
import { useState } from "react"

import { Button } from "@/components/ui/button"
import { copyText } from "@/lib/clipboard"
import { tr } from "@/lib/i18n"

export function CopyButton({ text, label = tr("Copy") }: { text: string; label?: string }) {
  const [copied, setCopied] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const copy = async (button: Element) => {
    const ok = await copyText(text, button)
    setFailed(!ok)
    if (ok) setCopied(text)
  }
  const done = copied === text
  return (
    <Button type="button" className="shrink-0" onClick={(e) => void copy(e.currentTarget)}>
      {done && !failed ? <CheckIcon /> : <CopyIcon />}
      {failed ? tr("Could not copy") : done ? tr("Copied") : label}
    </Button>
  )
}
