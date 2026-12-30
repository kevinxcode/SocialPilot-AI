import * as React from 'react';
import { AlertCircle, CheckCircle2, Loader2, X } from 'lucide-react';
import { tr } from '@/i18n';
import { cn } from '@/lib/utils';

/* Small shadcn-style component set: buttons, fields, cards, dialogs, tabs, tables, toasts and page states. */

type Variant = 'default' | 'outline' | 'ghost' | 'destructive' | 'secondary';
type Size = 'default' | 'sm' | 'icon';
export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
}
const variants: Record<Variant, string> = {
  default: 'bg-primary text-primary-foreground hover:bg-primary/90',
  outline: 'border border-input/60 bg-card hover:bg-muted',
  ghost: 'hover:bg-muted',
  destructive: 'bg-destructive text-destructive-foreground hover:bg-destructive/90',
  secondary: 'bg-muted hover:bg-muted/70',
};
// Taller on phones, where they are pressed with a thumb.
const sizes: Record<Size, string> = {
  default: 'min-h-9 px-4 py-1.5 max-md:min-h-11',
  sm: 'min-h-8 px-3 py-1 text-xs max-md:min-h-10',
  icon: 'h-9 w-9 shrink-0 max-md:h-11 max-md:w-11',
};

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = 'default', size = 'default', type = 'button', ...props }, ref) => (
    <button
      ref={ref}
      type={type}
      className={cn(
        'inline-flex items-center justify-center gap-2 rounded-md text-sm font-medium transition-colors disabled:pointer-events-none disabled:opacity-50 [&_svg]:shrink-0',
        variants[variant],
        sizes[size],
        className,
      )}
      {...props}
    />
  ),
);
Button.displayName = 'Button';

export function Card({ className, ...p }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('min-w-0 rounded-lg border border-border bg-card p-4 shadow-sm', className)} {...p} />;
}
export function CardTitle({ className, ...p }: React.HTMLAttributes<HTMLHeadingElement>) {
  return <h3 className={cn('mb-2 text-base font-semibold', className)} {...p} />;
}

const field =
  'w-full min-w-0 rounded-md border border-input bg-card px-3 py-2 text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary disabled:cursor-not-allowed disabled:opacity-60 aria-[invalid=true]:border-destructive';
export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className, ...p }, ref) => <input ref={ref} className={cn(field, 'h-9 max-md:h-11', className)} {...p} />,
);
Input.displayName = 'Input';
export const Textarea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(
  ({ className, ...p }, ref) => <textarea ref={ref} className={cn(field, 'min-h-[80px]', className)} {...p} />,
);
Textarea.displayName = 'Textarea';
export const Select = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(
  ({ className, ...p }, ref) => <select ref={ref} className={cn(field, 'h-9 py-1 max-md:h-11', className)} {...p} />,
);
Select.displayName = 'Select';
export function Label({ className, ...p }: React.LabelHTMLAttributes<HTMLLabelElement>) {
  return <label className={cn('mb-1.5 block text-xs font-medium text-muted-foreground', className)} {...p} />;
}

export interface NumberInputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type' | 'min' | 'max'> {
  value: number;
  /** called on blur or Enter, only with a valid and changed number */
  onCommit: (value: number) => void;
  min?: number;
  max?: number;
  integer?: boolean;
}
/** Number field that can be empty or half-typed while editing: it saves on blur or Enter and explains a wrong value. */
export function NumberInput({ value, onCommit, min, max, integer = true, onBlur, onKeyDown, ...p }: NumberInputProps) {
  const [draft, setDraft] = React.useState<string>();
  const [error, setError] = React.useState<string>();
  const errorId = React.useId();
  const commit = () => {
    if (draft === undefined) return;
    const n = Number(draft.replace(',', '.'));
    if (!draft.trim() || !Number.isFinite(n) || (integer && !Number.isInteger(n)) || (min != null && n < min) || (max != null && n > max)) {
      const kind = integer ? tr('bilangan bulat', 'a whole number') : tr('angka', 'a number');
      const range = min != null && max != null ? ` ${min}–${max}` : min != null ? ` ≥ ${min}` : max != null ? ` ≤ ${max}` : '';
      return setError(`${tr('Masukkan', 'Enter')} ${kind}${range}`);
    }
    setError(undefined);
    setDraft(undefined);
    if (n !== value) onCommit(n);
  };
  return (
    <>
      <Input
        {...p}
        type="number"
        inputMode={integer ? 'numeric' : 'decimal'}
        min={min}
        max={max}
        value={draft ?? value}
        aria-invalid={error ? true : p['aria-invalid']}
        aria-describedby={[p['aria-describedby'], error && errorId].filter(Boolean).join(' ') || undefined}
        onChange={(e) => {
          setDraft(e.target.value);
          setError(undefined);
        }}
        onBlur={(e) => {
          commit();
          onBlur?.(e);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
          onKeyDown?.(e);
        }}
      />
      {error && (
        <span id={errorId} role="alert" className="mt-1 block text-xs text-destructive">
          {error}
        </span>
      )}
    </>
  );
}

