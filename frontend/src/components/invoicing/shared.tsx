import React, { useEffect, useRef } from 'react';
import { X } from 'lucide-react';

export function Label({ children, title, required = false }: { children: React.ReactNode; title: string; required?: boolean }) { return <label className="block text-sm font-medium text-slate-700"><span className="mb-1.5 block">{title}{required && <span className="text-red-700"> *</span>}</span>{children}</label>; }
export function ErrorBanner({ error }: { error: string }) { return error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</p> : null; }
export function Empty({ title, children }: { title: string; children?: React.ReactNode }) { return <div className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center"><h3 className="font-semibold text-slate-800">{title}</h3>{children && <p className="mx-auto mt-2 max-w-lg text-sm text-slate-600">{children}</p>}</div>; }
export function Modal({ title, close, busy, wide = false, children }: { title: string; close: () => void; busy?: boolean; wide?: boolean; children: React.ReactNode }) {
  const ref = useRef<HTMLElement>(null), titleId = React.useId();
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null, previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden'; ref.current?.focus();
    return () => { document.body.style.overflow = previousOverflow; previous?.focus(); };
  }, []);
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape' && !busy) { e.stopPropagation(); close(); }
    if (e.key !== 'Tab') return;
    const controls = Array.from(ref.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex="0"]') || []).filter(el => el.getClientRects().length);
    const first = controls[0], last = controls[controls.length - 1];
    if (!first) { e.preventDefault(); return; }
    if (e.shiftKey && (document.activeElement === first || document.activeElement === ref.current)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };
  return <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/60 p-2 sm:p-5"><section ref={ref} tabIndex={-1} onKeyDown={onKey} role="dialog" aria-modal="true" aria-labelledby={titleId} className={`flex max-h-[96dvh] w-full flex-col rounded-xl bg-white shadow-2xl outline-none ${wide ? 'max-w-6xl' : 'max-w-2xl'}`}><header className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-200 px-5 py-4"><h2 id={titleId} className="text-lg font-semibold text-slate-900">{title}</h2><button type="button" aria-label="Fermer" onClick={close} disabled={busy} className="rounded-md p-1.5 hover:bg-slate-100 disabled:opacity-50"><X size={20} /></button></header><div className="min-w-0 overflow-x-hidden overflow-y-auto p-4 sm:p-5">{children}</div></section></div>;
}
