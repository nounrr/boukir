export const DEFAULT_ARRIVAL_TIME = '07:30';

export function isArrivalTime(value) {
  return typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
}

// Use the device's local clock for arrival rules, and UTC for worked durations.
export function arrivalDelay(arrival, reference = DEFAULT_ARRIVAL_TIME) {
  const validArrival = typeof arrival === 'string'
    && /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(arrival);
  const seconds = (time) => {
    const [hours, minutes, secs = 0] = time.split(':').map(Number);
    return hours * 3600 + minutes * 60 + secs;
  };
  const lateSeconds = validArrival
    ? Math.max(0, seconds(arrival) - seconds(isArrivalTime(reference) ? reference : DEFAULT_ARRIVAL_TIME)) : 0;
  return { en_retard: lateSeconds > 0, retard_minutes: Math.ceil(lateSeconds / 60) };
}
