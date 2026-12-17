// Semaine affichée sur la page Charges (heure locale du navigateur).
// La semaine commence le lundi à 00:00 ; tout ce qui précède (jusqu'au dimanche
// 23:59:59 inclus) est affiché dans « Charges archivées ». Filtre d'affichage
// seulement : les statistiques et le chiffre d'affaires comptent toutes les charges.

const pad = (value: number) => String(value).padStart(2, '0');

export const toLocalDay = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

/** Lundi 00:00 (heure locale) de la semaine contenant `now`. */
export function startOfLocalWeek(now: Date = new Date()): Date {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const daysSinceMonday = (start.getDay() + 6) % 7; // dimanche = 6, lundi = 0
  start.setDate(start.getDate() - daysSinceMonday);
  return start;
}

export type ChargeWeek = {
  /** Lundi de la semaine en cours (AAAA-MM-JJ), début inclus. */
  weekStart: string;
  /** Dimanche de la semaine en cours (AAAA-MM-JJ). */
  weekEnd: string;
  /** Dernier jour archivé : le dimanche précédent (AAAA-MM-JJ), inclus. */
  archiveEnd: string;
};

export function getChargeWeek(now: Date = new Date()): ChargeWeek {
  const monday = startOfLocalWeek(now);
  const sunday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6);
  const previousSunday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() - 1);
  return { weekStart: toLocalDay(monday), weekEnd: toLocalDay(sunday), archiveEnd: toLocalDay(previousSunday) };
}

/** Millisecondes jusqu'au prochain lundi 00:00 local (bascule automatique des archives). */
export function msUntilNextWeek(now: Date = new Date()): number {
  const monday = startOfLocalWeek(now);
  const next = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 7);
  return Math.max(1000, next.getTime() - now.getTime());
}

/** Format court « 07/12/2026 » pour l'affichage. */
export const formatChargeDay = (day: string) => day.split('-').reverse().join('/');
