export const GPS_TIME_ZONE = 'Africa/Casablanca';
const formatter = new Intl.DateTimeFormat('en-CA', { timeZone: GPS_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
/** A datetime-local value in Morocco, independently of the browser timezone. */
export function moroccoInput(value = new Date()): string {
  const parts = Object.fromEntries(formatter.formatToParts(value).map((part) => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}
/** Resolve the actual Morocco offset (including Ramadan); reject nonexistent clock times. */
export function moroccoInstant(input: string, latest = false): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(input);
  if (!match) return null;
  const [year, month, day, hour, minute] = match.slice(1).map(Number);
  if (year < 2000 || year > 2100 || hour > 23 || minute > 59) return null;
  const guessed = Date.UTC(year, month - 1, day, hour, minute);
  if (new Date(guessed).toISOString().slice(0, 16) !== input) return null;
  const offsets = new Set<number>();
  for (const delta of [-36, -12, 0, 12, 36]) {
    const sample = guessed + delta * 3600000;
    const wall = moroccoInput(new Date(sample));
    offsets.add(Date.parse(`${wall}:00Z`) - sample);
  }
  const candidates = [...offsets].map((offset) => guessed - offset).filter((candidate) => moroccoInput(new Date(candidate)) === input);
  return candidates.length ? (latest ? Math.max(...candidates) : Math.min(...candidates)) : null;
}
export function periodDefaults(now = new Date()) {
  const to = moroccoInput(now);
  return { from: `${to.slice(0, 10)}T00:00`, to };
}
export function gpsPeriod(from: string, to: string): { from: string; to: string; error?: never } | { error: string; from?: never; to?: never } {
  const first = moroccoInstant(from);
  const last = moroccoInstant(to, true);
  if (first == null || last == null) return { error: 'Choisissez deux dates et heures valides au Maroc.' };
  if (last < first) return { error: 'La fin doit être après le début de la période.' };
  const end = last + 59999; // Include every second in the selected final minute.
  if (end - first > 30 * 86400000) return { error: 'Choisissez une période de 30 jours maximum.' };
  return { from: new Date(first).toISOString(), to: new Date(end).toISOString() };
}
export function gpsDateTime(value: string | null | undefined): string {
  if (!value || Number.isNaN(Date.parse(value))) return '–';
  return new Intl.DateTimeFormat('fr-FR', { timeZone: GPS_TIME_ZONE, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(value));
}
/** Never draw a straight connecting road through a long absence of GPS fixes. */
export function splitGpsTrail(points: { latitude: number; longitude: number; recorded_at: string }[]): [number, number][][] {
  const segments: [number, number][][] = [];
  let previous: typeof points[number] | undefined;
  for (const point of points) {
    if (!Number.isFinite(point.latitude) || !Number.isFinite(point.longitude)) continue;
    const gap = previous ? Date.parse(point.recorded_at) - Date.parse(previous.recorded_at) : 0;
    if (!previous || gap > 15 * 60000 || gap < 0 || !Number.isFinite(gap)) segments.push([]);
    segments[segments.length - 1].push([point.latitude, point.longitude]);
    previous = point;
  }
  return segments;
}
