import React from 'react';

const toNumber = (value: any): number => {
  const n = Number(value || 0);
  return Number.isFinite(n) ? n : 0;
};

const money = (value: any) => `${toNumber(value).toFixed(2)} DH`;

const getBonRowBg = (bonType: string): string => {
  switch (bonType) {
    case 'Sortie':
    case 'Comptant':
    case 'Ecommerce':
      return 'bg-green-50';
    case 'Commande':
      return 'bg-amber-50';
    case 'Charge':
      return 'bg-rose-50';
    case 'Avoir':
    case 'AvoirComptant':
    case 'AvoirEcommerce':
      return 'bg-red-50';
    case 'AvoirCharge':
      return 'bg-emerald-50';
    case 'AvoirFournisseur':
      return 'bg-blue-50';
    default:
      return '';
  }
};

const stickyHeaderClass = 'sticky top-0 z-10 bg-white shadow-sm';
const stickySubHeaderClass = 'sticky top-0 z-20 bg-gray-100 shadow-sm';

export const StatsProductClientsTable: React.FC<{ row: any; expanded: Record<string, boolean>; setExpanded: React.Dispatch<React.SetStateAction<Record<string, boolean>>> }> = ({ row, expanded, setExpanded }) => (
  <div className="max-h-[65vh] overflow-auto">
    <table className="w-full divide-y divide-gray-200">
      <thead>
        <tr>
          <th className={`px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase ${stickyHeaderClass}`}>Client</th>
          <th className={`px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase ${stickyHeaderClass}`}>Ventes</th>
          <th className={`px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase ${stickyHeaderClass}`}>Quantité</th>
          <th className={`px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase ${stickyHeaderClass}`}>Montant</th>
          <th className={`px-4 py-2 text-right text-xs font-medium text-amber-600 uppercase ${stickyHeaderClass}`}>Remise</th>
          <th className={`px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase ${stickyHeaderClass}`}>Profit</th>
        </tr>
      </thead>
      <tbody className="bg-white divide-y divide-gray-200">
        {(row.clients || []).map((client: any) => {
          const key = `${row.productId}:${client.clientId}`;
          const isOpen = !!expanded[key];
          return (
            <React.Fragment key={key}>
              <tr className="hover:bg-gray-50 cursor-pointer" onClick={() => setExpanded((prev) => ({ ...prev, [key]: !prev[key] }))}>
                <td className="px-4 py-2 text-sm text-gray-900"><button type="button" aria-expanded={isOpen} className="text-left focus-visible:outline-blue-600" onClick={(event) => { event.stopPropagation(); setExpanded((prev) => ({ ...prev, [key]: !prev[key] })); }}>{isOpen ? '▾' : '▸'} {client.clientName}</button></td>
                <td className="px-4 py-2 text-sm text-right">{client.ventes}</td>
                <td className="px-4 py-2 text-sm text-right">{toNumber(client.quantite)}</td>
                <td className="px-4 py-2 text-sm text-right font-semibold">{money(client.montant)}</td>
                <td className="px-4 py-2 text-sm text-right font-semibold text-amber-600">{money(client.remise)}</td>
                <td className={`px-4 py-2 text-sm text-right font-semibold ${toNumber(client.profit) >= 0 ? 'text-green-600' : 'text-red-600'}`}>{money(client.profit)}</td>
              </tr>
              {isOpen && <StatsDetailsRows details={client.details || []} />}
            </React.Fragment>
          );
        })}
      </tbody>
    </table>
  </div>
);

const StatsDetailsRows: React.FC<{ details: any[] }> = ({ details }) => (
  <tr className="bg-gray-50/60">
    <td colSpan={6} className="px-4 pb-4 pt-0">
      <div className="mt-2 max-h-[45vh] overflow-auto border border-gray-200 rounded-md bg-white">
        <table className="w-full text-xs">
          <thead>
            <tr>
              <th className={`px-2 py-1 text-left ${stickySubHeaderClass}`}>Bon</th>
              <th className={`px-2 py-1 text-left ${stickySubHeaderClass}`}>Type</th>
              <th className={`px-2 py-1 text-left ${stickySubHeaderClass}`}>Date</th>
              <th className={`px-2 py-1 text-left ${stickySubHeaderClass}`}>Variante</th>
              <th className={`px-2 py-1 text-left ${stickySubHeaderClass}`}>Unité</th>
              <th className={`px-2 py-1 text-right ${stickySubHeaderClass}`}>Qté</th>
              <th className={`px-2 py-1 text-right ${stickySubHeaderClass}`}>P.Unit</th>
              <th className={`px-2 py-1 text-right ${stickySubHeaderClass}`}>Coût</th>
              <th className={`px-2 py-1 text-right ${stickySubHeaderClass}`}>Total</th>
              <th className={`px-2 py-1 text-right text-amber-600 ${stickySubHeaderClass}`}>Remise</th>
              <th className={`px-2 py-1 text-right ${stickySubHeaderClass}`}>Profit</th>
              <th className={`px-2 py-1 text-left ${stickySubHeaderClass}`}>Statut</th>
            </tr>
          </thead>
          <tbody>
            {details.map((d, idx) => (
              <tr key={`${d.bonId}-${idx}`} className={`border-t ${getBonRowBg(String(d.type || ''))}`}>
                <td className="px-2 py-1">{d.bonNumero}</td>
                <td className="px-2 py-1">{d.type}</td>
                <td className="px-2 py-1">{d.date}</td>
                <td className="px-2 py-1">{d.variantName || '-'}</td>
                <td className="px-2 py-1">{d.unitName || '-'}</td>
                <td className="px-2 py-1 text-right">{toNumber(d.quantite)}</td>
                <td className="px-2 py-1 text-right">{money(d.prix_unitaire)}</td>
                <td className="px-2 py-1 text-right">{money(d.costUnit)}</td>
                <td className="px-2 py-1 text-right font-medium">{money(d.total)}</td>
                <td className="px-2 py-1 text-right font-medium text-amber-600">{money(d.remise)}</td>
                <td className={`px-2 py-1 text-right font-medium ${toNumber(d.profit) >= 0 ? 'text-green-600' : 'text-red-600'}`}>{money(d.profit)}</td>
                <td className="px-2 py-1">{d.statut}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </td>
  </tr>
);

