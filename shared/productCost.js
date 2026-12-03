// Repair only incoherent costs. Keep a valid custom cost unchanged; never invent
// an extra margin when the recorded rate is missing or negative.
export function normalizePurchaseCost(purchase, cost, percentage = 0) {
  const pa=Number(purchase)||0;
  const current=Math.max(0,Number(cost)||0);
  const rate=Number.isFinite(Number(percentage)) ? Math.max(0,Number(percentage)) : 0;
  if(pa<=current+0.0000005 || pa<=0)return {cost:current,percentage:Number(percentage)||0,repaired:false};
  const corrected=Number((pa*(1+rate/100)).toFixed(6));
  if(!Number.isFinite(corrected)||corrected>=1e12)throw new Error('Coût de revient hors limites.');
  return {cost:corrected,percentage:rate,repaired:true};
}
