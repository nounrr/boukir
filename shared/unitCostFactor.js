// Cost of one selected unit = base cost × this factor (1 pakiya of 100 = 100 × the cost of one piece,
// 1 m² of a 350 m² roll = cost of the roll / 350). The base unit counts as 1. Every other unit uses its
// conversion factor, whether its selling price is automatic (facteur_isNormal = 1) or manual (0):
// facteur_isNormal only says how the PRICE is set, never the size of the unit. Stock and statistics
// already convert this way.
export function unitCostFactor(unit) {
  if (!unit) return 1;
  if (unit.is_default === true || Number(unit.is_default) === 1) return 1;
  const factor = Number(unit.conversion_factor);
  return Number.isFinite(factor) && factor > 0 ? factor : 1;
}
