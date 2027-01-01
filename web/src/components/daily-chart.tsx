import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import type { Summary } from "@/lib/api"
import { LOCALE, tr } from "@/lib/i18n"

const DAYS = 14
const label = new Intl.DateTimeFormat(LOCALE, { weekday: "long", day: "numeric", month: "short" })
const short = new Intl.DateTimeFormat(LOCALE, { day: "numeric", month: "short" })

/** Email masuk per hari, 14 hari terakhir. */
export function DailyChart({ days }: { days: Summary["days"] }) {
  const today = new Date()
  const data = Array.from({ length: DAYS }, (_, i) => {
    const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (DAYS - 1 - i))
    const key = [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-")
    const found = days.find((d) => d.day === key)
    return { date, mails: found?.mails ?? 0, spam: found?.spam ?? 0 }
  })
  const max = Math.max(...data.map((d) => d.mails))
  const text = (d: (typeof data)[number]) => tr("{0} email{1}", d.mails, d.spam > 0 ? tr(", {0} di antaranya spam", d.spam) : "")
  return (
    <figure className="flex flex-col gap-2">
      <figcaption className="flex items-baseline justify-between gap-3 text-sm font-medium">
        {tr("Email masuk, 14 hari terakhir")}
        {max > 0 && <span className="text-xs font-normal text-muted-foreground tabular-nums">{tr("paling banyak ")}{max}</span>}
      </figcaption>
      <div className="relative pt-2">
        {max === 0 && (
          <p className="pointer-events-none absolute inset-x-0 top-14 text-center text-sm text-muted-foreground">{tr("Belum ada email dalam 14 hari ini.")}</p>
        )}
        <div className="flex h-32 items-stretch border-b">
          {data.map((d) => (
            <Tooltip key={d.date.getTime()}>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label={`${label.format(d.date)}: ${text(d)}`}
                  className="group flex min-w-0 flex-1 items-end justify-center rounded-t outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  {d.mails > 0 && (
                    <span
                      className="w-3/5 max-w-6 rounded-t bg-primary transition-opacity group-hover:opacity-75"
                      style={{ height: `max(3px, ${(d.mails / max) * 100}%)` }}
                    />
                  )}
                </button>
              </TooltipTrigger>
              <TooltipContent>
                <strong className="font-semibold">{text(d)}</strong> · {label.format(d.date)}
              </TooltipContent>
            </Tooltip>
          ))}
        </div>
        <div className="mt-1 flex justify-between text-xs text-muted-foreground">
          <span>{short.format(data[0].date)}</span>
          <span>{tr("Hari ini")}</span>
        </div>
      </div>
      <details className="text-sm">
        <summary className="w-fit cursor-pointer text-xs text-muted-foreground hover:text-foreground">{tr("Lihat angkanya")}</summary>
        <table className="mt-2 w-full max-w-sm text-left text-xs tabular-nums">
          <thead>
            <tr className="border-b">
              <th className="py-1 font-medium">{tr("Hari")}</th>
              <th className="py-1 text-right font-medium">Email</th>
              <th className="py-1 text-right font-medium">Spam</th>
            </tr>
          </thead>
          <tbody>
            {data.toReversed().map((d) => (
              <tr key={d.date.getTime()} className="border-b last:border-0">
                <td className="py-1">{label.format(d.date)}</td>
                <td className="py-1 text-right">{d.mails}</td>
                <td className="py-1 text-right">{d.spam}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  )
}
