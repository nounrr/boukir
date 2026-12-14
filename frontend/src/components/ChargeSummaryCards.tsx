import { formatChargeDay } from '../utils/chargeWeek';
import { useGetFixedChargesSummaryQuery } from '../store/api/fixedChargesApi';

const formatAmount = (value: number) => new Intl.NumberFormat('fr-MA', {
  minimumFractionDigits: 2, maximumFractionDigits: 2,
}).format(value) + ' MAD';

type Props = {
  normalTotal: number | undefined;
  normalLoading: boolean;
  normalError: boolean;
  filtered: boolean;
  /** Période affichée (jours inclusifs AAAA-MM-JJ) : période choisie ou archives. */
  period?: { from?: string; to?: string };
  /** Libellé de la période dans les cartes, ex. « sur la période » ou « archivées ». */
  periodLabel?: string;
};

export default function ChargeSummaryCards({ normalTotal, normalLoading, normalError, filtered, period, periodLabel }: Props) {
  const { data, isFetching, isError } = useGetFixedChargesSummaryQuery(period ? { from: period.from, to: period.to } : undefined);
  const fixedTotal = data?.totalCumule;
  const pending = normalLoading || isFetching;
  const failed = normalError || isError;
  const total = normalTotal != null && fixedTotal != null ? Math.round((normalTotal + fixedTotal) * 1000) / 1000 : undefined;
  const suffix = periodLabel ? ` ${periodLabel}` : '';
  const fixedNote = period?.from && period?.to
    ? `Au prorata des dates configurées, du ${formatChargeDay(period.from)} au ${formatChargeDay(period.to)} inclus.`
    : period?.from
      ? `Au prorata des dates configurées, depuis le ${formatChargeDay(period.from)} jusqu’à aujourd’hui.`
      : period?.to
        ? `Au prorata des dates configurées, jusqu’au ${formatChargeDay(period.to)} inclus.`
        : 'Au prorata des dates configurées, jusqu’à aujourd’hui.';
  const normalScope = period?.from ? 'mouvements de la période' : period?.to ? 'mouvements archivés (solde initial compris)' : 'solde cumulé';
  const cards = [
    {
      label: `Cumul des charges fixes${suffix}`, value: fixedTotal, loading: isFetching, error: isError,
      note: fixedNote,
      style: 'border-violet-200 bg-violet-50',
    },
    {
      label: `Cumul des charges normales${suffix}`, value: normalTotal, loading: normalLoading, error: normalError,
      note: filtered
        ? `Charges correspondant à la recherche, toutes pages (${normalScope}).`
        : `Toutes les charges normales, toutes pages (${normalScope}).`,
      style: 'border-gray-200 bg-white',
    },
    {
      label: `Total cumulé des charges${suffix}`, value: total, loading: pending, error: failed,
      note: 'Charges fixes + charges normales.',
      style: 'border-yellow-200 bg-yellow-50',
    },
  ];
  return <section aria-label="Cumuls des charges" className="grid grid-cols-1 gap-3 lg:grid-cols-3">
    {cards.map(card => <div key={card.label} className={`min-w-0 rounded-xl border px-4 py-3 ${card.style}`} aria-busy={card.loading}>
      <h2 className="mb-1 text-sm font-medium text-gray-700">{card.label}</h2>
      <p className={`break-words text-lg font-bold tabular-nums ${card.error ? 'text-red-700' : card.value != null && card.value > 0 ? 'text-red-600' : card.value != null && card.value < 0 ? 'text-green-600' : 'text-gray-700'}`}>
        {card.error ? 'Indisponible' : card.loading ? 'Chargement…' : card.value == null ? '—' : formatAmount(card.value)}
      </p>
      <p className="mt-1 text-xs text-gray-500">{card.note}</p>
    </div>)}
  </section>;
}
