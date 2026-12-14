export interface CommercialBonLabelInput {
  type?: string;
  numero?: string;
  is_commercial?: boolean | number | string;
  created_by_role?: string | null;
}
export function getCommercialBonLabel(bon?: CommercialBonLabelInput | null): string;
export function getBonTypeLabel(bon?: CommercialBonLabelInput | null, fallback?: string): string;
