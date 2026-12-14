export function assertCommercialCancellation(user, bon, statut, type) {
  if (user?.role !== 'Commercial') return;
  const own = type === 'Sortie'
    ? Number(bon?.is_commercial) === 1 && Number(bon?.commercial_id) === Number(user.id)
    : Number(bon?.created_by) === Number(user.id);
  const fail = (message, statusCode = 403) => { throw Object.assign(new Error(message), { statusCode, status: statusCode }); };
  if (user.type_compte != null || !own) fail('Bon commercial introuvable.', 404);
  if (statut !== 'Annulé') fail('Le commercial peut uniquement annuler son bon non validé.');
  if (!['Brouillon', 'En attente', 'Annulé'].includes(bon.statut)) fail('Un bon validé ou clôturé ne peut plus être annulé par le commercial.');
}