/** Text field that saves on blur or Enter instead of on every key (settings are stored asynchronously). */
export function DraftInput({ value, onCommit, onBlur, onKeyDown, ...p }: Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & { value: string; onCommit: (v: string) => void }) {
  const [draft, setDraft] = React.useState<string>();
  const commit = () => {
    if (draft === undefined) return;
    if (draft.trim() !== value) onCommit(draft.trim());
    setDraft(undefined);
  };
  return (
    <Input
      {...p}
      value={draft ?? value}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={(e) => {
        commit();
        onBlur?.(e);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
        onKeyDown?.(e);
      }}
    />
  );
}

const CONTROLS: unknown[] = [Input, Textarea, Select, NumberInput, DraftInput, 'input', 'select', 'textarea'];
/** Label + control + hint/error. A single control is connected to its label and messages automatically. */
export function Field({ label, hint, error, className, children }: { label: string; hint?: React.ReactNode; error?: string; className?: string; children: React.ReactNode }) {
  const auto = React.useId();
  let id: string | undefined;
  let control = children;
  if (React.isValidElement<Record<string, unknown>>(children) && CONTROLS.includes(children.type)) {
    id = (children.props.id as string | undefined) ?? auto;
    const described = [children.props['aria-describedby'], hint && `${auto}-hint`, error && `${auto}-error`].filter(Boolean).join(' ');
    control = React.cloneElement(children, {
      id,
      ...(described ? { 'aria-describedby': described } : {}),
      ...(error ? { 'aria-invalid': true } : {}),
    });
  }
  return (
    <div className={cn('min-w-0', className)}>
      <Label htmlFor={id}>{label}</Label>
      {control}
      {hint && (
        <p id={`${auto}-hint`} className="mt-1 text-xs text-muted-foreground">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${auto}-error`} role="alert" className="mt-1 text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

export function Switch(props: { checked: boolean; onChange: (v: boolean) => void; label?: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={props.checked}
      aria-label={props.label}
      disabled={props.disabled}
      onClick={() => props.onChange(!props.checked)}
      className={cn(
        // the ::before area makes the small switch easy to press
        "relative inline-flex h-5 w-9 shrink-0 rounded-full transition-colors before:absolute before:-inset-2.5 before:content-[''] disabled:opacity-50",
        props.checked ? 'bg-primary' : 'bg-input',
      )}
    >
      <span className={cn('absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all', props.checked ? 'left-[18px]' : 'left-0.5')} />
    </button>
  );
}

export type Tone = 'default' | 'success' | 'warning' | 'danger' | 'info';
const tones: Record<Tone, string> = {
  default: 'bg-muted text-foreground',
  success: 'bg-success/10 text-success',
  warning: 'bg-warning/10 text-warning',
  danger: 'bg-destructive/10 text-destructive',
  info: 'bg-info/10 text-info',
};
export function Badge({ tone = 'default', className, ...p }: React.HTMLAttributes<HTMLSpanElement> & { tone?: Tone }) {
  return <span className={cn('inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[12px] font-medium leading-4', tones[tone], className)} {...p} />;
}

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]):not([hidden]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
/** Open layers, last = on top. Only the top one reacts to Esc and Tab. */
const layers: symbol[] = [];

/** Keyboard behaviour of a modal layer: focus goes in and stays in, Esc closes, focus returns to where it was. */
export function useModalFocus(ref: React.RefObject<HTMLElement>, open: boolean, onClose: () => void) {
  const close = React.useRef(onClose);
  React.useEffect(() => {
    close.current = onClose;
  });
  React.useEffect(() => {
    if (!open) return;
    const me = Symbol('layer');
    layers.push(me);
    const before = document.activeElement as HTMLElement | null;
    const box = ref.current;
    if (box && !box.contains(document.activeElement)) (box.querySelector<HTMLElement>('[data-autofocus]') ?? box).focus();
    const onKey = (e: KeyboardEvent) => {
      if (layers[layers.length - 1] !== me || !ref.current) return;
      if (e.key === 'Escape') {
        e.stopPropagation();
        close.current();
      } else if (e.key === 'Tab') {
        const items = [...ref.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
        const first = items[0];
        const last = items[items.length - 1];
        const at = document.activeElement;
        if (!first) e.preventDefault();
        else if (e.shiftKey && (at === first || at === ref.current || !ref.current.contains(at))) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && (at === last || !ref.current.contains(at))) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
      layers.splice(layers.indexOf(me), 1);
      if (before?.isConnected) before.focus();
    };
  }, [open, ref]);
}

export function Dialog(props: { open: boolean; onClose: () => void; title: string; children: React.ReactNode; size?: 'default' | 'lg' }) {
  const box = React.useRef<HTMLDivElement>(null);
  const titleId = React.useId();
  useModalFocus(box, props.open, props.onClose);
  if (!props.open) return null;
  return (
    <div
      className="fixed inset-0 z-50 !m-0 flex items-center justify-center bg-black/50 p-3 sm:p-4"
      onClick={(e) => {
        e.stopPropagation();
        props.onClose();
      }}
    >
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={cn(
          'flex max-h-[calc(100dvh-1.5rem)] w-full flex-col rounded-lg border border-border bg-card shadow-xl outline-none',
          props.size === 'lg' ? 'max-w-3xl' : 'max-w-lg',
        )}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 px-5 pb-3 pt-4">
          <h2 id={titleId} className="min-w-0 text-lg font-semibold">
            {props.title}
          </h2>
          <Button variant="ghost" size="icon" className="-mr-2 -mt-1" aria-label={tr('Tutup', 'Close')} onClick={props.onClose}>
            <X className="h-4 w-4" />
          </Button>
        </div>
        <div className="min-h-0 overflow-y-auto px-5 pb-5">{props.children}</div>
      </div>
    </div>
  );
}

export function Tabs<T extends string>(props: { value: T; onChange: (v: T) => void; items: { value: T; label: string }[]; label?: string }) {
  const onKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const i = props.items.findIndex((it) => it.value === props.value);
    const n = props.items.length;
    const next = { ArrowRight: (i + 1) % n, ArrowLeft: (i - 1 + n) % n, Home: 0, End: n - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    props.onChange(props.items[next].value);
    e.currentTarget.querySelectorAll<HTMLElement>('[role=tab]')[next]?.focus();
  };
  return (
    <div role="tablist" aria-label={props.label} onKeyDown={onKey} className="inline-flex max-w-full flex-wrap rounded-md bg-muted p-1">
      {props.items.map((it) => (
        <button
          key={it.value}
          type="button"
          role="tab"
          aria-selected={props.value === it.value}
          tabIndex={props.value === it.value ? 0 : -1}
          onClick={() => props.onChange(it.value)}
          className={cn(
            'rounded px-3 py-1 text-sm max-md:min-h-10',
            props.value === it.value ? 'bg-card font-medium shadow-sm' : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {it.label}
        </button>
      ))}
    </div>
  );
}

/** Short explanation on hover and keyboard focus. The child must be one focusable element. */
export function Tooltip({ text, children }: { text: string; children: React.ReactElement<Record<string, unknown>> }) {
  const [open, setOpen] = React.useState(false);
  const id = React.useId();
  return (
    <span
      className="relative inline-flex"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
      onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}
    >
      {React.cloneElement(children, open ? { 'aria-describedby': id } : {})}
      {open && (
        <span
          id={id}
          role="tooltip"
          className="pointer-events-none absolute left-1/2 top-full z-40 mt-1.5 w-max max-w-[16rem] -translate-x-1/2 rounded-md bg-foreground px-2.5 py-1.5 text-xs text-background shadow-lg"
        >
          {text}
        </span>
      )}
    </span>
  );
}

export function Table({ className, ...p }: React.TableHTMLAttributes<HTMLTableElement>) {
  return (
    <div className="relative overflow-x-auto">
      <table
        className={cn(
          'w-full text-sm [&_td]:px-2 [&_td]:py-2.5 [&_th]:whitespace-nowrap [&_th]:px-2 [&_th]:py-2 [&_th]:text-left [&_th]:text-xs [&_th]:font-medium [&_th]:text-muted-foreground [&_tr]:border-b [&_tr]:border-border [&_tbody_tr:last-child]:border-0',
          className,
        )}
        {...p}
      />
    </div>
  );
}

type ToastTone = 'ok' | 'err';
type ToastItem = { id: number; text: string; tone: ToastTone };
const ToastCtx = React.createContext<(text: string, tone?: ToastTone) => void>(() => {});
export const useToast = () => React.useContext(ToastCtx);

export interface ConfirmOptions {
  title: string;
  /** what will happen, and whether it can be undone */
  description?: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
}

export function ConfirmDialog(p: ConfirmOptions & { open: boolean; onConfirm: () => void; onCancel: () => void }) {
  return (
    <Dialog open={p.open} onClose={p.onCancel} title={p.title}>
      {p.description && <div className="whitespace-pre-line text-sm text-muted-foreground">{p.description}</div>}
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <Button variant="outline" onClick={p.onCancel} data-autofocus={p.destructive || undefined}>
          {p.cancelLabel ?? tr('Batal', 'Cancel')}
        </Button>
        <Button variant={p.destructive ? 'destructive' : 'default'} onClick={p.onConfirm} data-autofocus={p.destructive ? undefined : true}>
          {p.confirmLabel ?? tr('Lanjutkan', 'Continue')}
        </Button>
      </div>
    </Dialog>
  );
}

type Ask = (o: ConfirmOptions) => Promise<boolean>;
// Outside a ToastProvider (small isolated parts) the browser's own dialog asks.
const nativeAsk: Ask = async (o) => window.confirm([o.title, typeof o.description === 'string' ? o.description : ''].filter(Boolean).join('\n\n'));
const ConfirmCtx = React.createContext<Ask>(nativeAsk);
/** `if (!(await confirm({ title, description, destructive: true }))) return;` */
export const useConfirm = () => React.useContext(ConfirmCtx);

/** Hosts toasts and confirm dialogs for everything inside it. */
export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = React.useState<ToastItem[]>([]);
  const [question, setQuestion] = React.useState<(ConfirmOptions & { done: (ok: boolean) => void }) | null>(null);
  const drop = React.useCallback((id: number) => setItems((s) => s.filter((t) => t.id !== id)), []);
  const push = React.useCallback(
    (text: string, tone: ToastTone = 'ok') => {
      const id = Date.now() + Math.random();
      setItems((s) => [...s.filter((t) => t.text !== text).slice(-3), { id, text, tone }]);
      setTimeout(() => drop(id), tone === 'err' ? 12_000 : 4500); // errors need time to be read
    },
    [drop],
  );
  const ask = React.useCallback<Ask>((o) => new Promise((resolve) => setQuestion({ ...o, done: resolve })), []);
  const answer = (ok: boolean) => {
    question?.done(ok);
    setQuestion(null);
  };
  return (
    <ToastCtx.Provider value={push}>
      <ConfirmCtx.Provider value={ask}>
        {children}
        {question && <ConfirmDialog {...question} open onConfirm={() => answer(true)} onCancel={() => answer(false)} />}
        {/* Clicks pass through the empty area; on phones toasts sit at the top. Left side: dialogs keep their save button at the bottom right. */}
        <div
          aria-live="polite"
          className="pointer-events-none fixed z-[60] space-y-2 max-sm:inset-x-3 max-sm:top-3 sm:bottom-4 sm:left-4 sm:w-80"
        >
          {items.map((t) => (
            <div
              key={t.id}
              role={t.tone === 'err' ? 'alert' : 'status'}
              className="pointer-events-auto flex items-start gap-2 rounded-md border border-border bg-card py-2 pl-3 pr-1 text-sm shadow-lg"
            >
              {t.tone === 'ok' ? (
                <CheckCircle2 className="mt-1 h-4 w-4 shrink-0 text-success" aria-hidden />
              ) : (
                <AlertCircle className="mt-1 h-4 w-4 shrink-0 text-destructive" aria-hidden />
              )}
              <span className="min-w-0 flex-1 self-center break-words">{t.text}</span>
              <button type="button" aria-label={tr('Tutup pesan', 'Dismiss message')} className="shrink-0 rounded p-1.5 text-muted-foreground hover:bg-muted" onClick={() => drop(t.id)}>
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      </ConfirmCtx.Provider>
    </ToastCtx.Provider>
  );
}

export function Empty({ title, action, className, children }: { title?: string; action?: React.ReactNode; className?: string; children?: React.ReactNode }) {
  return (
    <div className={cn('rounded-md border border-dashed border-input/60 px-4 py-6 text-center text-sm text-muted-foreground', className)}>
      {title && <div className="mb-1 text-base font-medium text-foreground">{title}</div>}
      {children}
      {action && <div className="mt-3 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cn('animate-pulse rounded-md bg-muted', className)} />;
}

/** Placeholder of a whole page while it loads. */
export function PageSkeleton() {
  return (
    <div role="status" className="space-y-4">
      <span className="sr-only">{tr('Memuat…', 'Loading…')}</span>
      <Skeleton className="h-8 w-56 max-w-full" />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-24" />
        ))}
      </div>
      <Skeleton className="h-64" />
    </div>
  );
}

export function Loading({ label, className }: { label?: string; className?: string }) {
  return (
    <div role="status" className={cn('flex items-center justify-center gap-2 p-6 text-sm text-muted-foreground', className)}>
      <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> {label ?? tr('Memuat…', 'Loading…')}
    </div>
  );
}

/** Intro of a page. The page title itself (h1) is in the app header; pass `title` only when the page needs its own. */
export function PageHeader({ title, description, actions }: { title?: string; description?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 max-w-3xl flex-1 basis-64">
        {title && <h2 className="text-lg font-semibold">{title}</h2>}
        {description && <p className="text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
