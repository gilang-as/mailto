import { useId, type ComponentProps, type ReactNode } from "react"

import { Input } from "@/components/ui/input"

export function Field({ label, hint, ...props }: { label: string; hint?: ReactNode } & ComponentProps<typeof Input>) {
  const id = useId()
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <Input id={id} aria-describedby={hint ? `${id}-hint` : undefined} {...props} />
      {hint && (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  )
}

export function FormError({ children }: { children: string | null }) {
  return (
    children && (
      <p role="alert" className="text-sm text-destructive">
        {children}
      </p>
    )
  )
}

export const PASSWORD = { type: "password", minLength: 10, maxLength: 256, required: true } as const
