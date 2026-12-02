export function isOnlyBonReduction(options: {
  previousBon: {id?: unknown;client_id?: unknown;statut?: unknown;montant_total?: unknown;montant_ignorer?: unknown} | null | undefined;
  clientId: unknown;amount: number;previousItems: unknown;items: unknown;status?: unknown;
}): boolean;
