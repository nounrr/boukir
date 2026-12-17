import React, { useMemo } from 'react';
import { useGetBonsByTypeQuery } from '../store/api/bonsApi';
import { toLocalDay, formatChargeDay } from '../utils/chargeWeek';

// Même exclusion de statuts que le total de la page (backend/utils/chargePeriod.js).
const EXCLUDED_STATUTS = ['annulé', 'annule', 'supprimé', 'supprime', 'brouillon', 'refusé', 'refuse', 'expiré', 'expire'];

export type ChargeRowBon = {
  key: string;
  numero: string;
  day: string;
  isAvoir: boolean;
  items: any[];
};

/** Bons et avoirs de charge de la période affichée, regroupés par compte de charge. */
export function useChargeBonsByContact(period: { from?: string; to?: string }) {
  const bons = useGetBonsByTypeQuery('Charge');
  const avoirs = useGetBonsByTypeQuery('AvoirCharge');
  const { from, to } = period;

  const byContact = useMemo(() => {
    const map = new Map<number, ChargeRowBon[]>();
    const add = (list: any[] | undefined, isAvoir: boolean) => {
      for (const bon of list ?? []) {
        if (bon.client_id == null) continue;
        if (EXCLUDED_STATUTS.includes(String(bon.statut ?? '').trim().toLowerCase())) continue;
        const date = new Date(bon.date_creation);
        if (Number.isNaN(date.getTime())) continue;
        const day = toLocalDay(date);
        if ((from && day < from) || (to && day > to)) continue;
        const contactId = Number(bon.client_id);
        if (!map.has(contactId)) map.set(contactId, []);
        map.get(contactId)!.push({
          key: `${isAvoir ? 'a' : 'c'}${bon.id}`,
          numero: bon.numero || `#${bon.id}`,
          day,
          isAvoir,
          items: Array.isArray(bon.items) ? bon.items : [],
        });
      }
    };
    add(bons.data as any[] | undefined, false);
    add(avoirs.data as any[] | undefined, true);
    for (const list of map.values()) list.sort((a, b) => b.day.localeCompare(a.day));
    return map;
  }, [bons.data, avoirs.data, from, to]);

  return {
    byContact,
    isLoading: bons.isLoading || avoirs.isLoading,
    isError: bons.isError || avoirs.isError,
  };
}

const ChargeRowItems: React.FC<{
  bons: ChargeRowBon[] | undefined;
  isLoading: boolean;
  isError: boolean;
  fmt: (value: number) => string;
}> = ({ bons, isLoading, isError, fmt }) => {
  if (isLoading) return <p className="text-xs text-gray-400">Chargement des éléments…</p>;
  if (isError) return <p className="text-xs text-red-600">Impossible de charger les éléments des bons.</p>;
  if (!bons?.length) return <p className="text-xs text-gray-400">Aucun bon de charge sur la période.</p>;

  return (
    <ul className="space-y-1.5">
      {bons.map(bon => (
        <li key={bon.key} className="flex flex-col gap-1 sm:flex-row sm:items-start sm:gap-3">
          <span className={`shrink-0 text-xs font-semibold sm:w-44 ${bon.isAvoir ? 'text-green-700' : 'text-violet-700'}`}>
            {bon.numero} · {formatChargeDay(bon.day)}
          </span>
          <div className="flex min-w-0 flex-1 flex-wrap gap-1.5">
            {bon.items.length === 0
              ? <span className="text-xs text-gray-400">Aucun élément</span>
              : bon.items.map((item, index) => (
                  <span
                    key={item.id ?? index}
                    className={`inline-flex max-w-full flex-wrap items-baseline gap-x-1.5 rounded-md border px-2 py-0.5 text-xs ${bon.isAvoir ? 'border-green-200 bg-green-50' : 'border-gray-200 bg-white'}`}
                  >
                    <span className="break-words font-medium text-gray-800">{item.designation || item.designation_custom || 'Sans désignation'}</span>
                    <span className="text-gray-500">× {Number(item.quantite || 0).toLocaleString('fr-FR')}</span>
                    <strong className="tabular-nums text-gray-900">{bon.isAvoir ? '−' : ''}{fmt(Number(item.total ?? item.montant_ligne ?? 0))}</strong>
                  </span>
                ))}
          </div>
        </li>
      ))}
    </ul>
  );
};

export default ChargeRowItems;
