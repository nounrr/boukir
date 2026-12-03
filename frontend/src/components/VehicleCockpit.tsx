import { useEffect, useId, useState } from 'react';
import { CircleGauge, Clock3, MapPin, Power, Radio, UserRound } from 'lucide-react';
import { useGetFleetPositionsQuery, useGetGpsStatusQuery, type VehiclePeriod } from '../store/api/gpsApi';
import { gpsDateTime } from '../utils/gpsPeriod';
import { odometerKm, vehicleTelemetry } from '../utils/vehicleTelemetry';

/** Live vehicle instruments are independent from the historical route selected below. */
export default function VehicleCockpit({ vehicleId, initial, compact = false }: { vehicleId: number; initial?: VehiclePeriod; compact?: boolean }) {
  const fleet = useGetFleetPositionsQuery(undefined, { pollingInterval: 20000, refetchOnMountOrArgChange: true });
  const gps = useGetGpsStatusQuery(undefined, { pollingInterval: 30000, refetchOnMountOrArgChange: true });
  const [now, setNow] = useState(Date.now);
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 15000); return () => window.clearInterval(timer); }, []);
  const vehicle = fleet.data?.find((item) => item.id === vehicleId);
  const box = gps.data?.vehicles.find((item) => item.vehicule?.id === vehicleId);
  const position = vehicle ? vehicle.position : initial?.position;
  const extra = box?.position?.extra ?? initial?.boitier?.extra;
  const interrupted = fleet.isError || gps.isError || Boolean(box?.error);
  const telemetry = vehicleTelemetry(position, interrupted, now);
  const name = vehicle?.nom || initial?.vehicule.nom || 'Véhicule';
  const plate = vehicle?.immatriculation || initial?.vehicule.immatriculation;
  const kilometres = odometerKm(extra?.kilometrage_km);
  const loading = fleet.isLoading && !position && !initial;
  const maps = position ? `https://www.google.com/maps?q=${position.latitude},${position.longitude}` : null;

  return <section aria-label="Tableau de bord du véhicule" className="min-w-0 overflow-hidden rounded-2xl border border-slate-800 bg-[#101923] text-white shadow-[0_12px_32px_-20px_rgba(15,23,42,0.65)]">
    <header className={`flex min-w-0 flex-wrap items-start justify-between gap-3 border-b border-white/10 py-4 ${compact ? 'px-4' : 'px-5 sm:px-6'}`}>
      <div className="min-w-0"><p className={`font-semibold uppercase text-slate-400 ${compact ? 'text-[9px] tracking-[0.12em]' : 'text-[10px] tracking-[0.2em]'}`}>Tableau de bord · Maintenant</p><h2 className={`mt-1 break-words font-semibold tracking-tight text-white ${compact ? 'text-base' : 'text-xl'}`}>{name}</h2>{plate && <p className="mt-1 text-xs font-medium tracking-wider text-slate-300">{plate}</p>}</div>
      <span className={`inline-flex min-h-7 items-center gap-2 rounded-md border px-2.5 py-1 text-xs font-medium ${telemetry.live ? 'border-emerald-400/20 bg-emerald-400/10 text-emerald-200' : 'border-amber-300/20 bg-amber-300/5 text-amber-100'}`}><span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${telemetry.live ? 'bg-emerald-300' : 'bg-amber-300'}`} />{loading ? 'Lecture du véhicule…' : telemetry.status}</span>
    </header>
    <div className={`grid min-w-0 items-center gap-1 px-4 pb-5 pt-2 ${compact ? 'grid-cols-1' : 'sm:px-6 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] lg:gap-8 lg:py-5'}`}>
      <Speedometer speed={telemetry.speed} angle={telemetry.angle} label={telemetry.speedLabel} loading={loading} compact={compact} />
      <div className={`min-w-0 border-t border-white/10 pt-4 ${compact ? '' : 'lg:border-l lg:border-t-0 lg:pl-7 lg:pt-0'}`}>
        <div className="flex items-center gap-2 text-xs font-medium text-slate-300"><CircleGauge className="h-4 w-4 text-sky-300" /> Kilométrage total</div>
        <p className={`mt-2 break-words font-mono font-medium tracking-tight text-white [font-variant-numeric:tabular-nums] ${compact ? 'text-2xl' : 'text-3xl sm:text-4xl'}`}>{kilometres ?? '—'}{kilometres != null && <span className="ml-2 font-sans text-sm font-normal tracking-normal text-slate-400">km</span>}</p>
        {kilometres == null && <p className="mt-1 text-xs text-slate-400">Non transmis par le véhicule</p>}
        <dl className="mt-5 grid min-w-0 grid-cols-2 gap-x-4 gap-y-4 border-t border-white/10 pt-4">
          <div className="min-w-0"><dt className="flex items-center gap-1.5 text-xs text-slate-400"><Power className="h-3.5 w-3.5" /> Moteur</dt><dd className={`mt-1 text-sm font-semibold ${position?.contact === true ? 'text-emerald-200' : 'text-slate-100'}`}>{telemetry.engine}</dd></div>
          <div className="min-w-0"><dt className="flex items-center gap-1.5 text-xs text-slate-400"><UserRound className="h-3.5 w-3.5" /> Chauffeur</dt><dd className="mt-1 break-words text-sm font-semibold text-slate-100">{position?.chauffeur || 'Non renseigné'}</dd></div>
          <div className="col-span-2 min-w-0"><dt className="flex items-start gap-1.5 text-xs text-slate-400"><Clock3 className="mt-0.5 h-3.5 w-3.5 shrink-0" /><span>Dernière position · heure du Maroc</span></dt><dd className="mt-1 break-words text-sm font-medium text-slate-100">{gpsDateTime(position?.recorded_at)}</dd></div>
        </dl>
      </div>
    </div>
    <footer className={`flex min-w-0 flex-wrap items-center justify-between gap-3 border-t border-white/10 bg-black/10 py-3 ${compact ? 'px-4' : 'px-5 sm:px-6'}`}>
      <p className={`flex min-w-0 items-start gap-2 text-xs leading-relaxed text-slate-300 ${compact ? 'basis-full' : 'flex-1'}`}><MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" /><span className="min-w-0 break-words [overflow-wrap:anywhere]">{extra?.adresse || (position ? 'Position du véhicule disponible sur la carte' : 'En attente d’une position GPS')}</span></p>
      {maps && <a href={maps} target="_blank" rel="noreferrer" className="shrink-0 rounded-md border border-white/15 px-3 py-1.5 text-xs font-semibold text-sky-200 hover:bg-white/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300">Voir sur Maps</a>}
      {fleet.isError && <button type="button" onClick={() => void fleet.refetch()} className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-100 underline underline-offset-2"><Radio className="h-3 w-3" /> Actualiser</button>}
    </footer>
  </section>;
}

function Speedometer({ speed, angle, label, loading, compact }: { speed: number | null; angle: number | null; label: string; loading: boolean; compact: boolean }) {
  const id = useId().replace(/:/g, '');
  const ratio = speed == null ? 0 : Math.min(200, speed) / 200;
  return <div className="mx-auto w-full min-w-0 max-w-[390px]" role="img" aria-label={`${label} : ${loading ? 'chargement' : speed == null ? 'non transmise' : `${Math.round(speed)} km/h`}`}>
    {compact && <p aria-hidden="true" className="pt-3 text-center text-[10px] font-medium uppercase tracking-[0.1em] text-slate-300">{label}</p>}
    <svg viewBox="0 0 360 245" className="block h-auto w-full" aria-hidden="true">
      <defs><linearGradient id={`dial-${id}`} x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stopColor="#38bdf8" /><stop offset="100%" stopColor="#bae6fd" /></linearGradient></defs>
      <path d="M 40 190 A 140 140 0 0 1 320 190" fill="none" stroke="#253344" strokeWidth="9" strokeLinecap="round" />
      {speed != null && <path d="M 40 190 A 140 140 0 0 1 320 190" pathLength="100" fill="none" stroke={`url(#dial-${id})`} strokeWidth="9" strokeLinecap="round" strokeDasharray={`${ratio * 100} 100`} />}
      {Array.from({ length: 21 }, (_, index) => {
        const major = index % 4 === 0 || index === 20;
        const radians = Math.PI - index / 20 * Math.PI;
        const x = (radius: number) => 180 + Math.cos(radians) * radius;
        const y = (radius: number) => 190 - Math.sin(radians) * radius;
        return <g key={index}><line x1={x(125)} y1={y(125)} x2={x(major ? 115 : 120)} y2={y(major ? 115 : 120)} stroke={major ? '#b6c5d5' : '#526174'} strokeWidth={major ? 2 : 1} />{major && <text x={x(99)} y={y(99) + 4} fill="#a8b7c9" textAnchor="middle" fontSize="11" fontWeight="500">{index * 10}</text>}</g>;
      })}
      {!compact && <text x="180" y="128" fill="#a8b7c9" textAnchor="middle" fontSize="10" letterSpacing="1.5">{label.toLocaleUpperCase('fr-FR')}</text>}
      <text x="180" y="171" fill="#f8fafc" textAnchor="middle" fontSize={compact ? 60 : 46} fontWeight="600" style={{ fontVariantNumeric: 'tabular-nums' }}>{loading || speed == null ? '—' : Math.round(speed)}</text>
      <text x="180" y="195" fill="#a8b7c9" textAnchor="middle" fontSize={compact ? 15 : 11}>km/h</text>
      {angle != null && <g className="transition-transform duration-700 ease-out motion-reduce:transition-none" style={{ transform: `rotate(${angle}deg)`, transformOrigin: '180px 190px' }}><path d="M175 73 L180 35 L185 73 Z" fill="#d5f3ff" /></g>}
      {speed == null && !loading && <text x="180" y="224" fill="#a8b7c9" textAnchor="middle" fontSize="11">Vitesse non transmise</text>}
    </svg>
  </div>;
}
