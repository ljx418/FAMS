import type { ReactNode } from 'react'

type CompactStatusTickerProps = {
  tone?: 'success' | 'info' | 'warning' | 'error'
  label: ReactNode
  details?: Array<ReactNode | null | false>
}

const toneClass = {
  success: 'border-emerald-200 bg-emerald-50 text-emerald-950',
  info: 'border-sky-200 bg-sky-50 text-sky-950',
  warning: 'border-amber-200 bg-amber-50 text-amber-950',
  error: 'border-red-200 bg-red-50 text-red-950',
}

export default function CompactStatusTicker({ tone = 'info', label, details = [] }: CompactStatusTickerProps) {
  return (
    <div className={`flex h-9 min-w-0 items-center overflow-x-auto whitespace-nowrap rounded-md border px-3 text-sm ${toneClass[tone]}`} role="status" data-testid="compact-status-ticker">
      <strong className="shrink-0 font-semibold">{label}</strong>
      {details.filter(Boolean).map((detail, index) => (
        <span key={index} className="ml-3 shrink-0 border-l border-current/20 pl-3 text-current/80">{detail}</span>
      ))}
    </div>
  )
}
