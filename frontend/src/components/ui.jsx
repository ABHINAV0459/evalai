import { useId } from 'react';

/* Building blocks used on every page, so the whole site looks the same. */

const BUTTON_LOOKS = {
  primary: 'px-5 bg-brand text-white hover:bg-brand-dark',
  secondary: 'px-5 border border-line-strong bg-white hover:border-ink',
  link: 'text-brand underline decoration-brand/40 underline-offset-4 hover:decoration-brand',
};
const buttonClass = (look, className) =>
  `inline-flex min-h-11 items-center justify-center rounded-md text-center font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${BUTTON_LOOKS[look]} ${className}`;

export function Button({ look = 'primary', className = '', ...props }) {
  return <button type="button" className={buttonClass(look, className)} {...props} />;
}

export function ButtonLink({ look = 'primary', className = '', children, ...props }) {
  return <a className={buttonClass(look, className)} {...props}>{children}</a>;
}

/* A white sheet of paper that holds one thing. */
export function Sheet({ className = '', ...props }) {
  return <section className={`rounded-lg border border-line bg-white p-5 sm:p-7 ${className}`} {...props} />;
}

const NOTICE_TONES = {
  info: 'border-line bg-white',
  warning: 'border-amber-ink/25 bg-amber-soft text-amber-ink',
  error: 'border-red-ink/25 bg-red-soft text-red-ink',
};
export function Notice({ tone = 'info', className = '', children }) {
  return <div role={tone === 'error' ? 'alert' : 'status'} className={`rounded-md border px-4 py-3 ${NOTICE_TONES[tone]} ${className}`}>{children}</div>;
}

const BADGE_TONES = {
  plain: 'border-line-strong text-muted',
  good: 'border-brand/30 bg-brand-soft text-brand-dark',
  warning: 'border-amber-ink/25 bg-amber-soft text-amber-ink',
  error: 'border-red-ink/25 bg-red-soft text-red-ink',
};
export function Badge({ tone = 'plain', children }) {
  return <span className={`inline-block rounded border px-2 py-0.5 text-sm font-semibold ${BADGE_TONES[tone]}`}>{children}</span>;
}

const MAX_TEXT = 20_000; // characters in one text box, about 8 full pages. The server has the same limit.

export const inputClass = 'block w-full rounded-md border border-line-strong bg-white px-3 py-2.5 placeholder:text-muted/80 disabled:bg-paper disabled:text-ink';

/* A label, an optional hint and an input box that belong together. */
export function Field({ label, hint, as: Input = 'input', className = '', ...props }) {
  const id = useId();
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1.5 block font-semibold">{label}</label>
      {hint && <p id={`${id}-hint`} className="-mt-1 mb-1.5 text-sm text-muted">{hint}</p>}
      <Input id={id} aria-describedby={hint ? `${id}-hint` : undefined} maxLength={MAX_TEXT} className={inputClass} {...props} />
    </div>
  );
}

/* On or off, with a sentence that says what it does. */
export function Switch({ label, hint, onChange, ...props }) {
  const id = useId();
  return (
    <div className="flex items-start gap-4">
      <input
        id={id}
        type="checkbox"
        role="switch"
        aria-describedby={`${id}-hint`}
        onChange={(e) => onChange(e.target.checked)}
        className="relative mt-0.5 h-6 w-11 shrink-0 cursor-pointer appearance-none rounded-full bg-muted transition-colors before:absolute before:top-0.5 before:left-0.5 before:size-5 before:rounded-full before:bg-white before:transition-transform checked:bg-brand checked:before:translate-x-5 disabled:cursor-not-allowed disabled:opacity-50"
        {...props}
      />
      <div>
        <label htmlFor={id} className="font-semibold">{label}</label>
        <p id={`${id}-hint`} className="text-sm text-muted">{hint}</p>
      </div>
    </div>
  );
}

export function Loading({ children = 'Loading…' }) {
  return (
    <p role="status" className="flex items-center gap-3 text-muted">
      <span className="size-5 shrink-0 animate-spin rounded-full border-2 border-line-strong border-t-brand" aria-hidden="true" />
      {children}
    </p>
  );
}
