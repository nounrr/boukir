export const chargeFlag = value => value === true || Number(value) === 1;

export function chargePaymentState(total, paid) {
  const totalCents = Math.round(Number(total) * 100);
  const paidCents = Math.round(Number(paid) * 100);
  if (!Number.isFinite(totalCents) || !Number.isFinite(paidCents) || totalCents < 0 || paidCents < 0 || paidCents > totalCents) {
    throw Object.assign(new Error('Le total de la charge ne peut pas être inférieur aux paiements enregistrés.'), { statusCode: 400 });
  }
  return { montant_paye: paidCents / 100, reste: (totalCents - paidCents) / 100, non_paye: Number(paidCents < totalCents) };
}

export async function syncChargePayments(connection, id, total) {
  const [[row]] = await connection.execute('SELECT COALESCE(SUM(montant), 0) AS paid FROM paiement_charge_nonpaye WHERE bon_charge_id = ?', [id]);
  const state = chargePaymentState(total, row.paid);
  await connection.execute('UPDATE bons_charge SET montant_paye = ?, reste = ?, non_paye = ?, updated_at = NOW() WHERE id = ?', [state.montant_paye, state.reste, state.non_paye, id]);
  return { id, ...state };
}
