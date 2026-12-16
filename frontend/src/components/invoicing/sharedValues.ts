import { useEffect, useState } from 'react';

export const fieldClass = 'min-w-0 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100 disabled:bg-slate-100';
export const primaryClass = 'inline-flex items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white transition hover:bg-blue-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 disabled:opacity-50';
export const secondaryClass = 'inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-700 disabled:opacity-50';
export const money = (n: unknown) => Number(n || 0).toLocaleString('fr-MA', { style: 'currency', currency: 'MAD' });
export const day = (v: string | null | undefined) => String(v || '').slice(0, 10);
export const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Casablanca', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
export const errorMessage = (e: unknown) => (e as { data?: { message?: string }; message?: string })?.data?.message || (e as Error)?.message || 'Une erreur est survenue. Réessayez.';
export const decimal = (v: string | number) => Number(String(v).trim().replace(',', '.'));
export function useDebounce(value: string) { const [result, set] = useState(value); useEffect(() => { const timer = setTimeout(() => set(value), 300); return () => clearTimeout(timer); }, [value]); return result; }
