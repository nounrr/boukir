type PositionReading = { vitesse_kmh: number | null; contact?: boolean | null; recorded_at: string } | null | undefined;

/** Zero is a measured value. Missing, invalid and stale readings must never masquerade as live data. */
export function vehicleTelemetry(position: PositionReading, interrupted = false, now = Date.now()) {
  const measured = position?.vitesse_kmh;
  const speed = typeof measured === 'number' && Number.isFinite(measured) && measured >= 0 ? measured : null;
  const recorded = position?.recorded_at ? Date.parse(position.recorded_at) : NaN;
  const age = now - recorded;
  const validTime = Number.isFinite(age) && age >= -60000;
  const live = !interrupted && validTime && age < 120000;
  const status = interrupted ? 'Actualisation interrompue' : !position || !validTime ? 'Aucune position récente' : live ? 'Signal en direct' : 'Position ancienne';
  return {
    speed,
    angle: speed == null ? null : -90 + Math.min(200, speed) / 200 * 180,
    live,
    status,
    speedLabel: live ? 'Vitesse actuelle' : 'Dernière vitesse',
    engine: position?.contact === true ? 'Allumé' : position?.contact === false ? 'Éteint' : 'Non transmis',
  };
}

export function odometerKm(value: unknown): string | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value.toLocaleString('fr-FR', { maximumFractionDigits: 1 }) : null;
}
