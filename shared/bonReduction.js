const counted = status => !['annulé','annule','supprimé','supprime','brouillon','refusé','refuse','expiré','expire']
  .includes(String(status || '').trim().toLowerCase());
const key = item => {
  const product = Number(item.product_id ?? item.produit_id);
  if (product > 0) return `${product}:${Number(item.variant_id)||0}:${Number(item.unit_id)||0}`;
  return item.line_mode === 'detail' ? `detail:${String(item.designation_custom ?? item.designation ?? '').trim()}` : null;
};

// Match incoming quantities against existing quantities at the same or a higher
// unit price. This handles reordered/split lots and rejects additions or price
// increases even when another reduction offsets them in the total.
export function isOnlyBonReduction({previousBon,clientId,amount,previousItems,items,status}) {
  if (!previousBon?.id || Number(previousBon.client_id)!==Number(clientId) || !counted(previousBon.statut)
    || (status != null && !counted(status)) || !Array.isArray(previousItems) || !previousItems.length || !Array.isArray(items)) return false;
  const previousAmount=Number(previousBon.montant_total||0)+Number(previousBon.montant_ignorer||0);
  if (!Number.isFinite(amount)||amount<0||!Number.isFinite(previousAmount)||amount>previousAmount+0.000001) return false;
  const capacity=new Map();
  for (const item of previousItems) {
    const identity=key(item),quantity=Number(item.quantite),price=Number(item.prix_unitaire);
    if (!identity||!Number.isFinite(quantity)||quantity<0||!Number.isFinite(price)||price<0) return false;
    if (!capacity.has(identity))capacity.set(identity,[]);
    capacity.get(identity).push({quantity,price});
  }
  const incoming=[...items].sort((a,b)=>Number(b.prix_unitaire)-Number(a.prix_unitaire));
  for (const item of incoming) {
    const identity=key(item),quantity=Number(item.quantite),price=Number(item.prix_unitaire);
    if (!identity||!Number.isFinite(quantity)||quantity<0||!Number.isFinite(price)||price<0) return false;
    let remaining=quantity;
    for (const old of capacity.get(identity)||[]) {
      if (old.price+0.000001<price)continue;
      const take=Math.min(remaining,old.quantity);old.quantity-=take;remaining-=take;
      if (remaining<=0.000001)break;
    }
    if (remaining>0.000001)return false;
  }
  return true;
}
