import { useGetChargesQuery } from '../store/api/contactsApi';
import { formatChargeDay, getChargeOverviewPeriods } from '../utils/chargeWeek';
import ChargeSummaryCards from './ChargeSummaryCards';

type Period = ReturnType<typeof getChargeOverviewPeriods>[number];

function PeriodCards({ period, search }: { period: Period; search: string }) {
  // Le serveur calcule le cumul de toutes les pages ; une seule ligne suffit ici.
  const query = useGetChargesQuery({ page: 1, limit: 1, search: search || undefined, periodFrom: period.from, periodTo: period.to });
  return <section aria-label={`Totaux des charges : ${period.label.toLocaleLowerCase('fr-FR')}`} className="space-y-3">
    <div>
      <h2 className="text-base font-semibold text-gray-900">{period.label}</h2>
      <p className="text-xs text-gray-500">Du {formatChargeDay(period.from)} au {formatChargeDay(period.to)} inclus</p>
    </div>
    <ChargeSummaryCards
      normalTotal={query.data?.grandTotalCumule}
      normalLoading={query.isLoading || query.isFetching}
      normalError={query.isError}
      filtered={Boolean(search)}
      period={{ from: period.from, to: period.to }}
      periodLabel={period.suffix}
    />
  </section>;
}

export default function ChargePeriodOverview({ search = '' }: { search?: string }) {
  return <div className="space-y-4">
    <p className="text-xs text-gray-500">Repères de la semaine et du mois en cours, indépendants du filtre de dates.</p>
    {getChargeOverviewPeriods().map(period => <PeriodCards key={period.key} period={period} search={search} />)}
  </div>;
}
