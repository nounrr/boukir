// Compute mouvement (profit) and margin% exactly aligned with frontend BonsPage.tsx
// profit = Σ( (prix_unitaire - (cout_revient || prix_achat)) * quantite ) - remise
// margin% = profit / Σ( (cout_revient || prix_achat) * quantite ) * 100

// A "ligne détaillée" is typed by hand, without a catalogue product. It counts in
// the amount of the bon, the balance and the turnover, never in the mouvement.
export const isDetailLine = (item, type) =>
  item?.line_mode === 'detail' ||
  (item?.product_id === null && !/ecommerce/i.test(String(type || '')));

export const computeMouvementCalc = ({ type, items }) => {
  const safeItems = Array.isArray(items) ? items : [];
  const isCommande = String(type || '').trim().toLowerCase() === 'commande';

  let profit = 0;
  let costBase = 0;

  for (const it of safeItems) {
    if (isDetailLine(it, type)) continue;
    const isService =
      it?.est_service === true ||
      it?.est_service === 1 ||
      it?.est_service === '1' ||
      it?.product_est_service === true ||
      it?.product_est_service === 1 ||
      it?.product_est_service === '1' ||
      it?.product?.est_service === true ||
      it?.product?.est_service === 1 ||
      it?.product?.est_service === '1';
    const isNonCalcule =
      it?.rappel_non_calcule === true ||
      it?.rappel_non_calcule === 1 ||
      it?.rappel_non_calcule === '1' ||
      it?.product_non_calcule === true ||
      it?.product_non_calcule === 1 ||
      it?.product_non_calcule === '1';
    if (isService || (!isCommande && isNonCalcule)) continue;

    const q = Number(it?.quantite ?? it?.qty ?? 0) || 0;
    if (!q) continue;

    const prixVente = Number(it?.prix_unitaire ?? 0) || 0;

    let cost = 0;
    if (!isService) {
      if (it?.cout_revient !== undefined && it?.cout_revient !== null) cost = Number(it.cout_revient) || 0;
      else if (it?.prix_achat !== undefined && it?.prix_achat !== null) cost = Number(it.prix_achat) || 0;
    }

    const remiseUnitaire = Number(it?.remise_montant ?? it?.remise_valeur ?? it?.remise_amount ?? 0) || 0;
    const remiseTotale = remiseUnitaire * q;

    profit += (prixVente - cost) * q - remiseTotale;
    costBase += cost * q;
  }

  const marginPct = costBase > 0 ? (profit / costBase) * 100 : null;
  return { profit, costBase, marginPct };
};
