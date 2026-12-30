import { useId, type ReactNode } from 'react';

/** Label tied to its control, at a readable size. */
export function LabeledField({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="block text-sm font-medium">{label}</span>
      {children}
      {hint && <span className="block text-[13px] text-muted-foreground">{hint}</span>}
    </label>
  );
}

export function RangeField(props: { label: string; value: number; onChange: (v: number) => void; text: string; step?: number }) {
  const id = useId();
  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <label htmlFor={id} className="font-medium">{props.label}</label>
        <span className="text-right text-[13px] text-muted-foreground">{props.text}</span>
      </div>
      <input id={id} type="range" min={0} max={100} step={props.step ?? 5} value={props.value} aria-valuetext={props.text}
        onChange={(e) => props.onChange(Number(e.target.value))} className="h-6 w-full accent-primary" />
    </div>
  );
}
