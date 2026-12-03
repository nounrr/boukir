const enabled = (value: unknown) => value === true || value === 1 || value === '1' || value === 'true';

export function selectRequiredBonVariant(product: any, selectedVariant: any = null, catalogProduct: any = product) {
  const variants = Array.isArray(catalogProduct?.variants) ? catalogProduct.variants : [];
  if (selectedVariant || product?.variant_id) {
    return { product, variant: selectedVariant || variants.find((variant: any) => String(variant.id) === String(product.variant_id)) || null, automatic: false };
  }
  const required = enabled(catalogProduct?.isObligatoireVariant ?? catalogProduct?.is_obligatoire_variant);
  const variant = required ? variants.find((entry: any) => entry?.id && !enabled(entry.is_deleted)) : null;
  if (!variant) return { product, variant: null, automatic: false };

  const selected = { ...catalogProduct, ...product };
  for (const field of ['prix_achat', 'cout_revient', 'prix_gros', 'prix_vente', 'prix_vente_2']) {
    if (variant[field] != null) selected[field] = variant[field];
  }
  return {
    product: {
      ...selected, variant_id: variant.id, variant_name: variant.variant_name,
      variant_image_url: variant.image_url || '',
      snapshot_id: null, _isMerged: false, _mergedSnapshots: undefined,
      snapshot_quantite: null,
    },
    variant, automatic: true,
  };
}
