const DAY_MS = 86400000;
export const MAX_PERIOD_POINTS = 100000;

/** Explicit instants only: the browser converts Moroccan wall times before requesting a period. */
function instant(raw) {
  if (typeof raw !== 'string') return null;
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:\d{2})$/.exec(raw);
  if (!m) return null;
  const day = new Date(`${m[1]}T12:00:00Z`);
  if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== m[1]) return null;
  if (Number(m[2]) > 23 || Number(m[3]) > 59 || Number(m[4] || 0) > 59) return null;
  if (m[6] !== 'Z') {
    const [hours, minutes] = m[6].slice(1).split(':').map(Number);
    if (hours > 14 || minutes > 59 || (hours === 14 && minutes !== 0)) return null;
  }
  const value = new Date(raw);
  return Number.isFinite(value.getTime()) ? value : null;
}

export function gpsPeriod(from, to) {
  const start = instant(from);
  const end = instant(to);
  if (!start || !end) return { error: 'Choisissez une date et une heure de début et de fin valides.' };
  if (end <= start) return { error: 'La fin doit être postérieure au début de la période.' };
  if (end - start > 30 * DAY_MS) return { error: 'Choisissez une période de 30 jours maximum.' };
  return {
    from: start.toISOString(),
    to: end.toISOString(),
    // GPS readings are stored as UTC DATETIME values. Do not let the SQL session timezone shift the bounds.
    sqlFrom: start.toISOString().slice(0, 23).replace('T', ' '),
    sqlTo: end.toISOString().slice(0, 23).replace('T', ' '),
  };
}
