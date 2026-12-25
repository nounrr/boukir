import ProductDetailedStats from './stats/ProductDetailedStats';
import { calculateSalePrice3 } from '../../../shared/salePrice3.js';
import { productCostBelowPurchase, productWholesalePercentageSchema, productCostPercentage, snapshotCostWasEdited } from '../utils/productCostRule';
import { normalizePurchaseCost } from '../../../shared/productCost.js';
import { resolveVariantPrices } from '../../../shared/variantPrices.js';
import { bulkSnapshotPrices, serializeSnapshotPriceValue } from '../utils/bulkSnapshotPrices';
import { isInternalPriceField } from '../utils/internalPrices';
import { useCanViewInternalPrices } from '../hooks/useCanViewInternalPrices';
import React, { useState, useEffect, useMemo } from 'react';
import { useSelector } from 'react-redux';
import type { RootState } from '../store';
import type { Product, ProductVariant, ProductUnit } from '../types';
import { useFormik, FieldArray, FormikProvider } from 'formik';
import * as Yup from 'yup';
import { Plus, Trash2, X, ChevronDown, ChevronRight, Package, Tag, Coins, Percent, Languages, Image as ImageIcon, History, ChevronsDownUp, ChevronsUpDown, AlertCircle, Sparkles } from 'lucide-react';
// Switch to backend mutations
import { useCreateProductMutation, useUpdateProductMutation, useGetProductQuery, useUpdateSnapshotsMutation, useEnrichProductDraftMutation, useAdjustProductStockMutation } from '../store/api/productsApi';
import { unitCostFactor } from '../../../shared/unitCostFactor.js';
import { applyStockChanges, confirmStockChanges, describeStockFailures, roundStock, shownStock, type StockChange } from '../utils/productStockEdit';
import { useGetCategoriesQuery } from '../store/api/categoriesApi';
import { useGetBrandsQuery } from '../store/api/brandsApi';
import { showError, showSuccess, showConfirmation } from '../utils/notifications';
import { toBackendUrl } from '../utils/url';
import { CategoryTreeSelect } from './CategoryTreeSelect';
import { getVariantColor } from '../utils/variant-color';

// Prix commercial 1 et 2 abandonnés : les bons commerciaux sont au PV / PV2 normaux, et la page Stock
// affiche Prix base (achat + 8 %) et Prix gros commercial (achat + 18 %), calculés automatiquement.
const SHOW_COMMERCIAL_PRICE_INPUTS = false;


const HISTORY_COST_WHOLESALE_FIELDS = new Set(['cout_revient', 'cout_revient_pourcentage', 'prix_gros', 'prix_gros_pourcentage']);
const VARIANT_SUGGESTIONS: Record<string, string[]> = {
  Couleur: ['Rouge', 'Bleu', 'Vert', 'Jaune', 'Noir', 'Blanc', 'Gris', 'Orange', 'Violet', 'Rose', 'Marron', 'Beige', 'Argent', 'Or'],
  Taille: ['XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL', '4XL', '36', '38', '40', '42', '44', '46', '48'],
  Poids: ['1kg', '2kg', '5kg', '10kg', '25kg', '50kg', '100g', '250g', '500g'],
  Unité: ['Pièce', 'Boîte', 'Carton', 'Paquet', 'Palette', 'Lot', 'Sac', 'Bidon'],
  Autre: []
};

// Titled block used to group fields inside a variant card
const VariantSection: React.FC<{ icon: React.ReactNode; title: string; right?: React.ReactNode; children: React.ReactNode }> = ({ icon, title, right, children }) => (
  <section className="rounded-lg border border-gray-200 bg-gray-50/40 p-3">
    <div className="mb-2.5 flex items-center justify-between gap-2">
      <h5 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-gray-500">
        {icon}
        {title}
      </h5>
      {right}
    </div>
    {children}
  </section>
);

// Helper to parse numbers with either ',' or '.'
const toNum = (v: any) => {
  if (v === null || v === undefined || v === '') return 0;
  if (typeof v === 'number') return v;
  const s = String(v).replace(',', '.');
  const n = parseFloat(s);
  return isNaN(n) ? 0 : n;
};

const toNonNegativeNum = (v: any) => Math.max(0, toNum(v));

const normalizeNumericInput = (
  originalValue: unknown,
  emptyValue: undefined | null = undefined,
) => {
  if (originalValue === '' || originalValue === undefined) return emptyValue;
  if (originalValue === null) return emptyValue;
  if (typeof originalValue === 'number') return Number.isFinite(originalValue) ? originalValue : NaN;

  const normalized = String(originalValue).trim().replace(',', '.');
  if (!normalized) return emptyValue;

  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : NaN;
};

const numberTransform = (emptyValue: undefined | null = undefined) => (
  _value: unknown,
  originalValue: unknown,
) => normalizeNumericInput(originalValue, emptyValue);

const asStringError = (err: unknown): string | null => {
  return typeof err === 'string' ? err : null;
};

const hasNestedErrors = (value: unknown): boolean => {
  if (!value) return false;
  if (typeof value === 'string') return value.trim().length > 0;
  if (Array.isArray(value)) return value.some(hasNestedErrors);
  if (typeof value === 'object') return Object.values(value as Record<string, unknown>).some(hasNestedErrors);
  return false;
};

const buildTouchedFromErrors = (value: unknown): any => {
  if (!value) return true;
  if (typeof value === 'string') return true;
  if (Array.isArray(value)) return value.map((entry) => buildTouchedFromErrors(entry));
  if (typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, nested]) => [key, buildTouchedFromErrors(nested)])
    );
  }
  return true;
};

type FormError = { path: string | null; message: string };

const flattenErrorMessages = (value: unknown, path = ''): FormError[] => {
  if (!value) return [];
  if (typeof value === 'string') return [{ path: path || null, message: value }];
  if (Array.isArray(value)) return value.flatMap((entry, index) => flattenErrorMessages(entry, `${path}[${index}]`));
  if (typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>).flatMap(([key, nested]) => {
      const nextPath = path ? `${path}.${key}` : key;
      return flattenErrorMessages(nested, nextPath);
    });
  }
  return [];
};

// Schema de validation (tous champs optionnels, qte >= 0)
const validationSchema = Yup.object({
  designation: Yup.string().optional(),
  reference_2: Yup.string().max(255, 'La Réf 2 ne peut pas dépasser 255 caractères').optional(),
  categorie_id: Yup.number().transform(numberTransform()).optional(),
  brand_id: Yup.number().transform(numberTransform(null)).nullable().optional(),
  // May start negative (stock shown as in the table); a typed change is checked on submit.
  quantite: Yup.number().transform(numberTransform()).typeError('Entrez un nombre').optional(),
  kg: Yup.number().transform(numberTransform()).min(0, 'Le poids ne peut pas être négatif').optional(),
  prix_achat: Yup.number().transform(numberTransform()).min(0, 'Le prix ne peut pas être négatif').optional(),
  cout_revient_pourcentage: Yup.number().transform(numberTransform()).min(0, 'Le pourcentage ne peut pas être négatif').optional(),
  prix_gros_pourcentage: productWholesalePercentageSchema.transform(numberTransform()).optional(),
  prix_vente_pourcentage: Yup.number().transform(numberTransform()).min(0, 'Le pourcentage ne peut pas être négatif').optional(),
  remise_client: Yup.number().transform(numberTransform()).min(0, 'La remise ne peut pas être négative').optional(),
  remise_artisan: Yup.number().transform(numberTransform()).min(0, 'La remise ne peut pas être négative').optional(),
  remise_promoteur: Yup.number().transform(numberTransform()).min(0, 'La remise ne peut pas être négative').optional(),
  pourcentage_promo: Yup.number().transform(numberTransform()).min(0, 'Le pourcentage promo ne peut pas être négatif').optional(),
  est_service: Yup.boolean(),
  rappel_non_calcule: Yup.boolean(),
  non_stockable: Yup.boolean(),
  ecom_published: Yup.boolean().optional(),
  stock_partage_ecom: Yup.boolean().optional(),
  stock_partage_ecom_qty: Yup.number()
    .transform(numberTransform())
    .min(0, 'La quantité partagée ne peut pas être négative')
    .optional()
    .test(
      'not-greater-than-quantite',
      'La quantité partagée ne peut pas dépasser la quantité totale',
      function (value) {
        const parent: any = this.parent || {};
        const shouldValidate = !!(parent.stock_partage_ecom || parent.ecom_published);
        if (!shouldValidate) return true; // only enforce when share/publish active
        const qte = (!!parent.est_service || !!parent.non_stockable) ? 0 : toNum(parent.quantite);
        const v = Number(value || 0);
        return v <= qte;
      }
    ),
  variants: Yup.array().of(
    Yup.object({
      variant_name: Yup.string().required('Nom requis'),
      variant_name_ar: Yup.string().nullable().optional(),
      variant_name_en: Yup.string().nullable().optional(),
      variant_name_zh: Yup.string().nullable().optional(),
      color_name: Yup.string().max(100, 'Le nom de couleur ne peut pas dépasser 100 caractères').nullable().optional(),
      variant_type: Yup.string().required('Type requis'),
      reference: Yup.string().optional(),
      prix_achat: Yup.number().transform(numberTransform()).typeError('Prix achat requis').min(0).required('Prix achat requis'),
      cout_revient: Yup.number().transform(numberTransform()).min(0).optional(),
      cout_revient_pourcentage: Yup.number().transform(numberTransform()).min(0).optional(),
      prix_gros: Yup.number().transform(numberTransform()).min(0).optional(),
      prix_gros_pourcentage: productWholesalePercentageSchema.transform(numberTransform()).optional(),
      prix_vente_pourcentage: Yup.number().transform(numberTransform()).min(0, 'Le pourcentage de vente ne peut pas être négatif').optional(),
      prix_vente: Yup.number().transform(numberTransform()).typeError('Prix vente requis').min(0).required('Prix vente requis'),
      prix_vente_2: Yup.number().transform(numberTransform()).min(0).optional(),
      stock_quantity: Yup.number().transform(numberTransform()).typeError('Quantité requise').required('Quantité requise'),
      remise_client: Yup.number().transform(numberTransform()).min(0, 'La remise ne peut pas être négative').optional(),
      remise_artisan: Yup.number().transform(numberTransform()).min(0, 'La remise ne peut pas être négative').optional(),
      remise_promoteur: Yup.number().transform(numberTransform()).min(0, 'La remise ne peut pas être négative').optional(),
    })
  ).optional(),
  units: Yup.array().of(
    Yup.object({
      unit_name: Yup.string().required('Nom requis'),
      conversion_factor: Yup.number().transform(numberTransform()).typeError('Facteur requis').min(1e-12, 'Facteur > 0').required('Facteur requis'),
      prix_vente: Yup.number()
        .nullable()
        .transform(numberTransform(null))
        .min(0, 'Prix vente >= 0')
        .optional(),
      prix_vente_2: Yup.number().nullable().transform(numberTransform(null)).min(0, 'Prix vente 2 >= 0').optional(),
      facteur_isNormal: Yup.number().transform(numberTransform()).oneOf([0, 1]).optional(),
      is_default: Yup.boolean().optional(),
    })
  ).optional(),
});

interface ProductFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  onProductAdded?: (product: Product) => void;
  onProductUpdated?: (product: Product) => void;
  editingProduct?: Product | null;
  defaultNonStockable?: boolean;
}

const ProductFormModal: React.FC<ProductFormModalProps> = ({
  isOpen,
  onClose,
  onProductAdded,
  onProductUpdated,
  editingProduct = null,
  defaultNonStockable = false,
}) => {
  const { data: categories = [] } = useGetCategoriesQuery();
  const { data: brands = [] } = useGetBrandsQuery();
  // When editing, fetch full product to include variant galleries
  const { data: fullProduct, refetch: refetchFullProduct } = useGetProductQuery((editingProduct as any)?.id as number, {
    skip: !editingProduct?.id,
  });
  const authToken = useSelector((s: RootState) => (s as any)?.auth?.token);
  const currentUserRole = useSelector((s: RootState) => (s as any)?.auth?.user?.role);
  const currentUserHistoryPriceFlag = useSelector((s: RootState) => (s as any)?.auth?.user?.acces_modif_prix_historique_achat);
  const canEditCoutRevient = currentUserRole === 'PDG';
  // Same roles as the server's stock correction (/products/:id/stock-adjustment).
  const canAdjustStock = currentUserRole === 'PDG' || currentUserRole === 'ManagerPlus';
  const [adjustProductStock] = useAdjustProductStockMutation();
  // Unit in which the product's stock is typed: 'base' or 'id:<product_units.id>'.
  const [qtyUnitKey, setQtyUnitKey] = useState('base');
  useEffect(() => { setQtyUnitKey('base'); }, [(editingProduct as any)?.id]);
  const showInternalPrices = useCanViewInternalPrices();
  // Historique d'achat : coût de revient et prix gros modifiables par le PDG
  // ou par un employé autorisé (autorisations par page).
  const canEditHistoryCostWholesale = currentUserRole === 'PDG'
    || (showInternalPrices && (currentUserHistoryPriceFlag === true || currentUserHistoryPriceFlag === 1));
  const isHistoryCostWholesaleField = (field: string) => HISTORY_COST_WHOLESALE_FIELDS.has(field);

  const [createProduct] = useCreateProductMutation();
  const [enrichProductDraft, { isLoading: isEnrichingDraft }] = useEnrichProductDraftMutation();
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiSourceUrl, setAiSourceUrl] = useState<string | null>(null);
  const [aiSuggestedPv1, setAiSuggestedPv1] = useState<number | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const lastEnrichedKey = React.useRef('');
  const enrichmentPromiseRef = React.useRef<Promise<boolean> | null>(null);
  const [submitAfterEnrichment, setSubmitAfterEnrichment] = useState(false);
  const [updateProductMutation] = useUpdateProductMutation();
  const [updateSnapshots] = useUpdateSnapshotsMutation();

  // Editable snapshot state: keyed by snapshot id
  const [snapshotEdits, setSnapshotEdits] = useState<Record<number, any>>({});
  const [expandedSnapshots, setExpandedSnapshots] = useState<Set<number>>(new Set());
  const [savingSnapshots, setSavingSnapshots] = useState(false);
  const [bulkSnapshotSalePrice, setBulkSnapshotSalePrice] = useState('');
  const [bulkSnapshotSalePrice2, setBulkSnapshotSalePrice2] = useState('');
  const [submitErrorMessages, setSubmitErrorMessages] = useState<FormError[]>([]);
  const modalScrollRef = React.useRef<HTMLDivElement>(null);

  const toggleSnapshotExpanded = (id: number) => {
    setExpandedSnapshots(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const getSnapshotEditValue = (snap: any, field: string) => {
    const edit = snapshotEdits[snap.id];
    if (field === 'prix_vente_3') return calculateSalePrice3(edit?.prix_vente_2 ?? snap.prix_vente_2 ?? 0);
    if (edit && edit[field] !== undefined) return edit[field];
    return snap[field] ?? '';
  };

  const setSnapshotEditField = (snapId: number, field: string, value: string) => {
    setSnapshotEdits(prev => ({
      ...prev,
      [snapId]: { ...(prev[snapId] || {}), [field]: value }
    }));
  };

  // Bidirectional price↔percentage sync for snapshot fields
  const pricePctPairs: Record<string, string> = {
    cout_revient: 'cout_revient_pourcentage',
    cout_revient_pourcentage: 'cout_revient',
    prix_gros: 'prix_gros_pourcentage',
    prix_gros_pourcentage: 'prix_gros',
    prix_vente: 'prix_vente_pourcentage',
    prix_vente_pourcentage: 'prix_vente',
  };

  const handleSnapshotFieldChange = (snap: any, field: string, rawValue: string) => {
    if (!canEditHistoryCostWholesale && isHistoryCostWholesaleField(field)) return;
    const normalizedRaw = String(rawValue ?? '').trim();
    if (normalizedRaw !== '' && !(field === 'quantite' ? isSignedDecimalLike(normalizedRaw) : isDecimalLike(normalizedRaw))) return;
    const val = parseFloat(String(rawValue).replace(',', '.')) || 0;
    const prixAchat = parseFloat(String(
      snapshotEdits[snap.id]?.prix_achat !== undefined ? snapshotEdits[snap.id].prix_achat : snap.prix_achat
    ).replace(',', '.')) || 0;

    const updates: Record<string, string> = { [field]: rawValue };

    const linkedField = pricePctPairs[field];

    if (field === 'prix_achat' && prixAchat !== val) {
      // prix_achat changed:
      // - prix_vente stays fixed, only its percentage changes
      // - cout_revient and prix_gros keep their percentages, so their prices change
      const newPa = val;
      if (newPa > 0) {
        const fixedSellingPrice = parseFloat(String(
          snapshotEdits[snap.id]?.prix_vente !== undefined ? snapshotEdits[snap.id].prix_vente : snap.prix_vente
        ).replace(',', '.')) || 0;
        updates.prix_vente_pourcentage = String(parseFloat(((fixedSellingPrice / newPa - 1) * 100).toFixed(2)));

        (canEditHistoryCostWholesale ? ['cout_revient', 'prix_gros'] : []).forEach((priceKey) => {
          const pctKey = priceKey + '_pourcentage';
          const curPct = parseFloat(String(
            snapshotEdits[snap.id]?.[pctKey] !== undefined ? snapshotEdits[snap.id][pctKey] : snap[pctKey]
          ).replace(',', '.')) || 0;
          const newPrice = parseFloat((newPa * (1 + curPct / 100)).toFixed(2));
          updates[priceKey] = String(newPrice);
        });
      }
    } else if (linkedField && field.includes('pourcentage')) {
      // percentage changed → compute price = prix_achat * (1 + pct/100)
      if (prixAchat > 0) {
        const newPrice = parseFloat((prixAchat * (1 + val / 100)).toFixed(2));
        updates[linkedField] = String(newPrice);
      }
    } else if (linkedField && !field.includes('pourcentage')) {
      // price changed → compute percentage = ((price / prix_achat) - 1) * 100
      if (prixAchat > 0) {
        const newPct = parseFloat(((val / prixAchat - 1) * 100).toFixed(2));
        updates[linkedField] = String(newPct);
      }
    }

    setSnapshotEdits(prev => ({
      ...prev,
      [snap.id]: { ...(prev[snap.id] || {}), ...updates }
    }));
  };

  const hasSnapshotChanges = Object.keys(snapshotEdits).length > 0;

  const handleSaveSnapshots = async () => {
    const entries = Object.entries(snapshotEdits);
    if (entries.length === 0) return;
    setSavingSnapshots(true);
    try {
      const snapshots = entries.map(([idStr, edits]) => {
        const obj: any = { id: Number(idStr) };
        for (const [k, v] of Object.entries(edits as Record<string, string>)) {
          obj[k] = serializeSnapshotPriceValue(k, v);
        }
        return obj;
      });
      await updateSnapshots({ snapshots }).unwrap();
      showSuccess(`${snapshots.length} snapshot(s) mis à jour`);
      setSnapshotEdits({});
      if (editingProduct?.id) {
        await refetchFullProduct();
      }
    } catch (e: any) {
      console.error('Snapshot save failed', e);
      showError(e?.data?.message || 'Erreur lors de la mise à jour des snapshots');
    } finally {
      setSavingSnapshots(false);
    }
  };

  const applySalePriceToVisibleSnapshots = () => {
    const price = Number(String(bulkSnapshotSalePrice).replace(',', '.'));
    if (!Number.isFinite(price) || price < 0 || !Array.isArray(productSnapshotRows)) return;

    const updates: Record<number, any> = {};
    productSnapshotRows.forEach((snapshot: any) => {
      const purchasePrice = Number(String(
        snapshotEdits[snapshot.id]?.prix_achat ?? snapshot.prix_achat ?? 0
      ).replace(',', '.')) || 0;
      updates[snapshot.id] = {
        ...(snapshotEdits[snapshot.id] || {}),
        prix_vente: String(price),
        prix_vente_pourcentage: String(
          purchasePrice > 0 ? Number((((price / purchasePrice) - 1) * 100).toFixed(2)) : 0
        ),
      };
    });
    setSnapshotEdits((previous) => ({ ...previous, ...updates }));
  };

  const applySalePrice2ToVisibleSnapshots = (rawPrice: string = bulkSnapshotSalePrice2) => {
    const price = Number(String(rawPrice).replace(',', '.'));
    if (!Number.isFinite(price) || price < 0 || !Array.isArray(productSnapshotRows)) return;

    const updates: Record<number, any> = {};
    productSnapshotRows.forEach((snapshot: any) => {
      updates[snapshot.id] = {
        ...(snapshotEdits[snapshot.id] || {}),
        prix_vente_2: String(price),
      };
    });
    setSnapshotEdits((previous) => ({ ...previous, ...updates }));
  };
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [deleteMainImage, setDeleteMainImage] = useState(false);
  const [galleryFiles, setGalleryFiles] = useState<File[]>([]);
  const [deletedGalleryIds, setDeletedGalleryIds] = useState<number[]>([]);
  const [variantMainImages, setVariantMainImages] = useState<Record<number, File>>({});
  const [variantDeleteMainImageMap, setVariantDeleteMainImageMap] = useState<Record<number, boolean>>({});
  const [variantGalleryFilesMap, setVariantGalleryFilesMap] = useState<Record<number, File[]>>({});
  const [variantDeletedGalleryIdsMap, setVariantDeletedGalleryIdsMap] = useState<Record<number, number[]>>({});
  const [variantUseProductRemise, setVariantUseProductRemise] = useState<Record<number, boolean>>({});
  // Variant cards: existing variants start collapsed, new ones open; explicit toggles override.
  const [variantOpenOverrides, setVariantOpenOverrides] = useState<Record<string, boolean>>({});
  const getVariantCardKey = (variant: any, index: number) => (variant?.id ? `id-${variant.id}` : `new-${index}`);

  const describeFormError = ({ path, message }: FormError) => {
    const readableMessage = path && message.startsWith(`${path} `)
      ? message.slice(path.length + 1)
      : message;
    const variantMatch = path?.match(/^variants\[(\d+)\](?:\.(.+))?$/);
    if (variantMatch) {
      const index = Number(variantMatch[1]);
      const variant = formik.values.variants?.[index];
      const name = String(variant?.variant_name || '').trim() || `Variante ${index + 1}`;
      const fields: Record<string, string> = {
        prix_vente_pourcentage: '% vente', prix_vente: 'Prix vente', prix_achat: 'Prix achat',
        stock_quantity: 'Quantité', variant_name: 'Nom', variant_type: 'Type',
      };
      return `Variante « ${name} » (n° ${index + 1})${variantMatch[2] ? ` — ${fields[variantMatch[2]] || variantMatch[2]}` : ''} : ${readableMessage}`;
    }
    return path ? `${path} : ${readableMessage}` : readableMessage;
  };

  const scrollToFormError = (path: string | null) => {
    if (!path) return;
    const variantMatch = path.match(/^variants\[(\d+)\]/);
    if (variantMatch) {
      const index = Number(variantMatch[1]);
      const variant = formik.values.variants?.[index];
      if (variant) {
        setVariantOpenOverrides((previous) => ({ ...previous, [getVariantCardKey(variant, index)]: true }));
      }
    }
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const container = modalScrollRef.current;
      const inputName = path.replace(/\[(\d+)\]/g, '.$1');
      const field = Array.from(container?.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('[name]') || [])
        .find((element) => element.name === path || element.name === inputName);
      const card = variantMatch
        ? container?.querySelector<HTMLElement>(`[data-variant-index="${Number(variantMatch[1])}"]`)
        : null;
      const target = field || card;
      target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      if (field && !field.disabled) field.focus({ preventScroll: true });
    }));
  };

  // Files for technical sheets
  // Long text technical sheets per language (no files)
  const [ficheFr, setFicheFr] = useState<string>('');
  const [ficheAr, setFicheAr] = useState<string>('');
  const [ficheEn, setFicheEn] = useState<string>('');
  const [ficheZh, setFicheZh] = useState<string>('');

  // Active language tab
  const [activeLang, setActiveLang] = useState<'fr' | 'ar' | 'en' | 'zh'>('fr');

  // Désactiver le scroll de la souris sur les inputs number
  useEffect(() => {
    const handleWheel = (e: WheelEvent) => {
      const target = e.target as HTMLElement;
      if (target.tagName === 'INPUT' && (target as HTMLInputElement).type === 'number') {
        e.preventDefault();
      }
    };
    
    document.addEventListener('wheel', handleWheel, { passive: false });
    return () => document.removeEventListener('wheel', handleWheel);
  }, []);

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    if (event.target.files && event.target.files[0]) {
      setSelectedFile(event.target.files[0]);
      setDeleteMainImage(false);
    }
  };

  const handleGalleryChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files || []);
    if (files.length) {
      setGalleryFiles((prev) => [...prev, ...files]);
    }
  };

  const removeNewGalleryFile = (index: number) => {
    setGalleryFiles((prev) => prev.filter((_, i) => i !== index));
  };

  const toggleDeleteExistingGallery = (id: number) => {
    setDeletedGalleryIds((prev) => (
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    ));
  };

  // Variant media handlers (for existing variants only)
  const onVariantMainImageChange = (variantId: number | undefined, e: React.ChangeEvent<HTMLInputElement>) => {
    if (!variantId) return;
    const file = e.target.files?.[0];
    if (file) {
      setVariantMainImages((prev) => ({ ...prev, [variantId]: file }));
      setVariantDeleteMainImageMap((prev) => ({ ...prev, [variantId]: false }));
    }
  };
  const onVariantGalleryChange = (variantId: number | undefined, e: React.ChangeEvent<HTMLInputElement>) => {
    if (!variantId) return;
    const files = Array.from(e.target.files || []);
    if (files.length) setVariantGalleryFilesMap((prev) => ({ ...prev, [variantId]: [...(prev[variantId] || []), ...files] }));
  };
  const removeNewVariantGalleryFile = (variantId: number, index: number) => {
    setVariantGalleryFilesMap((prev) => ({ ...prev, [variantId]: (prev[variantId] || []).filter((_, i) => i !== index) }));
  };
  const toggleDeleteExistingVariantGallery = (variantId: number, imageId: number) => {
    setVariantDeletedGalleryIdsMap((prev) => {
      const cur = prev[variantId] || [];
      return { ...prev, [variantId]: cur.includes(imageId) ? cur.filter((x) => x !== imageId) : [...cur, imageId] };
    });
  };

  const uploadVariantMedia = async (productId: number, variants: ProductVariant[]) => {
    const fetchOrThrow = async (url: string, options: RequestInit) => {
      const response = await fetch(url, options);
      if (response.ok) return response;
      let message = `Erreur HTTP ${response.status}`;
      try {
        const payload = await response.json();
        if (payload?.message) message = payload.message;
      } catch { }
      throw new Error(message);
    };

    for (const v of variants) {
      if (!v.id) continue;
      // main image
      if (variantMainImages[v.id]) {
        const fd = new FormData();
        fd.append('image', variantMainImages[v.id]);
        await fetchOrThrow(`/api/products/${productId}/variants/${v.id}/image`, {
          method: 'POST',
          headers: authToken ? { Authorization: `Bearer ${authToken}` } : {},
          body: fd,
        });
      } else if (variantDeleteMainImageMap[v.id]) {
        await fetchOrThrow(`/api/products/${productId}/variants/${v.id}/image`, {
          method: 'DELETE',
          headers: authToken ? { Authorization: `Bearer ${authToken}` } : {},
        });
      }
      // gallery
      const galleryFiles = variantGalleryFilesMap[v.id] || [];
      const deletedIds = variantDeletedGalleryIdsMap[v.id] || [];
      if (galleryFiles.length > 0 || deletedIds.length > 0) {
        const fdG = new FormData();
        for (const f of galleryFiles) fdG.append('gallery', f);
        if (deletedIds.length > 0) fdG.append('deleted_gallery_ids', JSON.stringify(deletedIds));
        await fetchOrThrow(`/api/products/${productId}/variants/${v.id}/gallery`, {
          method: 'PUT',
          headers: authToken ? { Authorization: `Bearer ${authToken}` } : {},
          body: fdG,
        });
      }
    }
  };

  

  const handleFicheTextChange = (value: string, lang: 'fr' | 'ar' | 'en' | 'zh' = 'fr') => {
    if (lang === 'fr') setFicheFr(value);
    else if (lang === 'ar') setFicheAr(value);
    else if (lang === 'en') setFicheEn(value);
    else if (lang === 'zh') setFicheZh(value);
  };

  // Helpers spécifiques à la saisie
  const normalizeDecimal = (s: string) => s.replace(/\s+/g, '').replace(',', '.');
  const isDecimalLike = (s: string) => /^[0-9]*[.,]?[0-9]*$/.test(s);
  const isSignedDecimalLike = (s: string) => /^-?[0-9]*[.,]?[0-9]*$/.test(s);
  const setNonNegativeFieldValue = (field: string, rawValue: string, emptyValue: string | number | null = 0) => {
    const value = String(rawValue ?? '').trim();
    if (value === '') {
      formik.setFieldValue(field, emptyValue);
      return true;
    }
    if (!isDecimalLike(value)) return false;
    formik.setFieldValue(field, value);
    return true;
  };

  // Stock fields keep their sign: a negative stock is shown as is, and a typed
  // negative value is refused on submit instead of silently becoming 0.
  const commitSignedFieldValue = (field: string, currentValue: any, emptyValue: string | number | null = 0) => {
    if (currentValue === '' || currentValue === null || currentValue === undefined) {
      formik.setFieldValue(field, emptyValue);
      return emptyValue;
    }
    const nextValue = toNum(currentValue);
    formik.setFieldValue(field, nextValue);
    return nextValue;
  };

  const commitNonNegativeFieldValue = (field: string, currentValue: any, emptyValue: string | number | null = 0) => {
    if (currentValue === '' || currentValue === null || currentValue === undefined) {
      formik.setFieldValue(field, emptyValue);
      return emptyValue;
    }
    const nextValue = Math.max(0, toNum(currentValue));
    formik.setFieldValue(field, nextValue);
    return nextValue;
  };

  // États pour les calculs dynamiques
  const [dynamicPrices, setDynamicPrices] = useState({
    cout_revient: 0,
    prix_gros: 0,
    prix_vente: 0,
  });

  // Valeurs brutes tapées par l'utilisateur pour ne pas casser la saisie de "." ou ","
  const [priceRaw, setPriceRaw] = useState({
    cout_revient: '',
    prix_gros: '',
    prix_vente: '',
  });

  // Track which price field is being actively edited to prevent useEffect from overwriting user input
  const priceEditingRef = React.useRef<string | null>(null);

  const calculatePrices = (prixAchat: number, coutPct: number, grosPct: number, ventePct: number) => {
    const round2 = (v: number) => Number(parseFloat((v || 0).toFixed(2)));
    return {
      cout_revient: Number((prixAchat * (1 + (coutPct || 0) / 100)).toFixed(6)),
      prix_gros: round2(prixAchat * (1 + (grosPct || 0) / 100)),
      prix_vente: round2(prixAchat * (1 + (ventePct || 0) / 100)),
    };
  };

  // Format number: round to 2 decimals but remove unnecessary trailing zeros (e.g. 12.00 -> "12")
  const formatNumber = (n: number) => {
    if (!isFinite(n)) return '0';
    return String(parseFloat((n || 0).toFixed(2)));
  };

  const initialValues = {
    designation: '',
    reference_2: '',
    designation_ar: '',
    designation_en: '',
    designation_zh: '',
    categorie_id: 0,
    category_ids: [] as number[],
    brand_id: undefined as number | undefined,
    quantite: 0,
    kg: undefined as number | undefined,
    prix_achat: 0,
    cout_revient_pourcentage: 2,
    prix_gros_pourcentage: 15,
    prix_vente_pourcentage: 25,
    prix_vente_2: 0,
    prix_commercial: '' as string | number,
    prix_commercial_2: '' as string | number,
    est_service: false,
    rappel_non_calcule: false,
    non_stockable: defaultNonStockable,
    remise_client: 0,
    remise_artisan: 0,
    remise_promoteur: 0,
    description: '',
    description_ar: '',
    description_en: '',
    description_zh: '',
    pourcentage_promo: 0,
    ecom_published: false,
    stock_partage_ecom: false,
    stock_partage_ecom_qty: 0,
    isObligatoireVariant: false,
    variants: [] as ProductVariant[],
    units: [] as ProductUnit[],
    base_unit: 'u',
    categorie_base: 'Maison' as any,
    created_by: 1, // À adapter selon le système d'authentification
  };

  const baseEdit = editingProduct ? { ...(editingProduct as any), ...((fullProduct as any) || {}) } : null;
  const productSnapshotRowsRaw = (baseEdit as any)?.snapshot_rows || null;
  // Filter out snapshots with quantity 0
  const productSnapshotRows = Array.isArray(productSnapshotRowsRaw)
    ? productSnapshotRowsRaw.filter((s: any) => Number(s.quantite || 0) !== 0)
    : productSnapshotRowsRaw;
  const hasProductSnapshots = !!(editingProduct && Array.isArray(productSnapshotRows) && productSnapshotRows.length > 0);

  // Reverse-compute percentages from actual stored prices so they are always in sync.
  // Formula: price = prix_achat * (1 + pct/100)  =>  pct = ((price / prix_achat) - 1) * 100
  const derivePct = (price: any, prixAchat: any, fallback: number): number => {
    const pa = Number(prixAchat) || 0;
    const p = Number(price);
    if (pa > 0 && Number.isFinite(p) && p > 0) return Number(((p / pa - 1) * 100).toFixed(4));
    return fallback;
  };

  const normalizedVariants = Array.isArray((baseEdit as any)?.variants)
    ? ((baseEdit as any).variants as any[]).map((variant: any) => {
        const prixAchat = toNonNegativeNum(variant?.prix_achat);
        const coherentCost=normalizePurchaseCost(prixAchat,variant?.cout_revient,variant?.cout_revient_pourcentage).cost;
        return {
          ...variant,
          variant_name: variant?.variant_name ?? '',
          variant_name_ar: variant?.variant_name_ar ?? '',
          variant_name_en: variant?.variant_name_en ?? '',
          variant_name_zh: variant?.variant_name_zh ?? '',
          color_name: variant?.variant_type === 'Couleur' ? (variant?.color_name ?? '') : '',
          variant_type: variant?.variant_type || 'Autre',
          reference: variant?.reference ?? '',
          prix_achat: prixAchat,
          cout_revient: coherentCost,
          cout_revient_pourcentage: productCostPercentage(prixAchat,coherentCost,toNonNegativeNum(variant?.cout_revient_pourcentage)),
          prix_gros: toNonNegativeNum(variant?.prix_gros),
          prix_gros_pourcentage: derivePct(variant?.prix_gros, prixAchat, toNonNegativeNum(variant?.prix_gros_pourcentage)),
          prix_vente: toNonNegativeNum(variant?.prix_vente),
          prix_vente_pourcentage: derivePct(variant?.prix_vente, prixAchat, toNonNegativeNum(variant?.prix_vente_pourcentage)),
          prix_vente_2: toNonNegativeNum(variant?.prix_vente_2 ?? 0),
          prix_commercial: variant?.prix_commercial ?? '',
          prix_commercial_2: variant?.prix_commercial_2 ?? '',
          stock_quantity: shownStock(variant, 'stock_quantity'),
          remise_client: toNonNegativeNum(variant?.remise_client ?? 0),
          remise_artisan: toNonNegativeNum(variant?.remise_artisan ?? 0),
          remise_promoteur: toNonNegativeNum(variant?.remise_promoteur ?? 0),
        };
      })
    : [];

  const normalizedUnits = Array.isArray((baseEdit as any)?.units)
    ? ((baseEdit as any).units as any[]).map((unit: any) => {
        const hasManualPrice = !(unit?.prix_vente === '' || unit?.prix_vente === null || unit?.prix_vente === undefined);
        return {
          ...unit,
          unit_name: unit?.unit_name ?? '',
          conversion_factor: toNum(unit?.conversion_factor) || 1,
          prix_vente: hasManualPrice ? toNum(unit?.prix_vente) : '',
          prix_vente_2: unit?.prix_vente_2 == null || unit.prix_vente_2 === '' ? '' : toNonNegativeNum(unit.prix_vente_2),
          facteur_isNormal: Number(unit?.facteur_isNormal ?? (hasManualPrice ? 0 : 1)) === 0 ? 0 : 1,
          is_default: Boolean(unit?.is_default),
        };
      })
    : [];

  // Stock edition (editing only): what the table shows, per product and variant.
  const originalVariantsById = new Map<number, any>(
    (Array.isArray((baseEdit as any)?.variants) ? (baseEdit as any).variants : [])
      .filter((variant: any) => Number(variant?.id) > 0)
      .map((variant: any) => [Number(variant.id), variant])
  );
  const editedHasVariants = !!editingProduct && originalVariantsById.size > 0;
  const qtyUnitOptions = [
    { key: 'base', label: String((baseEdit as any)?.base_unit || 'u'), factor: 1, unitId: null as number | null },
    ...((Array.isArray((baseEdit as any)?.units) ? (baseEdit as any).units : []) as any[])
      .filter((unit) => Number(unit?.id) > 0)
      .map((unit) => ({ key: `id:${unit.id}`, label: String(unit.unit_name || ''), factor: unitCostFactor(unit), unitId: Number(unit.id) as number | null })),
  ];
  const qtyUnit = qtyUnitOptions.find((option) => option.key === qtyUnitKey) || qtyUnitOptions[0];
  // A stock change goes through the stock correction first (lots + catalogue);
  // the product save then sends the catalogue quantity as it now is: unchanged,
  // or the corrected value, never the typed number overwriting the lots.
  const variantCatalogueStock = (variant: any, changes: StockChange[] = []) => {
    const original = originalVariantsById.get(Number(variant?.id));
    if (!editingProduct || !original) return toNonNegativeNum(variant?.stock_quantity);
    const change = changes.find((item) => item.variantId === Number(variant.id));
    return change ? change.after : Number(original.stock_quantity ?? 0);
  };
  const collectStockChanges = (values: any): StockChange[] => {
    if (!editingProduct || values.est_service || values.non_stockable) return [];
    const productId = Number((editingProduct as any).id);
    const changes: StockChange[] = [];
    if (!editedHasVariants) {
      const typed = roundStock(toNum(values.quantite));
      const before = shownStock(baseEdit, 'quantite');
      const after = roundStock(typed * qtyUnit.factor);
      if (Math.abs(after - before) > 1e-9) {
        changes.push({ productId, variantId: null, label: String(values.designation || (baseEdit as any)?.designation || `Produit ${productId}`),
          before, after, typed, unitId: qtyUnit.unitId, unitLabel: qtyUnit.label, factor: qtyUnit.factor });
      }
    }
    for (const variant of (Array.isArray(values.variants) ? values.variants : [])) {
      const original = originalVariantsById.get(Number(variant?.id));
      if (!original) continue;
      const before = shownStock(original, 'stock_quantity');
      const after = roundStock(toNum(variant.stock_quantity));
      if (Math.abs(after - before) > 1e-9) {
        changes.push({ productId, variantId: Number(variant.id), label: `${values.designation || ''} · ${variant.variant_name || 'Variante'}`.trim(),
          before, after, typed: after, unitId: null, unitLabel: String(values.base_unit || 'u'), factor: 1 });
      }
    }
    return changes;
  };

  const formik = useFormik({
    initialValues: baseEdit
      ? {
          ...baseEdit,
          category_ids: baseEdit.category_ids ?? (baseEdit.categories?.map((c: any) => Number(c.id)) ?? (baseEdit.categorie_id ? [Number(baseEdit.categorie_id)] : [])),
          reference_2: (baseEdit as any).reference_2 ?? '',
          designation_ar: (baseEdit as any).designation_ar ?? '',
          designation_en: (baseEdit as any).designation_en ?? '',
          designation_zh: (baseEdit as any).designation_zh ?? '',
          categorie_id: (baseEdit as any).categorie_id ?? ((baseEdit as any).categorie ? (baseEdit as any).categorie.id : 0),
          brand_id: (baseEdit as any).brand_id ?? ((baseEdit as any).brand ? (baseEdit as any).brand.id : undefined),
          quantite: shownStock(baseEdit, 'quantite'),
          kg: (baseEdit as any).kg == null || (baseEdit as any).kg === '' ? undefined : toNonNegativeNum((baseEdit as any).kg),
          prix_achat: toNonNegativeNum((baseEdit as any).prix_achat ?? 0),
          cout_revient_pourcentage: productCostPercentage(toNonNegativeNum((baseEdit as any).prix_achat),toNonNegativeNum((baseEdit as any).cout_revient),toNonNegativeNum((baseEdit as any).cout_revient_pourcentage ?? 2)),
          prix_gros_pourcentage: derivePct((baseEdit as any).prix_gros, (baseEdit as any).prix_achat, toNonNegativeNum((baseEdit as any).prix_gros_pourcentage ?? 10)),
          prix_vente_pourcentage: derivePct((baseEdit as any).prix_vente, (baseEdit as any).prix_achat, toNonNegativeNum((baseEdit as any).prix_vente_pourcentage ?? 25)),
          prix_vente_2: toNonNegativeNum((baseEdit as any).prix_vente_2 ?? 0),
          prix_commercial: (baseEdit as any).prix_commercial ?? '',
          prix_commercial_2: (baseEdit as any).prix_commercial_2 ?? '',
          est_service: (baseEdit as any).est_service ?? false,
          rappel_non_calcule: (baseEdit as any).rappel_non_calcule ?? false,
          non_stockable: (baseEdit as any).non_stockable ?? false,
          remise_client: toNonNegativeNum((baseEdit as any).remise_client ?? 0),
          remise_artisan: toNonNegativeNum((baseEdit as any).remise_artisan ?? 0),
          remise_promoteur: toNonNegativeNum((baseEdit as any).remise_promoteur ?? 0),
          description: (baseEdit as any).description ?? '',
          description_ar: (baseEdit as any).description_ar ?? '',
          description_en: (baseEdit as any).description_en ?? '',
          description_zh: (baseEdit as any).description_zh ?? '',
          pourcentage_promo: toNonNegativeNum((baseEdit as any).pourcentage_promo ?? 0),
          ecom_published: (baseEdit as any).ecom_published ?? false,
          stock_partage_ecom: (baseEdit as any).stock_partage_ecom ?? false,
          stock_partage_ecom_qty: toNonNegativeNum((baseEdit as any).stock_partage_ecom_qty ?? 0),
          isObligatoireVariant: (baseEdit as any).isObligatoireVariant ?? (baseEdit as any).is_obligatoire_variant ?? false,
          variants: normalizedVariants,
          units: normalizedUnits,
          base_unit: (baseEdit as any).base_unit ?? 'u',
          categorie_base: (baseEdit as any).categorie_base ?? 'Maison',
        }
      : initialValues,
    enableReinitialize: true,
    validationSchema,
    onSubmit: async (values) => {
      console.log('ProductFormModal submit handler called', { values });
      console.debug('Current formik errors before submit:', formik.errors);
      // Hard guard: prevent submission if shared qty exceeds total (even if button is force-enabled)
      const totalQtyGuard = (values.est_service || (values as any).non_stockable) ? 0 : toNum(values.quantite);
      const shareQtyGuard = toNonNegativeNum(values.stock_partage_ecom_qty);
      const mustValidateGuard = !!(values.stock_partage_ecom || values.ecom_published);
      if (mustValidateGuard && shareQtyGuard > totalQtyGuard) {
        formik.setFieldError('stock_partage_ecom_qty', 'La quantité partagée ne peut pas dépasser la quantité totale');
        return;
      }
      if (!editingProduct && !(values.est_service || (values as any).non_stockable) && toNum(values.quantite) < 0) {
        formik.setFieldError('quantite', 'La quantité ne peut pas être négative');
        showError('La quantité en stock ne peut pas être négative.', 'Quantité invalide');
        return;
      }
      const stockChanges = collectStockChanges(values);
      if (stockChanges.some((change) => change.after < 0)) {
        showError('Le nouveau stock ne peut pas être négatif. Entrez 0 ou plus.', 'Quantité invalide');
        return;
      }
      if (stockChanges.length && !canAdjustStock) {
        showError('Seuls le PDG et ManagerPlus peuvent modifier la quantité en stock. Remettez la quantité d’origine pour enregistrer les autres changements.', 'Modification du stock refusée');
        return;
      }
      if (stockChanges.length && !(await confirmStockChanges(stockChanges))) return;
      const prixAchatRaw = values.prix_achat;
      const hasPrixAchatInput = !(prixAchatRaw === null || prixAchatRaw === undefined || String(prixAchatRaw).trim() === '');
      const prixAchatNum = hasPrixAchatInput
        ? toNonNegativeNum(prixAchatRaw)
        : (editingProduct ? toNonNegativeNum((editingProduct as any).prix_achat) : 0);
      const kgNum = values.kg !== undefined && values.kg !== null && values.kg !== '' ? toNonNegativeNum(values.kg) : null;
      const crPctNum = toNonNegativeNum(values.cout_revient_pourcentage);
      const pgPctNum = Math.max(-100, toNum(values.prix_gros_pourcentage));
      const pvPctNum = toNonNegativeNum(values.prix_vente_pourcentage);
      const promoPctNum = toNonNegativeNum(values.pourcentage_promo);
      const qteNum = (values.est_service || (values as any).non_stockable) ? 0 : toNonNegativeNum(values.quantite);

      const computed = calculatePrices(prixAchatNum, crPctNum, pgPctNum, pvPctNum);
      const productPrixVenteNum = priceRaw.prix_vente !== ''
        ? toNonNegativeNum(priceRaw.prix_vente)
        : (Number(dynamicPrices.prix_vente) || computed.prix_vente);
      const prixVente2Num = toNonNegativeNum((values as any).prix_vente_2 ?? 0);
      if (currentUserRole === 'PDG') {
        const invalidTariff = [values, ...(Array.isArray(values.variants) ? values.variants : [])].some((row: any) => ['prix_commercial', 'prix_commercial_2'].some(field => row[field] != null && row[field] !== '' && (!Number.isFinite(Number(row[field])) || Number(row[field]) < 0)));
        if (invalidTariff) { showError('Les prix commerciaux doivent être positifs ou nuls.'); return; }
      }

      const unit0 = Array.isArray(values.units) ? values.units[0] : undefined;
      const lockVariantPrixVente =
        Array.isArray(values.units) &&
        values.units.length === 1 &&
        Number((unit0 as any)?.facteur_isNormal ?? 1) === 0;

      const lockedVariantPrixVente = (() => {
        if (!lockVariantPrixVente) return null;
        const pvRaw = (unit0 as any)?.prix_vente;
        const pvHas = !(pvRaw === '' || pvRaw === null || pvRaw === undefined);
        const pvUnit = pvHas ? toNum(pvRaw) : null;
        const conv = toNum((unit0 as any)?.conversion_factor ?? 1);
        const convVal = conv > 0 ? conv : 1;
        return pvUnit !== null ? pvUnit : (computed.prix_vente * convVal);
      })();

      const variantsNormalized = Array.isArray(values.variants)
        ? values.variants.map((v: any) => {
            if (!lockVariantPrixVente) return v;
            return {
              ...v,
              prix_vente_pourcentage: 0,
              prix_vente: Number(lockedVariantPrixVente ?? 0),
            } as any;
          })
        : values.variants;

      const variantsSanitized = Array.isArray(variantsNormalized)
        ? variantsNormalized.map((v: any) => {
            const variantType = v.variant_type || 'Autre';
            const colorName = String(v.color_name ?? '').trim().slice(0, 100);
            const variantPrices = resolveVariantPrices(v, {
              prix_achat: prixAchatNum, cout_revient_pourcentage: crPctNum, prix_gros_pourcentage: pgPctNum,
            }, { isService: values.est_service, existing: v.id ? v : null, canEditCost: canEditCoutRevient });
            return {
              id: v.id,
              variant_name: v.variant_name,
              variant_name_ar: v.variant_name_ar ?? null,
              variant_name_en: v.variant_name_en ?? null,
              variant_name_zh: v.variant_name_zh ?? null,
              color_name: variantType === 'Couleur' && colorName ? colorName : null,
              variant_type: variantType,
              reference: v.reference,
              ...variantPrices,
              prix_vente_pourcentage: toNonNegativeNum(v.prix_vente_pourcentage),
              prix_vente: toNonNegativeNum(v.prix_vente),
              prix_vente_2: toNonNegativeNum(v.prix_vente_2 ?? 0),
              stock_quantity: variantCatalogueStock(v, stockChanges),
              remise_client: toNonNegativeNum(v.remise_client ?? 0),
              remise_artisan: toNonNegativeNum(v.remise_artisan ?? 0),
              remise_promoteur: toNonNegativeNum(v.remise_promoteur ?? 0),
            };
          })
        : variantsNormalized;

      const productData: Partial<Product> = {
        ...values,
        prix_achat: prixAchatNum,
        kg: kgNum as any,
        cout_revient: computed.cout_revient,
        prix_gros: computed.prix_gros,
        prix_vente: productPrixVenteNum,
        prix_vente_2: prixVente2Num,
        cout_revient_pourcentage: crPctNum,
        prix_gros_pourcentage: pgPctNum,
        prix_vente_pourcentage: pvPctNum,
        quantite: qteNum,
        categorie_id: values.category_ids[0] || 0,
        category_ids: values.category_ids,
        brand_id: values.brand_id ? Number(values.brand_id) : null,
        ecom_published: values.ecom_published,
        stock_partage_ecom: values.stock_partage_ecom,
        stock_partage_ecom_qty: toNonNegativeNum(values.stock_partage_ecom_qty ?? 0),
        remise_client: toNonNegativeNum((values as any)?.remise_client ?? 0),
        remise_artisan: toNonNegativeNum((values as any)?.remise_artisan ?? 0),
        remise_promoteur: toNonNegativeNum((values as any)?.remise_promoteur ?? 0),
        variants: variantsSanitized as any,
        units: values.units,
        base_unit: values.base_unit,
        categorie_base: (values as any).categorie_base,
        isObligatoireVariant: Boolean((values as any).isObligatoireVariant) && Array.isArray(values.variants) && values.variants.length > 0,
      };

      try {
        if (editingProduct) {
          const formData = new FormData();
          formData.append('designation', productData.designation || '');
          formData.append('reference_2', String(productData.reference_2 ?? '').trim());
          formData.append('designation_ar', productData.designation_ar || '');
          formData.append('designation_en', productData.designation_en || '');
          formData.append('designation_zh', productData.designation_zh || '');
          formData.append('categorie_id', String(productData.categorie_id || 0));
          formData.append('category_ids', JSON.stringify(productData.category_ids || []));
          if (productData.brand_id) formData.append('brand_id', String(productData.brand_id));
          // Catalogue quantity as it is after the stock correction (applied below, first).
          const productStockChange = stockChanges.find((change) => change.variantId === null);
          formData.append('quantite', String(productStockChange ? productStockChange.after : Number((baseEdit as any)?.quantite ?? 0)));
          if (kgNum !== null && kgNum !== undefined) formData.append('kg', String(kgNum));
          // IMPORTANT: ne pas modifier prix_achat automatiquement.
          // Si l'utilisateur laisse le champ vide, on n'envoie pas prix_achat => le backend garde l'ancien prix.
          if (hasPrixAchatInput) {
            formData.append('prix_achat', String(prixAchatNum));
          }
          formData.append('cout_revient_pourcentage', String(crPctNum));
          if (currentUserRole === 'PDG') {
            formData.append('prix_gros_pourcentage', String(pgPctNum));
            formData.append('prix_commercial', String((values as any).prix_commercial ?? ''));
            formData.append('prix_commercial_2', String((values as any).prix_commercial_2 ?? ''));
          }
          formData.append('prix_vente_pourcentage', String(pvPctNum));
          formData.append('prix_vente', String(productPrixVenteNum));
          formData.append('prix_vente_2', String(prixVente2Num));
          formData.append('est_service', productData.est_service ? '1' : '0');
          formData.append('rappel_non_calcule', (productData as any).rappel_non_calcule ? '1' : '0');
          formData.append('non_stockable', (productData as any).non_stockable ? '1' : '0');
          formData.append('remise_client', String((productData as any).remise_client ?? 0));
          formData.append('remise_artisan', String((productData as any).remise_artisan ?? 0));
          formData.append('remise_promoteur', String((productData as any).remise_promoteur ?? 0));
          formData.append('description', productData.description || '');
          formData.append('description_ar', productData.description_ar || '');
          formData.append('description_en', productData.description_en || '');
          formData.append('description_zh', productData.description_zh || '');
          formData.append('pourcentage_promo', String(promoPctNum));
          formData.append('ecom_published', productData.ecom_published ? '1' : '0');
          formData.append('stock_partage_ecom', productData.stock_partage_ecom ? '1' : '0');
          formData.append('stock_partage_ecom_qty', String(productData.stock_partage_ecom_qty ?? 0));
          formData.append('is_obligatoire_variant', (productData as any).isObligatoireVariant ? '1' : '0');
          formData.append('updated_by', '1');
          formData.append('categorie_base', String((productData as any).categorie_base || 'Maison'));
          formData.append('has_variants', String(productData.variants && productData.variants.length > 0));
          formData.append('base_unit', productData.base_unit || 'u');

          if (Array.isArray(productData.variants)) {
            formData.append('variants', JSON.stringify(productData.variants?.map((variant: any) => {
              if (currentUserRole === 'PDG') return variant;
              return Object.fromEntries(Object.entries(variant).filter(([key]) => !['prix_gros', 'prix_gros_pourcentage', 'prix_commercial', 'prix_commercial_2'].includes(key)));
            })));
          }
          if (Array.isArray(productData.units)) {
            formData.append('units', JSON.stringify(productData.units));
          }

          if (selectedFile) {
            formData.append('image', selectedFile);
          }
          if (deleteMainImage && !selectedFile) {
            formData.append('delete_main_image', '1');
          }
          // New gallery files
          if (galleryFiles && galleryFiles.length > 0) {
            for (const f of galleryFiles) formData.append('gallery', f);
          }
          // Mark deletions for existing gallery
          if (deletedGalleryIds.length > 0) {
            formData.append('deleted_gallery_ids', JSON.stringify(deletedGalleryIds));
          }
          // Long text fiche fields
          formData.append('fiche_technique', ficheFr || '');
          formData.append('fiche_technique_ar', ficheAr || '');
          formData.append('fiche_technique_en', ficheEn || '');
          formData.append('fiche_technique_zh', ficheZh || '');

          // 1. Stock first (confirmed above): the lots and the catalogue move together.
          let stockSummary = '';
          if (stockChanges.length) {
            const outcome = await applyStockChanges(adjustProductStock as any, stockChanges);
            if (outcome.failed.length) {
              await refetchFullProduct();
              const doneText = outcome.done.length
                ? `
Modifié quand même : ${outcome.done.map(({ change }) => change.label).join(', ')}.`
                : '';
              await showError(
                `Rien d'autre n'a été enregistré. Stock non modifié :
${describeStockFailures(outcome.failed)}${doneText}`,
                'Stock non modifié'
              );
              return;
            }
            stockSummary = outcome.done.map(({ change, avant, apres }) =>
              `${roundStock(avant / change.factor)} → ${roundStock(apres / change.factor)} ${change.unitLabel}`).join(', ');
          }

          // 2. The rest of the product.
          let res: any;
          try {
            res = await updateProductMutation({ id: editingProduct.id, data: formData } as any).unwrap();
          } catch (saveError: any) {
            if (stockSummary) {
              await refetchFullProduct();
              await showError(
                `Le stock a bien été modifié (${stockSummary}), mais les autres changements du produit n'ont pas été enregistrés : ${saveError?.data?.message || saveError?.message || 'erreur inconnue'}`,
                'Produit non enregistré'
              );
              return;
            }
            throw saveError;
          }
          let updatedProduct = res;

          // Upload per-variant media if any
          if (res && (res as any).id && Array.isArray((res as any).variants)) {
            await uploadVariantMedia((res as any).id, (res as any).variants);
            const refreshed = await refetchFullProduct();
            if (refreshed.data) updatedProduct = refreshed.data;
          }

          // Also save snapshot edits if any
          if (Object.keys(snapshotEdits).length > 0) {
            try {
              const snapshotEntries = Object.entries(snapshotEdits);
              const snapshots = snapshotEntries.map(([idStr, edits]) => {
                const obj: any = { id: Number(idStr) };
                for (const [k, v] of Object.entries(edits as Record<string, string>)) {
                  obj[k] = serializeSnapshotPriceValue(k, v);
                }
                return obj;
              });
              await updateSnapshots({ snapshots }).unwrap();
              setSnapshotEdits({});
            } catch (e: any) {
              console.error('Snapshot save failed during product update', e);
              await showError(`Le produit est enregistré, mais pas les prix de l'historique d'achat : ${e?.data?.message || 'erreur inconnue'}`, 'Historique non enregistré');
            }
          }

          if (stockSummary) {
            const refreshed = await refetchFullProduct();
            if (refreshed.data) updatedProduct = refreshed.data;
            showSuccess(`Produit mis à jour · stock ${stockSummary}`);
          } else {
            showSuccess('Produit mis à jour avec succès !');
          }
          if (onProductUpdated) onProductUpdated(updatedProduct);
        } else {
          const formData = new FormData();
          formData.append('designation', productData.designation || '');
          formData.append('reference_2', String(productData.reference_2 ?? '').trim());
          formData.append('designation_ar', productData.designation_ar || '');
          formData.append('designation_en', productData.designation_en || '');
          formData.append('designation_zh', productData.designation_zh || '');
          formData.append('categorie_id', String(productData.categorie_id || 0));
          formData.append('category_ids', JSON.stringify(productData.category_ids || []));
          if (productData.brand_id) formData.append('brand_id', String(productData.brand_id));
          formData.append('quantite', String(qteNum));
          if (kgNum !== null && kgNum !== undefined) formData.append('kg', String(kgNum));
          formData.append('prix_achat', String(prixAchatNum));
          formData.append('cout_revient_pourcentage', String(crPctNum));
          if (currentUserRole === 'PDG') {
            formData.append('prix_gros_pourcentage', String(pgPctNum));
            formData.append('prix_commercial', String((values as any).prix_commercial ?? ''));
            formData.append('prix_commercial_2', String((values as any).prix_commercial_2 ?? ''));
          }
          formData.append('prix_vente_pourcentage', String(pvPctNum));
          formData.append('prix_vente', String(productPrixVenteNum));
          formData.append('prix_vente_2', String(prixVente2Num));
          formData.append('est_service', productData.est_service ? '1' : '0');
          formData.append('rappel_non_calcule', (productData as any).rappel_non_calcule ? '1' : '0');
          formData.append('non_stockable', (productData as any).non_stockable ? '1' : '0');
          formData.append('remise_client', String((productData as any).remise_client ?? 0));
          formData.append('remise_artisan', String((productData as any).remise_artisan ?? 0));
          formData.append('remise_promoteur', String((productData as any).remise_promoteur ?? 0));
          formData.append('description', productData.description || '');
          formData.append('description_ar', productData.description_ar || '');
          formData.append('description_en', productData.description_en || '');
          formData.append('description_zh', productData.description_zh || '');
          formData.append('pourcentage_promo', String(promoPctNum));
          formData.append('ecom_published', productData.ecom_published ? '1' : '0');
          formData.append('stock_partage_ecom', productData.stock_partage_ecom ? '1' : '0');
          formData.append('stock_partage_ecom_qty', String(productData.stock_partage_ecom_qty ?? 0));
          formData.append('created_by', '1');
          formData.append('is_obligatoire_variant', (productData as any).isObligatoireVariant ? '1' : '0');
          formData.append('has_variants', String(productData.variants && productData.variants.length > 0));
          formData.append('base_unit', productData.base_unit || 'u');
          formData.append('categorie_base', String((productData as any).categorie_base || 'Maison'));
          
          if (Array.isArray(productData.variants)) {
            formData.append('variants', JSON.stringify(productData.variants?.map((variant: any) => {
              if (currentUserRole === 'PDG') return variant;
              return Object.fromEntries(Object.entries(variant).filter(([key]) => !['prix_gros', 'prix_gros_pourcentage', 'prix_commercial', 'prix_commercial_2'].includes(key)));
            })));
          }
          if (Array.isArray(productData.units)) {
            formData.append('units', JSON.stringify(productData.units));
          }

          if (selectedFile) {
            formData.append('image', selectedFile);
          }
          // New gallery files
          if (galleryFiles && galleryFiles.length > 0) {
            for (const f of galleryFiles) formData.append('gallery', f);
          }
          formData.append('fiche_technique', ficheFr || '');
          formData.append('fiche_technique_ar', ficheAr || '');
          formData.append('fiche_technique_en', ficheEn || '');
          formData.append('fiche_technique_zh', ficheZh || '');

          console.debug('Creating product payload (FormData)');
          const res = await createProduct(formData as any).unwrap();
          // After creation, upload variant media if present
          if (res && (res as any).id && Array.isArray((res as any).variants)) {
            try {
              await uploadVariantMedia((res as any).id, (res as any).variants);
            } catch (e) {
              console.warn('Variant media upload failed (create)', e);
            }
          }
          showSuccess('Produit ajouté avec succès !');
          if (onProductAdded) {
            const created: any = {
              ...res,
              designation: res?.designation ?? productData.designation ?? '',
              reference_2: res?.reference_2 ?? productData.reference_2 ?? null,
              categorie_id: res?.categorie_id ?? productData.categorie_id ?? 0,
              quantite: res?.quantite ?? qteNum ?? 0,
              kg: res?.kg ?? (kgNum ?? 0),
              prix_achat: res?.prix_achat ?? prixAchatNum ?? 0,
              cout_revient: res?.cout_revient ?? computed.cout_revient ?? 0,
              prix_gros: res?.prix_gros ?? computed.prix_gros ?? 0,
              prix_vente: res?.prix_vente ?? computed.prix_vente ?? 0,
              prix_vente_2: res?.prix_vente_2 ?? prixVente2Num ?? 0,
              reference: res?.reference ?? String(res?.id ?? ''),
              description: res?.description ?? productData.description ?? '',
              pourcentage_promo: res?.pourcentage_promo ?? promoPctNum ?? 0,
              ecom_published: res?.ecom_published ?? productData.ecom_published ?? false,
              stock_partage_ecom: res?.stock_partage_ecom ?? productData.stock_partage_ecom ?? false,
              non_stockable: res?.non_stockable ?? (productData as any).non_stockable ?? false,
            };
            onProductAdded(created);
          }
        }
      } catch (err: any) {
        console.error('Product save failed', err);
        showError(err?.data?.message || err?.message || "Erreur lors de l'enregistrement du produit");
        return;
      }

      onClose();
      formik.resetForm();
      setSelectedFile(null);
      setDeleteMainImage(false);
      setGalleryFiles([]);
      setDeletedGalleryIds([]);
      setVariantMainImages({});
      setVariantDeleteMainImageMap({});
      setVariantGalleryFilesMap({});
      setVariantDeletedGalleryIdsMap({});
      setSnapshotEdits({});
      setExpandedSnapshots(new Set());
      setBulkSnapshotSalePrice('');
      setBulkSnapshotSalePrice2('');
      setFicheFr('');
      setFicheAr('');
      setFicheEn('');
      setFicheZh('');
    },
  });

  const [globalVariantPrixAchat, setGlobalVariantPrixAchat] = useState('');
  // One purchase price for every variant: each variant keeps its own margins (percentages),
  // so cost / wholesale / sale prices are recomputed from the new purchase price.
  const applyGlobalVariantPrixAchat = async () => {
    const variants = Array.isArray(formik.values.variants) ? formik.values.variants : [];
    const raw = globalVariantPrixAchat.trim().replace(',', '.');
    const pa = Number(raw);
    if (!variants.length) return;
    if (raw === '' || !Number.isFinite(pa) || pa < 0) { showError('Saisissez un prix d’achat positif ou nul.'); return; }
    const answer = await showConfirmation(
      `Le prix d’achat de ${variants.length} variante${variants.length > 1 ? 's' : ''} passera à ${pa.toLocaleString('fr-MA', { maximumFractionDigits: 6 })} DH. Les prix de revient, de gros et de vente seront recalculés avec les pourcentages de chaque variante. Les modifications ne sont enregistrées qu’après « Enregistrer ».`,
      'Appliquer un prix d’achat global ?',
      'Appliquer à toutes',
      'Annuler'
    );
    if (!answer.isConfirmed) return;
    const next = variants.map((variant: any) => {
      const crp = Number(variant.cout_revient_pourcentage || 0);
      const pgp = Number(variant.prix_gros_pourcentage || 0);
      const pvp = Number(variant.prix_vente_pourcentage || 0);
      return {
        ...variant,
        prix_achat: pa,
        ...(canEditCoutRevient ? { cout_revient: Number((pa * (1 + crp / 100)).toFixed(2)) } : {}),
        prix_gros: Number((pa * (1 + pgp / 100)).toFixed(2)),
        prix_vente: variantPrixVenteLock.lock ? Number(variantPrixVenteLock.forcedPrixVente ?? 0) : Number((pa * (1 + pvp / 100)).toFixed(2)),
      };
    });
    await formik.setFieldValue('variants', next);
    showSuccess(`Prix d’achat appliqué à ${variants.length} variante${variants.length > 1 ? 's' : ''}.`);
  };
  const variantPrixVenteLock = useMemo(() => {
    const units = (formik.values as any)?.units;
    if (!Array.isArray(units) || units.length !== 1) return { lock: false, forcedPrixVente: null };
    const u0 = units[0] || {};
    const flag = Number(u0?.facteur_isNormal ?? 1);
    const pvRaw = u0?.prix_vente;
    const pvHas = !(pvRaw === '' || pvRaw === null || pvRaw === undefined);
    const pvUnit = pvHas ? toNum(pvRaw) : null;
    const isManual = flag === 0;
    if (!isManual) return { lock: false, forcedPrixVente: null };
    const conv = toNum(u0?.conversion_factor ?? 1);
    const convVal = conv > 0 ? conv : 1;
    const forcedPrixVente = pvUnit !== null ? pvUnit : (dynamicPrices.prix_vente * convVal);
    return { lock: true, forcedPrixVente };
  }, [formik.values.units, dynamicPrices.prix_vente]);

  useEffect(() => {
    if (!variantPrixVenteLock.lock) return;
    if (!Array.isArray(formik.values.variants) || formik.values.variants.length === 0) return;
    const forced = Number(variantPrixVenteLock.forcedPrixVente ?? 0);
    const needsUpdate = formik.values.variants.some((v: any) => Number(v?.prix_vente ?? 0) !== forced || Number(v?.prix_vente_pourcentage ?? 0) !== 0);
    if (!needsUpdate) return;

    for (let i = 0; i < formik.values.variants.length; i++) {
      formik.setFieldValue(`variants.${i}.prix_vente_pourcentage`, 0, false);
      formik.setFieldValue(`variants.${i}.prix_vente`, forced, false);
    }
  }, [variantPrixVenteLock.lock, variantPrixVenteLock.forcedPrixVente, formik.values.variants.length]);

  // When opening in "new" mode, hard-reset all states to ensure empty form
  const runDraftEnrichment = (force = false): Promise<boolean> => {
    if (editingProduct) return Promise.resolve(true);
    if (enrichmentPromiseRef.current) return enrichmentPromiseRef.current;
    const designation = String(formik.values.designation || '').trim();
    if (designation.length < 3) return Promise.resolve(false);
    const key = `${designation}|${formik.values.reference_2 || ''}|${aiPrompt}`;
    if (!force && lastEnrichedKey.current === key) return Promise.resolve(true);
    const task = (async () => {
     try {
      setAiError(null);
      const response = await enrichProductDraft({ designation, reference: formik.values.reference_2, prompt: aiPrompt }).unwrap();
      const draft = response.data;
      const fields = ['designation_ar', 'designation_en', 'designation_zh', 'description', 'description_ar', 'description_en', 'description_zh'] as const;
      await formik.setValues((current: typeof formik.values) => {
        const next = { ...current };
        for (const field of fields) {
          const candidate = draft[field];
          if (!String(current[field] || '').trim() && typeof candidate === 'string') {
            next[field] = candidate;
          }
        }
        const categoryId = Number(draft.categorie_id);
        const brandId = Number(draft.brand_id);
        if (!current.category_ids.length && categories.some((category) => category.id === categoryId)) { next.categorie_id = categoryId; next.category_ids = [categoryId]; }
        if (!current.brand_id && brands.some((brand) => brand.id === brandId)) next.brand_id = brandId;
        return next;
      }, false);
      if (!ficheFr && typeof draft.fiche_technique === 'string') setFicheFr(draft.fiche_technique);
      if (!ficheAr && typeof draft.fiche_technique_ar === 'string') setFicheAr(draft.fiche_technique_ar);
      if (!ficheEn && typeof draft.fiche_technique_en === 'string') setFicheEn(draft.fiche_technique_en);
      if (!ficheZh && typeof draft.fiche_technique_zh === 'string') setFicheZh(draft.fiche_technique_zh);
      const suggestedPv1 = Number(draft.pv1);
      if (suggestedPv1 > 0) {
        setAiSuggestedPv1(suggestedPv1);
        setAiSourceUrl(typeof draft.pv1_url === 'string' ? draft.pv1_url : null);
        if (!toNum(priceRaw.prix_vente)) {
          setPriceRaw((previous) => ({ ...previous, prix_vente: formatNumber(suggestedPv1) }));
        }
      }
      lastEnrichedKey.current = key;
      return true;
    } catch (error: any) {
      lastEnrichedKey.current = '';
      const message = error?.data?.message || 'Recherche IA indisponible. Vous pouvez continuer la saisie manuellement.';
      setAiError(message);
      showError(message);
      return false;
    } finally {
      enrichmentPromiseRef.current = null;
    }
    })();
    enrichmentPromiseRef.current = task;
    return task;
  };

  useEffect(() => {
    if (isOpen && !editingProduct) {
      lastEnrichedKey.current = '';
      enrichmentPromiseRef.current = null;
      setSubmitAfterEnrichment(false);
      setAiSourceUrl(null);
      setAiSuggestedPv1(null);
      setAiError(null);
      setAiPrompt('');
      formik.resetForm({ values: { ...initialValues, non_stockable: defaultNonStockable } as any });
      setSelectedFile(null);
      setDeleteMainImage(false);
      setGalleryFiles([]);
      setDeletedGalleryIds([]);
      setVariantMainImages({});
      setVariantDeleteMainImageMap({});
      setVariantGalleryFilesMap({});
      setVariantDeletedGalleryIdsMap({});
      setVariantUseProductRemise({});
      setFicheFr('');
      setFicheAr('');
      setFicheEn('');
      setFicheZh('');
      setActiveLang('fr');
      setSnapshotEdits({});
      setExpandedSnapshots(new Set());
      setBulkSnapshotSalePrice('');
      setBulkSnapshotSalePrice2('');
      const prices = calculatePrices(
        toNum(initialValues.prix_achat),
        toNum(initialValues.cout_revient_pourcentage as any),
        toNum(initialValues.prix_gros_pourcentage as any),
        toNum(initialValues.prix_vente_pourcentage as any)
      );
      setDynamicPrices(prices);
      setPriceRaw({ cout_revient: '', prix_gros: '', prix_vente: '' });
    }
  }, [isOpen, editingProduct]);

  useEffect(() => {
    if (!isOpen || !editingProduct?.id) return;
    setSelectedFile(null);
    setDeleteMainImage(false);
    setGalleryFiles([]);
    setDeletedGalleryIds([]);
    setVariantMainImages({});
    setVariantDeleteMainImageMap({});
    setVariantGalleryFilesMap({});
    setVariantDeletedGalleryIdsMap({});
    setBulkSnapshotSalePrice('');
    setBulkSnapshotSalePrice2('');
  }, [isOpen, editingProduct?.id]);

  const syncStockModeValidation = (nextIsService: boolean, nextNonStockable: boolean) => {
    const shareQty = toNum(formik.values.stock_partage_ecom_qty);
    const totalQty = (nextIsService || nextNonStockable) ? 0 : toNonNegativeNum(formik.values.quantite ?? 0);

    if ((formik.values.stock_partage_ecom || formik.values.ecom_published) && shareQty > Number(totalQty ?? 0)) {
      formik.setFieldError('stock_partage_ecom_qty', 'La quantité partagée ne peut pas dépasser la quantité totale');
    } else {
      formik.setFieldError('stock_partage_ecom_qty', undefined);
    }
  };

  // Recalculer et synchroniser l'affichage dès que les pourcentages ou le prix d'achat changent
  useEffect(() => {
    const prices = calculatePrices(
      toNum(formik.values.prix_achat),
      toNum(formik.values.cout_revient_pourcentage),
      toNum(formik.values.prix_gros_pourcentage),
      toNum(formik.values.prix_vente_pourcentage)
    );
    if (!canEditCoutRevient && editingProduct) {
      const storedCost = toNonNegativeNum(
        (fullProduct as any)?.cout_revient ?? (editingProduct as any)?.cout_revient
      );
      if(storedCost>=toNonNegativeNum(formik.values.prix_achat))prices.cout_revient=storedCost;
    }
    setDynamicPrices(prices);
  }, [
    formik.values.prix_achat,
    formik.values.cout_revient_pourcentage,
    formik.values.prix_gros_pourcentage,
    formik.values.prix_vente_pourcentage,
    canEditCoutRevient,
    editingProduct,
    fullProduct,
  ]);

  // Quand les valeurs calculées changent, on met à jour l'affichage brut (sauf le champ en cours de saisie)
  useEffect(() => {
    setPriceRaw((prev) => ({
      cout_revient: priceEditingRef.current === 'cout_revient' ? prev.cout_revient : formatNumber(dynamicPrices.cout_revient),
      prix_gros: priceEditingRef.current === 'prix_gros' ? prev.prix_gros : formatNumber(dynamicPrices.prix_gros),
      prix_vente: priceEditingRef.current === 'prix_vente' ? prev.prix_vente : formatNumber(dynamicPrices.prix_vente),
    }));
  }, [dynamicPrices.cout_revient, dynamicPrices.prix_gros, dynamicPrices.prix_vente]);

  // (Retiré) Le prix de vente par unité n'est plus stocké; affichage calculé côté liste

  // Keep variant remises in sync if checkbox enabled (after formik is initialized)
  useEffect(() => {
    formik.setValues((prev: any) => {
      const updated = { ...prev };
      if (Array.isArray(updated.variants)) {
        updated.variants = updated.variants.map((v: any, idx: number) => {
          const key = v.id ?? idx;
          if (variantUseProductRemise[key]) {
            return {
              ...v,
              remise_client: Number(updated.remise_client ?? 0),
              remise_artisan: Number(updated.remise_artisan ?? 0),
              remise_promoteur: Number(updated.remise_promoteur ?? 0),
            };
          }
          return v;
        });
      }
      return updated;
    });
  }, [ (formik.values as any)?.remise_client, (formik.values as any)?.remise_artisan, (formik.values as any)?.remise_promoteur, variantUseProductRemise ]);

  const costRuleViolations = useMemo(() => {
    const messages: string[] = [];

    const parentPrixAchat = toNonNegativeNum(formik.values.prix_achat ?? 0);
    if (productCostBelowPurchase(parentPrixAchat, priceRaw.cout_revient, toNonNegativeNum(dynamicPrices.cout_revient))) {
      messages.push('Produit: prix achat supérieur au coût de revient.');
    }

    if (Array.isArray(formik.values.variants)) {
      formik.values.variants.forEach((variant: any, index: number) => {
        const variantPrixAchat = toNonNegativeNum(variant?.prix_achat ?? 0);
        const variantCoutRevient = !canEditCoutRevient && variant.id
          ? normalizePurchaseCost(variantPrixAchat,variant?.cout_revient,variant?.cout_revient_pourcentage).cost
          : toNonNegativeNum(variant?.cout_revient ?? 0);
        if (variantPrixAchat > variantCoutRevient) {
          const variantLabel = String(variant?.variant_name || '').trim() || `#${index + 1}`;
          messages.push(`Variante ${variantLabel}: prix achat supérieur au coût de revient.`);
        }
      });
    }

    const snapshotEntries: any[] = [];
    if (Array.isArray(productSnapshotRows)) snapshotEntries.push(...productSnapshotRows);
    if (Array.isArray(formik.values.variants)) {
      for (const variant of formik.values.variants as any[]) {
        if (Array.isArray((variant as any)?.snapshot_rows)) snapshotEntries.push(...(variant as any).snapshot_rows);
      }
    }

    const seenSnapshotIds = new Set<string>();
    snapshotEntries.forEach((snapshot: any) => {
      const snapshotId = String(snapshot?.id ?? snapshot?.snapshot_id ?? '');
      if (!snapshotId || seenSnapshotIds.has(snapshotId)) return;
      seenSnapshotIds.add(snapshotId);
      // A name/sale-price edit must not be blocked by unchanged historical costs.
      if(!snapshotCostWasEdited(snapshotEdits[Number(snapshotId)]))return;

      const snapshotPrixAchat = toNonNegativeNum(getSnapshotEditValue(snapshot, 'prix_achat'));
      const snapshotCoutRevient = toNonNegativeNum(getSnapshotEditValue(snapshot, 'cout_revient'));
      if (snapshotPrixAchat > snapshotCoutRevient) {
        messages.push(`Snapshot #${snapshotId}: prix achat supérieur au coût de revient.`);
      }
    });

    return !showInternalPrices && messages.length > 0
      ? ['Les données tarifaires nécessitent une vérification par un responsable.']
      : messages;
  }, [formik.values.prix_achat, formik.values.variants, priceRaw.cout_revient, dynamicPrices.cout_revient, productSnapshotRows, snapshotEdits, showInternalPrices, canEditCoutRevient]);

  const hasCostRuleViolation = costRuleViolations.length > 0;

  const handlePrimarySubmit = async (enrichmentComplete = false) => {
    if (!editingProduct && !enrichmentComplete) {
      if (String(formik.values.designation || '').trim().length < 3) {
        setSubmitErrorMessages([{ path: 'designation', message: 'Saisissez un nom de produit de trois caractères minimum.' }]);
        return;
      }
      const enriched = await runDraftEnrichment();
      if (!enriched) return;
      setSubmitAfterEnrichment(true);
      return;
    }
    if (hasCostRuleViolation) {
      setSubmitErrorMessages(costRuleViolations.map((message) => ({ path: null, message })));
      return;
    }

    const errors = await formik.validateForm();
    const formHasErrors = hasNestedErrors(errors);

    if (!formHasErrors) {
      setSubmitErrorMessages([]);
      await formik.submitForm();
      return;
    }

    formik.setTouched(buildTouchedFromErrors(errors), true);
    const formErrors = flattenErrorMessages(errors);
    setSubmitErrorMessages(formErrors);
    scrollToFormError(formErrors[0]?.path || null);

    if (hasSnapshotChanges) {
      await handleSaveSnapshots();
      return;
    }
  };

  useEffect(() => {
    if (!submitAfterEnrichment || !isOpen) return;
    setSubmitAfterEnrichment(false);
    void handlePrimarySubmit(true);
  }, [submitAfterEnrichment, isOpen]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4">
      <div ref={modalScrollRef} className="bg-white rounded-2xl w-full max-w-6xl max-h-[92vh] overflow-y-auto shadow-2xl border border-gray-200">
        <div className="sticky top-0 z-20 bg-gradient-to-r from-blue-700 to-blue-500 px-6 py-5 rounded-t-2xl flex items-center justify-between gap-4 shadow-md">
          <h2 className="text-2xl font-bold text-white tracking-tight">
            {editingProduct ? 'Modifier le produit' : 'Nouveau produit'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="text-white/80 hover:text-white hover:bg-white/20 p-2 rounded-lg transition-all focus:outline-none focus:ring-2 focus:ring-white/60"
            aria-label="Fermer"
            title="Fermer"
          >
            <X size={22} />
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handlePrimarySubmit();
          }}
          className="p-6 space-y-6"
        >
          {hasCostRuleViolation && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
              <div className="mb-1 font-semibold">Impossible d'enregistrer ce produit.</div>
              <div className="space-y-1">
                {costRuleViolations.slice(0, 8).map((message, index) => (
                  <div key={`${message}-${index}`}>{message}</div>
                ))}
              </div>
            </div>
          )}

          {submitErrorMessages.length > 0 && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
              <div className="mb-1 font-semibold">Le formulaire contient encore des champs invalides.</div>
              <div className="space-y-1">
                {submitErrorMessages.slice(0, 8).map((error, index) => (
                  <button
                    key={`${error.path || error.message}-${index}`}
                    type="button"
                    onClick={() => scrollToFormError(error.path)}
                    className="block text-left hover:underline"
                  >
                    {describeFormError(error)}
                  </button>
                ))}
              </div>
            </div>
          )}

          {!editingProduct && (
            <section className="rounded-xl border border-violet-200 bg-violet-50 p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="flex items-center gap-2 font-semibold text-violet-900"><Sparkles size={18} /> Aide IA pour le nouveau produit</h3>
                  <p className="text-xs text-violet-700">Saisissez seulement le nom puis cliquez « Ajouter avec l’IA » : traductions AR, EN et chinois, description, fiche technique, catégorie et marque existantes, prix PV1 trouvé au Maroc.</p>
                </div>
                <button type="button" onClick={() => void runDraftEnrichment(true)} disabled={isEnrichingDraft || String(formik.values.designation || '').trim().length < 3} className="rounded-lg bg-violet-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">
                  {isEnrichingDraft ? 'Recherche en cours…' : 'Rechercher avec l’IA'}
                </button>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <input type="text" value={aiPrompt} onChange={(event) => setAiPrompt(event.target.value)} maxLength={1500} placeholder="Précisions pour l’IA : modèle, dimensions, usage…" aria-label="Précisions pour l’IA" className="min-w-[240px] flex-1 rounded-lg border border-violet-200 px-3 py-2 text-sm" />
              </div>
              {aiSuggestedPv1 && aiSourceUrl && <p className="mt-2 text-xs text-violet-800">PV1 trouvé : {formatNumber(aiSuggestedPv1)} DH · <a href={aiSourceUrl} target="_blank" rel="noopener noreferrer" className="underline">voir l’offre</a> <button type="button" onClick={() => setPriceRaw((previous) => ({ ...previous, prix_vente: formatNumber(aiSuggestedPv1) }))} className="ml-2 font-semibold underline">Appliquer au PV1</button></p>}
              {aiError && <div className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"><p>{aiError}</p><button type="button" onClick={() => void handlePrimarySubmit(true)} className="mt-1 font-semibold underline">Ajouter sans IA</button></div>}
            </section>
          )}

          {/* Language Tabs */}
          <div className="flex space-x-1 mb-0 border-b-2 border-gray-200 pb-0 overflow-x-auto">
            <button
              type="button"
              onClick={() => setActiveLang('fr')}
              className={`px-4 py-2.5 rounded-t-lg font-semibold text-sm whitespace-nowrap transition-colors -mb-[2px] ${
                activeLang === 'fr' ? 'bg-white text-blue-700 border-2 border-gray-200 border-b-white' : 'text-gray-400 hover:text-gray-600 hover:bg-gray-50'
              }`}
            >
              Français
            </button>
            <button
              type="button"
              onClick={() => setActiveLang('ar')}
              className={`px-4 py-2.5 rounded-t-lg font-semibold text-sm whitespace-nowrap transition-colors -mb-[2px] ${
                activeLang === 'ar' ? 'bg-white text-blue-700 border-2 border-gray-200 border-b-white' : 'text-gray-400 hover:text-gray-600 hover:bg-gray-50'
              }`}
            >
              Arabe
            </button>
            <button
              type="button"
              onClick={() => setActiveLang('en')}
              className={`px-4 py-2.5 rounded-t-lg font-semibold text-sm whitespace-nowrap transition-colors -mb-[2px] ${
                activeLang === 'en' ? 'bg-white text-blue-700 border-2 border-gray-200 border-b-white' : 'text-gray-400 hover:text-gray-600 hover:bg-gray-50'
              }`}
            >
              English
            </button>
            <button
              type="button"
              onClick={() => setActiveLang('zh')}
              className={`px-4 py-2.5 rounded-t-lg font-semibold text-sm whitespace-nowrap transition-colors -mb-[2px] ${
                activeLang === 'zh' ? 'bg-white text-blue-700 border-2 border-gray-200 border-b-white' : 'text-gray-400 hover:text-gray-600 hover:bg-gray-50'
              }`}
            >
              Chinois
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* Désignation (Multi-lang) */}
            <div>
              <label className="block text-xs font-semibold text-gray-600 uppercase tracking-wide mb-1.5">
                Désignation ({activeLang.toUpperCase()})
              </label>
              {activeLang === 'fr' && (
                <input
                  id="designation"
                  type="text"
                  name="designation"
                  value={formik.values.designation}
                  onChange={formik.handleChange}
                  onBlur={formik.handleBlur}
                  className="w-full px-3.5 py-2.5 text-sm border-2 border-gray-200 rounded-xl bg-gray-50/50 focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all placeholder:text-gray-400"
                  placeholder="Ex: Ordinateur portable"
                />
              )}
              {!editingProduct && activeLang === 'fr' && (
                <button type="button" onClick={() => void handlePrimarySubmit()} disabled={formik.isSubmitting || submitAfterEnrichment || String(formik.values.designation || '').trim().length < 3} className="mt-2 inline-flex items-center gap-2 rounded-lg bg-blue-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">
                  <Sparkles size={16} /> {isEnrichingDraft ? 'Recherche IA en cours…' : 'Ajouter avec l’IA'}
                </button>
              )}
              {activeLang === 'ar' && (
                <input
                  id="designation_ar"
                  type="text"
                  name="designation_ar"
                  value={formik.values.designation_ar}
                  onChange={formik.handleChange}
                  onBlur={formik.handleBlur}
                  className="w-full px-3.5 py-2.5 text-sm border-2 border-gray-200 rounded-xl bg-gray-50/50 focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all placeholder:text-gray-400"
                  placeholder="Ex: حاسوب محمول"
                  dir="rtl"
                />
              )}
              {activeLang === 'en' && (
                <input
                  id="designation_en"
                  type="text"
                  name="designation_en"
                  value={formik.values.designation_en}
                  onChange={formik.handleChange}
                  onBlur={formik.handleBlur}
                  className="w-full px-3.5 py-2.5 text-sm border-2 border-gray-200 rounded-xl bg-gray-50/50 focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all placeholder:text-gray-400"
                  placeholder="Ex: Laptop"
                />
              )}
              {activeLang === 'zh' && (
                <input
                  id="designation_zh"
                  type="text"
                  name="designation_zh"
                  value={formik.values.designation_zh}
                  onChange={formik.handleChange}
                  onBlur={formik.handleBlur}
                  className="w-full px-3.5 py-2.5 text-sm border-2 border-gray-200 rounded-xl bg-gray-50/50 focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all placeholder:text-gray-400"
                  placeholder="Ex: 笔记本电脑"
                />
              )}
              {activeLang === 'fr' && formik.touched.designation && !!asStringError(formik.errors.designation) && (
                <p className="text-red-500 text-sm mt-1">{asStringError(formik.errors.designation)}</p>
              )}
            </div>

            {/* Secondary product reference (shared by every language and variant) */}
            <div>
              <label htmlFor="reference_2" className="block text-xs font-semibold text-gray-600 uppercase tracking-wide mb-1.5">
                Réf 2 <span className="font-normal normal-case text-gray-400">(facultatif)</span>
              </label>
              <input
                id="reference_2"
                type="text"
                name="reference_2"
                value={formik.values.reference_2}
                onChange={formik.handleChange}
                onBlur={formik.handleBlur}
                maxLength={255}
                autoComplete="off"
                className="w-full px-3.5 py-2.5 text-sm border-2 border-gray-200 rounded-xl bg-gray-50/50 focus:bg-white focus:ring-2 focus:ring-violet-500/20 focus:border-violet-500 transition-all placeholder:text-gray-400"
                placeholder="Ex: Référence fournisseur"
                aria-describedby={formik.touched.reference_2 && formik.errors.reference_2 ? 'reference_2-error' : undefined}
              />
              {formik.touched.reference_2 && !!asStringError(formik.errors.reference_2) && (
                <p id="reference_2-error" className="text-red-500 text-sm mt-1" role="alert">
                  {asStringError(formik.errors.reference_2)}
                </p>
              )}
            </div>

            {/* Catégories (Arbre) */}
            <div>
              <label className="block text-xs font-semibold text-gray-600 uppercase tracking-wide mb-1.5">
                Catégories
              </label>
              <CategoryTreeSelect
                categories={categories}
                selectedId={0}
                selectedIds={formik.values.category_ids}
                onChange={(id) => {
                  const ids: number[] = formik.values.category_ids;
                  const next = id === 0 ? [] : ids.includes(id) ? ids.filter(value => value !== id) : [...ids, id];
                  formik.setFieldValue('category_ids', next);
                  formik.setFieldValue('categorie_id', next[0] || 0);
                }}
              />
              <p className="mt-1 text-xs text-gray-500">Sélectionnez plusieurs catégories. La première est la catégorie principale.</p>
              {formik.touched.categorie_id && formik.errors.categorie_id && (
                <p className="text-red-500 text-sm mt-1">{asStringError(formik.errors.categorie_id)}</p>
              )}
            </div>

            {/* Marque */}
            <div>
              <label htmlFor="brand_id" className="block text-xs font-semibold text-gray-600 uppercase tracking-wide mb-1.5">
                Marque
              </label>
              <select
                id="brand_id"
                name="brand_id"
                value={String(formik.values.brand_id ?? '')}
                onChange={(e) => formik.setFieldValue('brand_id', e.target.value ? Number(e.target.value) : undefined)}
                className="w-full px-3.5 py-2.5 text-sm border-2 border-gray-200 rounded-xl bg-gray-50/50 focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all placeholder:text-gray-400"
              >
                <option value="">Sélectionner une marque</option>
                {brands.map((brand) => (
                  <option key={brand.id} value={brand.id}>
                    {brand.nom}
                  </option>
                ))}
              </select>
            </div>

            {/* Catégorie de base */}
            <div>
              <label htmlFor="categorie_base" className="block text-xs font-semibold text-gray-600 uppercase tracking-wide mb-1.5">
                Catégorie de base
              </label>
              <select
                id="categorie_base"
                name="categorie_base"
                value={(formik.values as any).categorie_base || 'Maison'}
                onChange={(e) => formik.setFieldValue('categorie_base', e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm border-2 border-gray-200 rounded-xl bg-gray-50/50 focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all placeholder:text-gray-400"
              >
                <option value="Maison">Maison</option>
                <option value="Professionel">Professionel</option>
              </select>
            </div>

            {/* Quantité en stock : la même que le tableau Stock (lots), dans l'unité choisie */}
            <div>
              <label htmlFor="quantite" className="block text-xs font-semibold text-gray-600 uppercase tracking-wide mb-1.5">
                {editingProduct ? 'Quantité en stock' : 'Quantité'}
              </label>
              <div className="flex gap-2">
              <input
                id="quantite"
                type="text"
                inputMode="decimal"
                pattern="[0-9]*[.,]?[0-9]*"
                name="quantite"
                value={String(formik.values.quantite ?? '')}
                onChange={(e) => {
                  const rawValue = e.target.value;
                  if (String(rawValue ?? '').trim() !== '' && !isSignedDecimalLike(String(rawValue))) return;
                  formik.setFieldValue('quantite', rawValue);
                  // Revalider la quantité partagée quand la quantité totale change
                  const newTotalQty = ((formik.values as any).non_stockable || formik.values.est_service) ? 0 : toNonNegativeNum(e.target.value);
                  const shareQty = toNonNegativeNum(formik.values.stock_partage_ecom_qty);
                  if ((formik.values.stock_partage_ecom || formik.values.ecom_published) && shareQty > newTotalQty) {
                    formik.setFieldError('stock_partage_ecom_qty', 'La quantité partagée ne peut pas dépasser la quantité totale');
                  } else {
                    formik.setFieldError('stock_partage_ecom_qty', undefined);
                  }
                }}
                onBlur={() => {
                  const totalQty = ((formik.values as any).non_stockable || formik.values.est_service)
                    ? 0
                    : commitSignedFieldValue('quantite', formik.values.quantite, 0);
                  // Revalider après blur aussi
                  const shareQty = toNonNegativeNum(formik.values.stock_partage_ecom_qty);
                  if ((formik.values.stock_partage_ecom || formik.values.ecom_published) && shareQty > Number(totalQty ?? 0)) {
                    formik.setFieldError('stock_partage_ecom_qty', 'La quantité partagée ne peut pas dépasser la quantité totale');
                  } else {
                    formik.setFieldError('stock_partage_ecom_qty', undefined);
                  }
                }}
                disabled={Boolean((formik.values as any).non_stockable) || editedHasVariants || (!!editingProduct && !canAdjustStock)}
                title={Boolean((formik.values as any).non_stockable)
                  ? 'Quantité forcée à 0 pour un produit non stockable'
                  : editedHasVariants
                    ? 'Le stock de ce produit est la somme de ses variantes : modifiez chaque variante'
                    : editingProduct && !canAdjustStock
                      ? 'Seuls le PDG et ManagerPlus peuvent modifier le stock'
                      : 'Saisir la quantité en stock'}
                className={`min-w-0 flex-1 px-3.5 py-2.5 text-sm tabular-nums border-2 border-gray-200 rounded-xl bg-gray-50/50 focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all placeholder:text-gray-400 disabled:cursor-not-allowed disabled:opacity-70 ${toNum(formik.values.quantite) < 0 ? 'text-red-700 font-semibold' : ''}`}
                placeholder="0"
              />
              {editingProduct && !editedHasVariants && qtyUnitOptions.length > 1 && (
                <select
                  aria-label="Unité de la quantité"
                  value={qtyUnitKey}
                  disabled={Boolean((formik.values as any).non_stockable) || !canAdjustStock}
                  onChange={(e) => {
                    const next = qtyUnitOptions.find((option) => option.key === e.target.value) || qtyUnitOptions[0];
                    const base = toNum(formik.values.quantite) * qtyUnit.factor;
                    formik.setFieldValue('quantite', roundStock(base / (next.factor || 1)));
                    setQtyUnitKey(next.key);
                  }}
                  className="w-32 shrink-0 px-2.5 py-2.5 text-sm border-2 border-gray-200 rounded-xl bg-gray-50/50 focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                >
                  {qtyUnitOptions.map((option) => <option key={option.key} value={option.key}>{option.label}</option>)}
                </select>
              )}
              </div>
              {formik.touched.quantite && !!asStringError(formik.errors.quantite) && (
                <p className="text-red-500 text-sm mt-1">{asStringError(formik.errors.quantite)}</p>
              )}
              {editingProduct && !(formik.values as any).non_stockable && !formik.values.est_service && (
                <p className="mt-1 text-xs text-gray-500">
                  {editedHasVariants
                    ? 'Somme des variantes : modifiez le stock de chaque variante plus bas.'
                    : toNum(formik.values.quantite) < 0 && Math.abs(toNum(formik.values.quantite) * qtyUnit.factor - shownStock(baseEdit, 'quantite')) <= 1e-9
                      ? '⚠ Stock négatif : entrez la quantité réelle comptée pour le corriger.'
                      : 'Même stock que le tableau. Un changement est vérifié avant d’être appliqué sur le dernier lot.'}
                </p>
              )}
            </div>

            {/* Poids (kg) - optionnel */}
            <div>
              <label htmlFor="kg" className="block text-xs font-semibold text-gray-600 uppercase tracking-wide mb-1.5">
                Poids (kg) - optionnel
              </label>
              <input
                id="kg"
                type="text"
                inputMode="decimal"
                pattern="[0-9]*[.,]?[0-9]*"
                name="kg"
                value={String(formik.values.kg ?? '')}
                onChange={(e) => {
                  void setNonNegativeFieldValue('kg', e.target.value, '');
                }}
                onBlur={() => {
                  void commitNonNegativeFieldValue('kg', formik.values.kg, '');
                }}
                className="w-full px-3.5 py-2.5 text-sm border-2 border-gray-200 rounded-xl bg-gray-50/50 focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all placeholder:text-gray-400"
                placeholder="Ex: 1.5"
              />
              {formik.touched.kg && formik.errors.kg && (
                <p className="text-red-500 text-sm mt-1">
                  {typeof formik.errors.kg === 'string' ? formik.errors.kg : 'Valeur invalide'}
                </p>
              )}
            </div>

            {/* Remises produit (montant) */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 md:col-span-2 p-4 rounded-xl border-2 border-gray-200 bg-gray-50/30">
              <h4 className="md:col-span-2 text-xs font-semibold text-gray-500 uppercase tracking-wide">Remises</h4>
              <div>
                <label className="block text-xs font-semibold text-gray-600 uppercase tracking-wide mb-1.5">Remise client (montant)</label>
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  name="remise_client"
                  value={(formik.values as any).remise_client as any}
                  onChange={(e) => {
                    void setNonNegativeFieldValue('remise_client', e.target.value);
                  }}
                  onBlur={() => {
                    void commitNonNegativeFieldValue('remise_client', (formik.values as any).remise_client, 0);
                  }}
                  className="w-full px-3.5 py-2.5 text-sm border-2 border-gray-200 rounded-xl bg-gray-50/50 focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all placeholder:text-gray-400"
                  placeholder="0.00"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 uppercase tracking-wide mb-1.5">Remise artisan (montant)</label>
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  name="remise_artisan"
                  value={(formik.values as any).remise_artisan as any}
                  onChange={(e) => {
                    void setNonNegativeFieldValue('remise_artisan', e.target.value);
                  }}
                  onBlur={() => {
                    void commitNonNegativeFieldValue('remise_artisan', (formik.values as any).remise_artisan, 0);
                  }}
                  className="w-full px-3.5 py-2.5 text-sm border-2 border-gray-200 rounded-xl bg-gray-50/50 focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all placeholder:text-gray-400"
                  placeholder="0.00"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 uppercase tracking-wide mb-1.5">Remise promoteur (montant)</label>
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  name="remise_promoteur"
                  value={(formik.values as any).remise_promoteur as any}
                  onChange={(e) => {
                    void setNonNegativeFieldValue('remise_promoteur', e.target.value);
                  }}
                  onBlur={() => {
                    void commitNonNegativeFieldValue('remise_promoteur', (formik.values as any).remise_promoteur, 0);
                  }}
                  className="w-full px-3.5 py-2.5 text-sm border-2 border-gray-200 rounded-xl bg-gray-50/50 focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all placeholder:text-gray-400"
                  placeholder="0.00"
                />
              </div>
            </div>

            {/* Fiche technique (Multi-lang, long text) */}
            <div className="md:col-span-2">
              <label className="block text-xs font-semibold text-gray-600 uppercase tracking-wide mb-1.5">
                Fiche technique ({activeLang.toUpperCase()})
              </label>
              {activeLang === 'fr' && (
                <textarea
                  id="fiche_technique"
                  value={ficheFr}
                  onChange={(e) => handleFicheTextChange(e.target.value, 'fr')}
                  rows={4}
                  className="w-full px-3.5 py-2.5 text-sm border-2 border-gray-200 rounded-xl bg-gray-50/50 focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all placeholder:text-gray-400"
                  placeholder="Texte long de la fiche technique (FR)"
                />
              )}
              {activeLang === 'ar' && (
                <textarea
                  id="fiche_technique_ar"
                  value={ficheAr}
                  onChange={(e) => handleFicheTextChange(e.target.value, 'ar')}
                  rows={4}
                  className="w-full px-3.5 py-2.5 text-sm border-2 border-gray-200 rounded-xl bg-gray-50/50 focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all placeholder:text-gray-400"
                  placeholder="نص البطاقة التقنية (AR)"
                  dir="rtl"
                />
              )}
              {activeLang === 'en' && (
                <textarea
                  id="fiche_technique_en"
                  value={ficheEn}
                  onChange={(e) => handleFicheTextChange(e.target.value, 'en')}
                  rows={4}
                  className="w-full px-3.5 py-2.5 text-sm border-2 border-gray-200 rounded-xl bg-gray-50/50 focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all placeholder:text-gray-400"
                  placeholder="Long text tech sheet (EN)"
                />
              )}
              {activeLang === 'zh' && (
                <textarea
                  id="fiche_technique_zh"
                  value={ficheZh}
                  onChange={(e) => handleFicheTextChange(e.target.value, 'zh')}
                  rows={4}
                  className="w-full px-3.5 py-2.5 text-sm border-2 border-gray-200 rounded-xl bg-gray-50/50 focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all placeholder:text-gray-400"
                  placeholder="技术资料长文本 (ZH)"
                />
              )}
            </div>

            {/* Description (Multi-lang) */}
            <div className="md:col-span-2">
              <label className="block text-xs font-semibold text-gray-600 uppercase tracking-wide mb-1.5">
                Description ({activeLang.toUpperCase()})
              </label>
              {activeLang === 'fr' && (
                <textarea
                  id="description"
                  name="description"
                  value={formik.values.description}
                  onChange={formik.handleChange}
                  onBlur={formik.handleBlur}
                  rows={3}
                  className="w-full px-3.5 py-2.5 text-sm border-2 border-gray-200 rounded-xl bg-gray-50/50 focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all placeholder:text-gray-400"
                  placeholder="Description détaillée du produit..."
                />
              )}
              {activeLang === 'ar' && (
                <textarea
                  id="description_ar"
                  name="description_ar"
                  value={formik.values.description_ar}
                  onChange={formik.handleChange}
                  onBlur={formik.handleBlur}
                  rows={3}
                  className="w-full px-3.5 py-2.5 text-sm border-2 border-gray-200 rounded-xl bg-gray-50/50 focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all placeholder:text-gray-400"
                  placeholder="وصف مفصل للمنتج..."
                  dir="rtl"
                />
              )}
              {activeLang === 'en' && (
                <textarea
                  id="description_en"
                  name="description_en"
                  value={formik.values.description_en}
                  onChange={formik.handleChange}
                  onBlur={formik.handleBlur}
                  rows={3}
                  className="w-full px-3.5 py-2.5 text-sm border-2 border-gray-200 rounded-xl bg-gray-50/50 focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all placeholder:text-gray-400"
                  placeholder="Detailed product description..."
                />
              )}
              {activeLang === 'zh' && (
                <textarea
                  id="description_zh"
                  name="description_zh"
                  value={formik.values.description_zh}
                  onChange={formik.handleChange}
                  onBlur={formik.handleBlur}
                  rows={3}
                  className="w-full px-3.5 py-2.5 text-sm border-2 border-gray-200 rounded-xl bg-gray-50/50 focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all placeholder:text-gray-400"
                  placeholder="详细产品说明..."
                />
              )}
            </div>

            {/* Pourcentage Promo */}
            <div>
              <label htmlFor="pourcentage_promo" className="block text-xs font-semibold text-gray-600 uppercase tracking-wide mb-1.5">
                Pourcentage Promo (%)
              </label>
              <input
                id="pourcentage_promo"
                type="text"
                inputMode="decimal"
                pattern="[0-9]*[.,]?[0-9]*"
                name="pourcentage_promo"
                value={String(formik.values.pourcentage_promo ?? '')}
                onChange={(e) => {
                  void setNonNegativeFieldValue('pourcentage_promo', e.target.value);
                }}
                onBlur={() => {
                  void commitNonNegativeFieldValue('pourcentage_promo', formik.values.pourcentage_promo, 0);
                }}
                className="w-full px-3.5 py-2.5 text-sm border-2 border-gray-200 rounded-xl bg-gray-50/50 focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all placeholder:text-gray-400"
                placeholder="0"
              />
            </div>

            {/* Prix d'achat — masqué si snapshots existent (déjà dans l'accordion) */}
            {!(editingProduct && Array.isArray(productSnapshotRows) && productSnapshotRows.length > 0) && (
            (showInternalPrices && (<div>
              <label htmlFor="prix_achat" className="block text-xs font-semibold text-gray-600 uppercase tracking-wide mb-1.5">
                Prix d'achat (DH) <span className="text-xs text-gray-500">(optionnel)</span>
              </label>
              <input
                id="prix_achat"
                type="text"
                inputMode="decimal"
                pattern="[0-9]*[.,]?[0-9]*"
                name="prix_achat"
                value={String(formik.values.prix_achat ?? '')}
                onChange={(e) => {
                  void setNonNegativeFieldValue('prix_achat', e.target.value, '');
                }}
                onBlur={() => {
                  void commitNonNegativeFieldValue('prix_achat', formik.values.prix_achat, '');
                }}
                className="w-full px-3.5 py-2.5 text-sm border-2 border-gray-200 rounded-xl bg-gray-50/50 focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all placeholder:text-gray-400"
                placeholder="0"
              />
            </div>))
            )}

            {/* Options & Paramètres */}
            <div className="md:col-span-2 mt-2 p-4 rounded-xl border-2 border-gray-200 bg-gray-50/30">
              <h4 className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-3">Options</h4>
              <div className="flex flex-wrap items-center gap-4">
              <label className="flex items-center gap-2.5 cursor-pointer px-3 py-2 rounded-lg hover:bg-white border border-transparent hover:border-gray-200 transition-all">
                <input
                  type="checkbox"
                  name="est_service"
                  checked={formik.values.est_service}
                  onChange={(e) => {
                    if (e.target.checked) {
                      formik.setFieldValue('non_stockable', false);
                    } else {
                      formik.setFieldValue('rappel_non_calcule', false);
                    }
                    formik.handleChange(e);
                    // Si c'est un service, la quantité devient 0, donc revalider
                    const isService = e.target.checked;
                    const shareQty = toNum(formik.values.stock_partage_ecom_qty);
                    if ((formik.values.stock_partage_ecom || formik.values.ecom_published) && isService && shareQty > 0) {
                      formik.setFieldError('stock_partage_ecom_qty', 'La quantité partagée ne peut pas dépasser la quantité totale');
                    } else if (!isService) {
                      // Revalider avec la quantité actuelle si on décoche service
                      const totalQty = toNonNegativeNum(formik.values.quantite ?? 0);
                      if ((formik.values.stock_partage_ecom || formik.values.ecom_published) && shareQty > Number(totalQty ?? 0)) {
                        formik.setFieldError('stock_partage_ecom_qty', 'La quantité partagée ne peut pas dépasser la quantité totale');
                      } else {
                        formik.setFieldError('stock_partage_ecom_qty', undefined);
                      }
                    }
                  }}
                  className="w-4 h-4 text-blue-600 border-2 border-gray-300 rounded focus:ring-blue-500 transition-colors"
                />
                <span className="text-sm font-medium text-gray-700">Service</span>
              </label>

              {(formik.values.est_service || Boolean((formik.values as any).non_stockable)) && (
                <label className="flex items-start gap-2.5 cursor-pointer px-3 py-2 rounded-lg border border-amber-200 bg-amber-50/70">
                  <input
                    type="checkbox"
                    name="rappel_non_calcule"
                    checked={Boolean((formik.values as any).rappel_non_calcule)}
                    onChange={formik.handleChange}
                    className="w-4 h-4 mt-0.5 text-amber-600 border-2 border-amber-300 rounded focus:ring-amber-500 transition-colors"
                  />
                  <span>
                    <span className="block text-sm font-medium text-amber-900">Produit non calculé</span>
                    <span className="block mt-0.5 text-xs text-amber-800">
                      Les lignes de ce produit restent visibles et incluses dans le total du bon, mais elles sont exclues
                      du mouvement, du chiffre d’affaires, de la marge et des statistiques, sauf dans les bons de commande.
                    </span>
                  </span>
                </label>
              )}

              <label className="flex items-center gap-2.5 cursor-pointer px-3 py-2 rounded-lg hover:bg-white border border-transparent hover:border-gray-200 transition-all">
                <input
                  type="checkbox"
                  name="stockable"
                  checked={!formik.values.est_service && !Boolean((formik.values as any).non_stockable)}
                  onChange={(e) => {
                    if (!e.target.checked) return;
                    formik.setFieldValue('est_service', false);
                    formik.setFieldValue('rappel_non_calcule', false);
                    formik.setFieldValue('non_stockable', false);
                    syncStockModeValidation(false, false);
                  }}
                  className="w-4 h-4 text-blue-600 border-2 border-gray-300 rounded focus:ring-blue-500 transition-colors"
                />
                <span className="text-sm font-medium text-gray-700">Stockable</span>
              </label>

              <label className="flex items-center gap-2.5 cursor-pointer px-3 py-2 rounded-lg hover:bg-white border border-transparent hover:border-gray-200 transition-all">
                <input
                  type="checkbox"
                  name="non_stockable"
                  checked={Boolean((formik.values as any).non_stockable)}
                  onChange={(e) => {
                    if (e.target.checked) {
                      formik.setFieldValue('est_service', false);
                    } else {
                      formik.setFieldValue('rappel_non_calcule', false);
                    }
                    formik.setFieldValue('non_stockable', e.target.checked);
                    const checked = e.target.checked;
                    const shareQty = toNum(formik.values.stock_partage_ecom_qty);
                    if ((formik.values.stock_partage_ecom || formik.values.ecom_published) && checked && shareQty > 0) {
                      formik.setFieldError('stock_partage_ecom_qty', 'La quantité partagée ne peut pas dépasser la quantité totale');
                    } else if (!checked) {
                      const totalQty = toNonNegativeNum(formik.values.quantite ?? 0);
                      if ((formik.values.stock_partage_ecom || formik.values.ecom_published) && shareQty > Number(totalQty ?? 0)) {
                        formik.setFieldError('stock_partage_ecom_qty', 'La quantité partagée ne peut pas dépasser la quantité totale');
                      } else {
                        formik.setFieldError('stock_partage_ecom_qty', undefined);
                      }
                    }
                  }}
                  className="w-4 h-4 text-blue-600 border-2 border-gray-300 rounded focus:ring-blue-500 transition-colors"
                />
                <span className="text-sm font-medium text-gray-700">Produit non stockable</span>
              </label>

              <label className="flex items-center gap-2.5 cursor-pointer px-3 py-2 rounded-lg hover:bg-white border border-transparent hover:border-gray-200 transition-all">
                <input
                  type="checkbox"
                  name="ecom_published"
                  checked={formik.values.ecom_published}
                  onChange={(e) => {
                    const checked = e.currentTarget.checked;
                    formik.setFieldValue('ecom_published', checked);
                    // Si publié sur e-com, activer automatiquement le partage et afficher quantité
                    if (checked) {
                      formik.setFieldValue('stock_partage_ecom', true);
                    }
                  }}
                  className="w-4 h-4 text-blue-600 border-2 border-gray-300 rounded focus:ring-blue-500 transition-colors"
                />
                <span className="text-sm font-medium text-gray-700">Publié E-com</span>
              </label>

              <label className="flex items-center gap-2.5 cursor-pointer px-3 py-2 rounded-lg hover:bg-white border border-transparent hover:border-gray-200 transition-all">
                <input
                  type="checkbox"
                  name="stock_partage_ecom"
                  checked={formik.values.stock_partage_ecom}
                  onChange={formik.handleChange}
                  className="w-4 h-4 text-blue-600 border-2 border-gray-300 rounded focus:ring-blue-500 transition-colors"
                />
                <span className="text-sm font-medium text-gray-700">Stock partagé E-com</span>
              </label>
              </div>
              {(formik.values.stock_partage_ecom || formik.values.ecom_published) && (
                <div className="flex flex-col gap-1">
                  <div className="flex items-center gap-2">
                    <label htmlFor="stock_partage_ecom_qty" className="text-sm text-gray-700">
                      Quantité partagée
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      id="stock_partage_ecom_qty"
                      name="stock_partage_ecom_qty"
                      value={String(formik.values.stock_partage_ecom_qty ?? 0)}
                      onChange={(e) => {
                        const v = e.target.value;
                        if (!/^\d*$/.test(v)) return;
                        const newQty = v ? Number(v) : 0;
                        formik.setFieldValue('stock_partage_ecom_qty', newQty);
                        formik.setFieldTouched('stock_partage_ecom_qty', true, false);
                        
                        // Valider immédiatement et afficher l'erreur
                        const totalQty = (formik.values.est_service || (formik.values as any).non_stockable) ? 0 : toNonNegativeNum(formik.values.quantite ?? 0);
                        if (newQty > totalQty) {
                          formik.setFieldError('stock_partage_ecom_qty', 'La quantité partagée ne peut pas dépasser la quantité totale');
                        } else {
                          formik.setFieldError('stock_partage_ecom_qty', undefined);
                        }
                      }}
                      onBlur={() => formik.setFieldTouched('stock_partage_ecom_qty', true)}
                      className="w-24 px-2.5 py-1.5 text-sm font-medium border-2 border-gray-200 rounded-lg bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                    />
                    <span className="text-xs text-gray-600">
                      / {(formik.values.est_service || (formik.values as any).non_stockable) ? 0 : toNum(formik.values.quantite)} disponible
                    </span>
                  </div>
                  {formik.errors.stock_partage_ecom_qty && (
                    <span className="text-xs text-red-600">
                      {String(formik.errors.stock_partage_ecom_qty)}
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Calculs automatiques des prix — masqué si snapshots existent */}
          <div className="mt-6 p-5 bg-gradient-to-br from-gray-50 to-white rounded-xl border border-gray-200 shadow-sm">
            <h3 className="text-base font-bold text-gray-900 mb-4">Calculs automatiques des prix</h3>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {/* Coût de revient */}
              {showInternalPrices && (<div className="space-y-2">
                <label htmlFor="cout_revient_pourcentage" className="block text-xs font-semibold text-gray-600 uppercase tracking-wide">
                  Coût de revient
                </label>
                <div className="flex items-center space-x-2">
                  <input
                    type="text"
                    inputMode="decimal"
                    pattern="[0-9]*[.,]?[0-9]*"
                    id="cout_revient_pourcentage"
                    name="cout_revient_pourcentage"
                    value={String(formik.values.cout_revient_pourcentage ?? '')}
                    disabled={hasProductSnapshots || !canEditCoutRevient}
                    onChange={(e) => {
                      if (hasProductSnapshots || !canEditCoutRevient) return;
                      void setNonNegativeFieldValue('cout_revient_pourcentage', e.target.value);
                    }}
                    onBlur={() => {
                      if (hasProductSnapshots || !canEditCoutRevient) return;
                      void commitNonNegativeFieldValue('cout_revient_pourcentage', formik.values.cout_revient_pourcentage, 0);
                    }}
                    className={`w-20 px-2.5 py-1.5 text-sm font-medium border-2 border-gray-200 rounded-lg transition-all ${hasProductSnapshots || !canEditCoutRevient ? 'bg-gray-100 text-gray-500 cursor-not-allowed' : 'bg-gray-50/50 focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500'}`}
                  />
                  <span className="text-sm text-gray-600">%</span>
                </div>
                <div className="text-lg font-semibold text-gray-900 bg-white px-3 py-2 rounded-xl border-2 border-gray-200 shadow-sm">
                  <input
                    type="text"
                    inputMode="decimal"
                    value={priceRaw.cout_revient}
                    disabled={hasProductSnapshots || !canEditCoutRevient}
                    onFocus={() => { priceEditingRef.current = 'cout_revient'; }}
                    onChange={(e) => {
                      if (hasProductSnapshots || !canEditCoutRevient) return;
                      const v = e.target.value;
                      if (!isDecimalLike(v)) return;
                      setPriceRaw((prev) => ({ ...prev, cout_revient: v }));
                      const val = Math.max(0, parseFloat(normalizeDecimal(v)) || 0);
                      const prixA = toNonNegativeNum(formik.values.prix_achat) || 0;
                      if (prixA > 0) {
                        const pct = (val / prixA - 1) * 100;
                        formik.setFieldValue('cout_revient_pourcentage', Number(Math.max(0, pct).toFixed(4)));
                      }
                      setDynamicPrices((prev) => ({ ...prev, cout_revient: val }));
                    }}
                    onBlur={() => {
                      if (hasProductSnapshots || !canEditCoutRevient) return;
                      priceEditingRef.current = null;
                      const val = Math.max(0, parseFloat(normalizeDecimal(priceRaw.cout_revient)) || 0);
                      setPriceRaw((prev) => ({ ...prev, cout_revient: formatNumber(val) }));
                    }}
                    className={`w-full text-right bg-transparent border-0 focus:outline-none ${hasProductSnapshots || !canEditCoutRevient ? 'cursor-not-allowed text-gray-500' : ''}`}
                  />
                  <div className="text-xs text-gray-500">DH</div>
                </div>
              </div>)}

              {/* Prix gros */}
              {currentUserRole === 'PDG' && (<div className="space-y-2">
                <label htmlFor="prix_gros_pourcentage" className="block text-xs font-semibold text-gray-600 uppercase tracking-wide">
                  Prix gros
                </label>
                <div className="flex items-center space-x-2">
                  <input
                    type="text"
                    inputMode="decimal"
                    pattern="[0-9]*[.,]?[0-9]*"
                    id="prix_gros_pourcentage"
                    name="prix_gros_pourcentage"
                    value={String(formik.values.prix_gros_pourcentage ?? '')}
                    disabled={hasProductSnapshots}
                    onChange={(e) => {
                      if (hasProductSnapshots) return;
                      void setNonNegativeFieldValue('prix_gros_pourcentage', e.target.value);
                    }}
                    onBlur={() => {
                      if (hasProductSnapshots) return;
                      void commitNonNegativeFieldValue('prix_gros_pourcentage', formik.values.prix_gros_pourcentage, 0);
                    }}
                    className={`w-20 px-2.5 py-1.5 text-sm font-medium border-2 border-gray-200 rounded-lg transition-all ${hasProductSnapshots ? 'bg-gray-100 text-gray-500 cursor-not-allowed' : 'bg-gray-50/50 focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500'}`}
                  />
                  <span className="text-sm text-gray-600">%</span>
                </div>
                <div className="text-lg font-semibold text-gray-900 bg-white px-3 py-2 rounded-xl border-2 border-gray-200 shadow-sm">
                  <input
                    type="text"
                    inputMode="decimal"
                    value={priceRaw.prix_gros}
                    disabled={hasProductSnapshots}
                    onFocus={() => { priceEditingRef.current = 'prix_gros'; }}
                    onChange={(e) => {
                      if (hasProductSnapshots) return;
                      const v = e.target.value;
                      if (!isDecimalLike(v)) return;
                      setPriceRaw((prev) => ({ ...prev, prix_gros: v }));
                      const val = Math.max(0, parseFloat(normalizeDecimal(v)) || 0);
                      const prixA = toNonNegativeNum(formik.values.prix_achat) || 0;
                      if (prixA > 0) {
                        const pct = (val / prixA - 1) * 100;
                        formik.setFieldValue('prix_gros_pourcentage', Number(Math.max(0, pct).toFixed(4)));
                      }
                      setDynamicPrices((prev) => ({ ...prev, prix_gros: val }));
                    }}
                    onBlur={() => {
                      if (hasProductSnapshots) return;
                      priceEditingRef.current = null;
                      const val = Math.max(0, parseFloat(normalizeDecimal(priceRaw.prix_gros)) || 0);
                      setPriceRaw((prev) => ({ ...prev, prix_gros: formatNumber(val) }));
                    }}
                    className={`w-full text-right bg-transparent border-0 focus:outline-none ${hasProductSnapshots ? 'cursor-not-allowed text-gray-500' : ''}`}
                  />
                  <div className="text-xs text-gray-500">DH</div>
                </div>
              </div>)}

              {SHOW_COMMERCIAL_PRICE_INPUTS && currentUserRole === 'PDG' && (['prix_commercial', 'prix_commercial_2'] as const).map((field, index) => (
                <div key={field} className="space-y-2">
                  <label htmlFor={field} className="block text-xs font-semibold uppercase tracking-wide text-indigo-800">{index === 0 ? 'Prix commercial' : 'Prix commercial 2'}</label>
                  <input id={field} name={field} type="number" min="0" step="0.000001" value={(formik.values as any)[field] ?? ''} onChange={e => formik.setFieldValue(field, e.target.value)} onBlur={formik.handleBlur} placeholder="Non défini" className="w-full rounded-xl border-2 border-indigo-100 bg-white px-3 py-2 text-right text-lg font-semibold text-gray-900 focus:border-indigo-500 focus:outline-none" />
                  <p className="text-xs text-gray-500">DH · tarif réservé au PDG</p>
                </div>
              ))}

              {/* Prix de vente */}
              <div className="space-y-2">
                <label htmlFor="prix_vente_pourcentage" className="block text-xs font-semibold text-gray-600 uppercase tracking-wide">
                  Prix de vente
                </label>
                {showInternalPrices && (<div className="flex items-center space-x-2">
                  <input
                    type="text"
                    inputMode="decimal"
                    pattern="[0-9]*[.,]?[0-9]*"
                    id="prix_vente_pourcentage"
                    name="prix_vente_pourcentage"
                    value={String(formik.values.prix_vente_pourcentage ?? '')}
                    onChange={(e) => {
                      void setNonNegativeFieldValue('prix_vente_pourcentage', e.target.value);
                    }}
                    onBlur={() => {
                      void commitNonNegativeFieldValue('prix_vente_pourcentage', formik.values.prix_vente_pourcentage, 0);
                    }}
                    className="w-20 px-2.5 py-1.5 text-sm font-medium border-2 border-gray-200 rounded-lg bg-gray-50/50 focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                  />
                  <span className="text-sm text-gray-600">%</span>
                </div>)}
                <div className="text-lg font-semibold text-gray-900 bg-white px-3 py-2 rounded-xl border-2 border-gray-200 shadow-sm">
                  <input
                    type="text"
                    inputMode="decimal"
                    value={priceRaw.prix_vente}
                    onFocus={() => { priceEditingRef.current = 'prix_vente'; }}
                    onChange={(e) => {
                      const v = e.target.value;
                      if (!isDecimalLike(v)) return;
                      setPriceRaw((prev) => ({ ...prev, prix_vente: v }));
                      const val = Math.max(0, parseFloat(normalizeDecimal(v)) || 0);
                      const prixA = toNonNegativeNum(formik.values.prix_achat) || 0;
                      if (prixA > 0) {
                        const pct = (val / prixA - 1) * 100;
                        formik.setFieldValue('prix_vente_pourcentage', Number(Math.max(0, pct).toFixed(4)));
                      }
                      setDynamicPrices((prev) => ({ ...prev, prix_vente: val }));
                    }}
                    onBlur={() => {
                      priceEditingRef.current = null;
                      const val = Math.max(0, parseFloat(normalizeDecimal(priceRaw.prix_vente)) || 0);
                      setPriceRaw((prev) => ({ ...prev, prix_vente: formatNumber(val) }));
                    }}
                    className="w-full text-right bg-transparent border-0 focus:outline-none"
                  />
                  <div className="text-xs text-gray-500">DH</div>
                </div>
              </div>

              {/* Prix de vente 2 */}
              <div className="space-y-2">
                <label htmlFor="prix_vente_2" className="block text-xs font-semibold text-gray-600 uppercase tracking-wide">
                  Prix vente 2
                </label>
                <div className="flex items-center space-x-2 min-h-[34px]">
                  <span className="text-xs text-gray-500">Manuel</span>
                </div>
                <div className="text-lg font-semibold text-gray-900 bg-white px-3 py-2 rounded-xl border-2 border-gray-200 shadow-sm">
                  <input
                    type="text"
                    inputMode="decimal"
                    name="prix_vente_2"
                    value={String((formik.values as any).prix_vente_2 ?? '')}
                    onChange={(e) => {
                      void setNonNegativeFieldValue('prix_vente_2', e.target.value);
                    }}
                    onBlur={() => {
                      void commitNonNegativeFieldValue('prix_vente_2', (formik.values as any).prix_vente_2, 0);
                    }}
                    className="w-full text-right bg-transparent border-0 focus:outline-none"
                  />
                  <div className="text-xs text-gray-500">DH</div>
                </div>
              </div>
              <div className="space-y-2">
                <label htmlFor="prix_vente_3" className="block text-xs font-semibold text-gray-600 uppercase tracking-wide">Prix vente 3</label>
                <div className="flex items-center min-h-[34px] text-xs text-gray-500">PV2 − 3 % · automatique</div>
                <div className="text-lg font-semibold text-gray-900 bg-gray-50 px-3 py-2 rounded-xl border-2 border-gray-200 shadow-sm">
                  <input id="prix_vente_3" type="text" readOnly value={calculateSalePrice3((formik.values as any).prix_vente_2)} className="w-full text-right bg-transparent border-0 focus:outline-none" />
                  <div className="text-xs text-gray-500">DH</div>
                </div>
              </div>
            </div>
          </div>

            {/* Snapshot accordion produit — masqué si variantes obligatoires */}
            {editingProduct && !(formik.values as any).isObligatoireVariant && (
                <div className="mt-4 md:col-span-2 w-full rounded-xl border-2 border-blue-300 bg-gradient-to-b from-blue-50 to-white p-4 shadow-sm">
                  <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
                    <h4 className="text-base font-bold text-blue-900 flex items-center gap-2">
                      <Package size={18} />
                      Historique des achats <span className="text-sm font-normal text-blue-600">({Array.isArray(productSnapshotRows) ? productSnapshotRows.length : 0})</span>
                    </h4>
                    <div className="flex items-center gap-2 flex-wrap">
                      {/* Bulk prix vente input — visible when multiple visible snapshots */}
                      {Array.isArray(productSnapshotRows) && productSnapshotRows.length > 1 && (
                        <div className="flex items-center gap-3 flex-wrap">
                          <div className="flex items-center gap-1.5">
                            <label className="text-xs font-semibold text-gray-600 whitespace-nowrap">Prix vente tous:</label>
                            <input
                              type="text"
                              inputMode="decimal"
                              placeholder="0"
                              value={bulkSnapshotSalePrice}
                              className="w-24 px-2.5 py-1.5 text-sm font-medium border-2 border-blue-300 rounded-lg bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  applySalePriceToVisibleSnapshots();
                                }
                              }}
                              onChange={(e) => {
                                // Also apply on change (live) for better UX
                                const rawValue = e.target.value;
                                setBulkSnapshotSalePrice(rawValue);
                                const val = parseFloat(String(rawValue).replace(',', '.'));
                                if (!Number.isFinite(val) || val < 0) return;
                                const updates: Record<number, any> = {};
                                productSnapshotRows!.forEach((snap: any) => {
                                  const pa = parseFloat(String(
                                    snapshotEdits[snap.id]?.prix_achat !== undefined ? snapshotEdits[snap.id].prix_achat : snap.prix_achat
                                  ).replace(',', '.')) || 0;
                                  const pctVal = pa > 0 ? parseFloat(((val / pa - 1) * 100).toFixed(2)) : 0;
                                  updates[snap.id] = {
                                    ...(snapshotEdits[snap.id] || {}),
                                    prix_vente: String(val),
                                    prix_vente_pourcentage: String(pctVal),
                                  };
                                });
                                setSnapshotEdits(prev => ({ ...prev, ...updates }));
                              }}
                            />
                            <span className="text-xs text-gray-500">DH</span>
                            <button
                              type="button"
                              onClick={applySalePriceToVisibleSnapshots}
                              className="rounded-lg bg-blue-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
                            >
                              Appliquer à tous
                            </button>
                          </div>

                          <div className="flex items-center gap-1.5">
                            <label className="text-xs font-semibold text-gray-600 whitespace-nowrap">Prix vente 2 tous:</label>
                            <input
                              type="text"
                              inputMode="decimal"
                              placeholder="0"
                              value={bulkSnapshotSalePrice2}
                              className="w-24 px-2.5 py-1.5 text-sm font-medium border-2 border-indigo-300 rounded-lg bg-white focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-all"
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  applySalePrice2ToVisibleSnapshots();
                                }
                              }}
                              onChange={(e) => {
                                const rawValue = e.target.value;
                                setBulkSnapshotSalePrice2(rawValue);
                                applySalePrice2ToVisibleSnapshots(rawValue);
                              }}
                            />
                            <span className="text-xs text-gray-500">DH</span>
                            <button
                              type="button"
                              onClick={() => applySalePrice2ToVisibleSnapshots()}
                              className="rounded-lg bg-indigo-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
                            >
                              Appliquer à tous
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="space-y-2">
                    {Array.isArray(productSnapshotRows) && productSnapshotRows.length > 0 ? productSnapshotRows.map((s: any) => {
                      const isOpen = expandedSnapshots.has(s.id);
                      const hasEdits = !!snapshotEdits[s.id];
                      return (
                        <div key={String(s.id)} className={`rounded-lg border-2 transition-all ${
                          hasEdits ? 'border-orange-400 bg-orange-50/50 shadow-md' : 'border-gray-200 bg-white shadow-sm'
                        }`}>
                          <button
                            type="button"
                            onClick={() => toggleSnapshotExpanded(s.id)}
                            className="w-full flex items-center justify-between px-4 py-3 text-left hover:bg-blue-50/40 rounded-t-lg transition-colors"
                          >
                            <div className="flex items-center gap-3 flex-wrap">
                              {isOpen ? <ChevronDown size={18} className="text-blue-600" /> : <ChevronRight size={18} className="text-gray-400" />}
                              <span className="px-2 py-0.5 rounded-md bg-gray-800 text-white text-xs font-mono font-semibold" title="ID du snapshot">Snapshot #{s.id}</span>
                              {s.bon_commande_id && <span className="text-sm font-bold text-gray-800">Bon #{s.bon_commande_id}</span>}
                              <span className="text-sm text-gray-500">{String(s.created_at ?? '').slice(0, 10)}</span>
                              <span className="px-2.5 py-1 bg-blue-100 text-blue-800 rounded-full text-sm font-semibold">
                                Qte: {formatNumber(Number(getSnapshotEditValue(s, 'quantite')))}
                              </span>
                              {showInternalPrices && (<span className="px-2.5 py-1 bg-green-100 text-green-800 rounded-full text-sm font-medium">
                                Achat: {formatNumber(Number(getSnapshotEditValue(s, 'prix_achat')))} DH
                              </span>)}
                              {hasEdits && <span className="px-2 py-0.5 bg-orange-200 text-orange-800 rounded-full text-xs font-bold">modifié</span>}
                            </div>
                          </button>
                          {isOpen && (
                            <div className="px-4 pb-4 pt-2 border-t-2 border-gray-100">
                              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                                {[
                                  { key: 'quantite', label: 'Quantité' },
                                  { key: 'prix_achat', label: 'Prix Achat' },
                                  { key: 'cout_revient', label: 'Coût Revient' },
                                  { key: 'cout_revient_pourcentage', label: '% Coût Rev.' },
                                  { key: 'prix_gros', label: 'Prix Gros' },
                                  { key: 'prix_gros_pourcentage', label: '% Gros' },
                                  { key: 'prix_vente', label: 'Prix Vente' },
                                  { key: 'prix_vente_pourcentage', label: '% Vente' },
                                  { key: 'prix_vente_2', label: 'Prix Vente 2' },
                                  { key: 'prix_vente_3', label: 'Prix Vente 3 · PV2 − 3 %' },
                                ].filter(({ key }) => (currentUserRole === 'PDG' || !key.startsWith('prix_gros')) && (showInternalPrices || !isInternalPriceField(key))).map(({ key, label }) => (
                                  <div key={key}>
                                    <label className="block text-xs font-semibold text-gray-600 mb-1">{label}</label>
                                    <input
                                      type="text"
                                      inputMode="decimal"
                                      value={getSnapshotEditValue(s, key)}
                                      readOnly={key === 'prix_vente_3'}
                                      disabled={key === 'prix_vente_3' || (!canEditHistoryCostWholesale && isHistoryCostWholesaleField(key))}
                                      onChange={(e) => { if (key !== 'prix_vente_3') handleSnapshotFieldChange(s, key, e.target.value); }}
                                      onBlur={() => {
                                        if (key !== 'quantite') return;
                                        setSnapshotEditField(s.id, key, String(Math.max(0, toNum(getSnapshotEditValue(s, key)))));
                                      }}
                                      className={`w-full px-3 py-2 text-sm font-medium border-2 rounded-lg focus:ring-2 focus:ring-blue-400 focus:border-blue-400 transition-colors ${
                                        !canEditHistoryCostWholesale && isHistoryCostWholesaleField(key)
                                          ? 'border-gray-200 bg-gray-100 text-gray-500 cursor-not-allowed'
                                          :
                                        snapshotEdits[s.id]?.[key] !== undefined ? 'border-orange-400 bg-orange-50' : 'border-gray-200 bg-white'
                                      }`}
                                    />
                                      {key !== 'quantite' && (canEditHistoryCostWholesale || !isHistoryCostWholesaleField(key)) && (
                                        <button type="button"
                                          onClick={() => setSnapshotEdits(previous => bulkSnapshotPrices(productSnapshotRowsRaw || [], s, key, previous, canEditHistoryCostWholesale))}
                                          aria-label={`Appliquer ${label} de l’achat ${s.id} à tout l’historique du produit`}
                                          title={key === 'prix_vente_3' ? 'Appliquer ce PV3 à tout cet historique via PV2' : 'Appliquer cette valeur à tous les achats de cette fiche, lots épuisés compris'}
                                          className="mt-1.5 text-xs font-semibold text-indigo-700 hover:text-indigo-900 hover:underline">
                                          Appliquer à tout l’historique
                                        </button>
                                      )}
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    }) : (
                      <div className="text-center py-6 text-gray-400">
                        <Package size={32} className="mx-auto mb-2 opacity-40" />
                        <p className="text-sm">Aucun historique d'achat</p>
                        <p className="text-xs mt-1">Les snapshots seront créés lors de la validation d'un bon de commande</p>
                      </div>
                    )}
                  </div>
                </div>
              )}

            {/* Image du produit */}
            <div>
              <label htmlFor="image" className="block text-xs font-semibold text-gray-600 uppercase tracking-wide mb-1.5">
                Image du produit
              </label>
              <input
                id="image"
                type="file"
                accept="image/*"
                onChange={handleFileChange}
                className="w-full px-3.5 py-2.5 text-sm border-2 border-gray-200 rounded-xl bg-gray-50/50 focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all placeholder:text-gray-400"
              />
              {/* Aperçu image principale (nouvelle sélection ou existante) */}
              <div className="mt-3">
                {selectedFile ? (
                  <div className="inline-block relative border rounded p-1">
                    <img
                      src={URL.createObjectURL(selectedFile)}
                      alt="aperçu principale"
                      className="w-24 h-24 object-cover rounded"
                    />
                    <button
                      type="button"
                      onClick={() => setSelectedFile(null)}
                      className="absolute top-1 right-1 text-xs px-1.5 py-0.5 rounded bg-red-600 text-white"
                      title="Retirer la nouvelle image"
                    >
                      Retirer
                    </button>
                  </div>
                ) : (
                  baseEdit && (baseEdit as any).image_url ? (
                    <div className={`inline-block relative border rounded p-1 ${deleteMainImage ? 'opacity-50' : ''}`}>
                      <img
                        src={toBackendUrl((baseEdit as any).image_url)}
                        alt="image principale"
                        className="w-24 h-24 object-cover rounded"
                      />
                      <button
                        type="button"
                        onClick={() => setDeleteMainImage((value) => !value)}
                        className={`absolute top-1 right-1 text-xs px-1.5 py-0.5 rounded text-white ${deleteMainImage ? 'bg-gray-600' : 'bg-red-600'}`}
                        title={deleteMainImage ? 'Annuler la suppression' : "Supprimer l'image principale"}
                      >
                        {deleteMainImage ? 'Annuler' : 'Suppr'}
                      </button>
                    </div>
                  ) : null
                )}
              </div>
            </div>

            {/* Galerie d'images */}
            <div className="md:col-span-2">
              <label className="block text-xs font-semibold text-gray-600 uppercase tracking-wide mb-2">Galerie d'images</label>
              {(
                (baseEdit && (baseEdit as any).image_url) ||
                (baseEdit && Array.isArray((baseEdit as any).gallery) && (baseEdit as any).gallery.length > 0)
              ) && (
                <div className="mb-3">
                  <div className="text-xs text-gray-600 mb-1">Images existantes</div>
                  <div className="flex flex-wrap gap-3">
                    {baseEdit && (baseEdit as any).image_url && (
                      <div className={`relative border rounded p-1 ${deleteMainImage ? 'opacity-50' : ''}`}>
                        <img
                          src={toBackendUrl((baseEdit as any).image_url)}
                          alt="image principale"
                          className="w-24 h-24 object-cover rounded"
                        />
                        <div className="absolute bottom-1 left-1 text-[10px] bg-black/60 text-white rounded px-1">Principale</div>
                      </div>
                    )}
                    {Array.isArray((baseEdit as any)?.gallery) && (baseEdit as any).gallery.map((img: any) => {
                      const isMarked = deletedGalleryIds.includes(img.id);
                      return (
                        <div key={img.id} className={`relative border rounded p-1 ${isMarked ? 'opacity-50' : ''}`}>
                          <img
                            src={toBackendUrl(img.image_url)}
                            alt="product"
                            className="w-24 h-24 object-cover rounded"
                          />
                          <button
                            type="button"
                            onClick={() => toggleDeleteExistingGallery(img.id)}
                            className={`absolute top-1 right-1 text-xs px-1.5 py-0.5 rounded ${isMarked ? 'bg-gray-600 text-white' : 'bg-red-600 text-white'}`}
                            title={isMarked ? 'Annuler la suppression' : 'Supprimer cette image'}
                          >
                            {isMarked ? 'Annuler' : 'Suppr'}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
              <div className="mb-2">
                <input
                  id="gallery"
                  type="file"
                  multiple
                  accept="image/*"
                  onChange={handleGalleryChange}
                  className="w-full px-3.5 py-2.5 text-sm border-2 border-gray-200 rounded-xl bg-gray-50/50 focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all placeholder:text-gray-400"
                />
              </div>
              {galleryFiles.length > 0 && (
                <div>
                  <div className="text-xs text-gray-600 mb-1">Nouvelles images sélectionnées</div>
                  <div className="flex flex-wrap gap-3">
                    {galleryFiles.map((file, idx) => (
                      <div key={idx} className="relative border rounded p-1">
                        <img
                          src={URL.createObjectURL(file)}
                          alt="new"
                          className="w-24 h-24 object-cover rounded"
                        />
                        <button
                          type="button"
                          onClick={() => removeNewGalleryFile(idx)}
                          className="absolute top-1 right-1 text-xs px-1.5 py-0.5 rounded bg-red-600 text-white"
                          title="Retirer cette image"
                        >
                          Retirer
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

          {/* Unités de mesure */}
          <div className="mt-6 p-5 bg-gradient-to-br from-gray-50 to-white rounded-xl border border-gray-200 shadow-sm">
            <div className="flex justify-between items-center mb-4">
              <h3 className="text-base font-bold text-gray-900">Unités de mesure</h3>
              <div className="flex items-center gap-2">
                <label className="text-xs font-semibold text-gray-600 uppercase tracking-wide">Unité de base:</label>
                <select
                  name="base_unit"
                  value={formik.values.base_unit}
                  onChange={formik.handleChange}
                  className="px-2.5 py-1.5 text-sm border-2 border-gray-200 rounded-lg bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                >
                  <option value="u">Unité (u)</option>
                  <option value="kg">Kilogramme (kg)</option>
                  <option value="m3">Mètre cube (m3)</option>
                  <option value="l">Litre (l)</option>
                  <option value="m">Mètre (m)</option>
                  <option value="m2">Mètre carré (m2)</option>
                </select>
              </div>
            </div>
            
            <FormikProvider value={formik}>
              <FieldArray
                name="units"
                render={arrayHelpers => (
                  <div className="space-y-4">
                    {formik.values.units && formik.values.units.length > 0 ? (
                      formik.values.units.map((unit: any, index: number) => (
                        <div key={index} className="flex gap-4 items-start bg-white p-4 rounded-xl border-2 border-gray-200 shadow-sm">
                          <div className="flex-1 grid grid-cols-1 md:grid-cols-4 gap-4">
                            <div>
                              <label className="block text-xs font-medium text-gray-500 mb-1">Nom (ex: Sac 25kg)</label>
                              <input
                                name={`units.${index}.unit_name`}
                                value={unit.unit_name}
                                onChange={formik.handleChange}
                                className="w-full px-2.5 py-1.5 text-sm border-2 border-gray-200 rounded-lg bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                                placeholder="Nom de l'unité"
                              />
                              {asStringError(((formik.errors.units as any)?.[index] as any)?.unit_name) && (
                                <p className="mt-1 text-xs text-red-600">{asStringError(((formik.errors.units as any)?.[index] as any)?.unit_name)}</p>
                              )}
                            </div>
                            <div>
                              <label className="block text-xs font-medium text-gray-500 mb-1">
                                Facteur de conversion (1 {unit.unit_name || 'unité'} = {unit.conversion_factor || '...'} {formik.values.base_unit})
                              </label>
                              <input
                                type="number"
                                name={`units.${index}.conversion_factor`}
                                value={unit.conversion_factor}
                                onChange={(e) => {
                                  if (!setNonNegativeFieldValue(`units.${index}.conversion_factor`, e.target.value)) return;
                                }}
                                onBlur={() => {
                                  const current = (formik.values.units?.[index] as any)?.conversion_factor;
                                  const nextValue = current === '' || current == null ? 1 : Math.max(1e-12, toNonNegativeNum(current));
                                  formik.setFieldValue(`units.${index}.conversion_factor`, nextValue);
                                }}
                                className="w-full px-2.5 py-1.5 text-sm border-2 border-gray-200 rounded-lg bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                                placeholder="1.0"
                                step="any"
                                min={1e-12}
                              />
                              {asStringError(((formik.errors.units as any)?.[index] as any)?.conversion_factor) && (
                                <p className="mt-1 text-xs text-red-600">{asStringError(((formik.errors.units as any)?.[index] as any)?.conversion_factor)}</p>
                              )}
                            </div>

                            <div>
                              <label className="block text-xs font-medium text-gray-500 mb-1">Prix vente ({unit.unit_name || 'unité'})</label>
                              {(() => {
                                const isAuto = (unit as any).prix_vente === '' || (unit as any).prix_vente === null || (unit as any).prix_vente === undefined;
                                const factor = toNum((unit as any).conversion_factor) || 1;
                                const basePv = Number((dynamicPrices as any).prix_vente || 0) || 0;
                                const computed = Number((basePv * factor).toFixed(2));
                                return (
                                  <div className="flex flex-col gap-1">
                                    <label className="inline-flex items-center gap-2 text-xs text-gray-600 select-none">
                                      <input
                                        type="checkbox"
                                        checked={isAuto}
                                        onChange={(e) => {
                                          if (e.target.checked) {
                                            formik.setFieldValue(`units.${index}.prix_vente`, '');
                                            formik.setFieldValue(`units.${index}.facteur_isNormal`, 1);
                                          } else {
                                            formik.setFieldValue(`units.${index}.prix_vente`, String(computed));
                                            formik.setFieldValue(`units.${index}.facteur_isNormal`, 0);
                                          }
                                        }}
                                      />
                                      Auto (prix = base × facteur)
                                    </label>
                                    <div className="flex items-center gap-2">
                                      <input
                                        type="number"
                                        name={`units.${index}.prix_vente`}
                                        value={isAuto ? computed : ((unit as any).prix_vente ?? '')}
                                        onChange={(e) => {
                                          if (!setNonNegativeFieldValue(`units.${index}.prix_vente`, e.target.value, '')) return;
                                          // When user types manually => switch off auto by storing a value
                                          formik.setFieldValue(`units.${index}.facteur_isNormal`, 0);
                                        }}
                                        onBlur={() => {
                                          const current = (formik.values.units?.[index] as any)?.prix_vente;
                                          void commitNonNegativeFieldValue(`units.${index}.prix_vente`, current, '');
                                        }}
                                        disabled={isAuto}
                                        className={`w-full px-2.5 py-1.5 text-sm border-2 border-gray-200 rounded-lg transition-all ${isAuto ? 'bg-gray-100/80 text-gray-600' : 'bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500'}`}
                                        placeholder="Auto"
                                        step="0.01"
                                        min={0}
                                      />
                                      <span className="text-xs text-gray-500">DH</span>
                                    </div>
                                    {asStringError(((formik.errors.units as any)?.[index] as any)?.prix_vente) && (
                                      <p className="mt-1 text-xs text-red-600">{asStringError(((formik.errors.units as any)?.[index] as any)?.prix_vente)}</p>
                                    )}
                                  </div>
                                );
                              })()}
                            </div>
                            <div>
                              <label className="block text-xs font-medium text-gray-500 mb-1">Prix vente 2 ({unit.unit_name || 'unité'})</label>
                              {(() => {
                                const isAuto = (unit as any).prix_vente_2 === '' || (unit as any).prix_vente_2 === null || (unit as any).prix_vente_2 === undefined;
                                const factor = toNum((unit as any).conversion_factor) || 1;
                                const basePv = Number((formik.values as any).prix_vente_2 || 0) || 0;
                                const computed = Number((basePv * factor).toFixed(2));
                                return (
                                  <div className="flex flex-col gap-1">
                                    <label className="inline-flex items-center gap-2 text-xs text-gray-600 select-none">
                                      <input
                                        type="checkbox"
                                        checked={isAuto}
                                        onChange={(e) => {
                                          if (e.target.checked) {
                                            formik.setFieldValue(`units.${index}.prix_vente_2`, '');
                                          } else {
                                            formik.setFieldValue(`units.${index}.prix_vente_2`, String(computed));
                                          }
                                        }}
                                      />
                                      Auto (prix = base × facteur)
                                    </label>
                                    <div className="flex items-center gap-2">
                                      <input
                                        type="number"
                                        name={`units.${index}.prix_vente_2`}
                                        value={isAuto ? computed : ((unit as any).prix_vente_2 ?? '')}
                                        onChange={(e) => {
                                          if (!setNonNegativeFieldValue(`units.${index}.prix_vente_2`, e.target.value, '')) return;
                                        }}
                                        onBlur={() => {
                                          const current = (formik.values.units?.[index] as any)?.prix_vente_2;
                                          void commitNonNegativeFieldValue(`units.${index}.prix_vente_2`, current, '');
                                        }}
                                        disabled={isAuto}
                                        className={`w-full px-2.5 py-1.5 text-sm border-2 border-gray-200 rounded-lg transition-all ${isAuto ? 'bg-gray-100/80 text-gray-600' : 'bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500'}`}
                                        placeholder="Auto"
                                        step="0.01"
                                        min={0}
                                      />
                                      <span className="text-xs text-gray-500">DH</span>
                                    </div>
                                    {asStringError((formik.errors.units?.[index] as any)?.prix_vente_2) && (
                                      <p className="mt-1 text-xs text-red-600">{asStringError((formik.errors.units?.[index] as any)?.prix_vente_2)}</p>
                                    )}
                                  </div>
                                );
                              })()}
                            </div>
                            <div>
                              <label className="block text-xs font-medium text-violet-700 mb-1">Prix vente 3 ({unit.unit_name || 'unité'})</label>
                              <input type="text" readOnly aria-label={`Prix vente 3 de ${unit.unit_name || 'unité'}`}
                                value={calculateSalePrice3(unit.prix_vente_2 == null || unit.prix_vente_2 === '' ? toNonNegativeNum((formik.values as any).prix_vente_2) * (toNum(unit.conversion_factor) || 1) : unit.prix_vente_2)}
                                title="PV3 = PV2 − 3 %" className="w-full px-2.5 py-1.5 text-sm border-2 border-violet-100 rounded-lg bg-violet-50 text-violet-900" />
                            </div>
                            
                          </div>
                          <button
                            type="button"
                            onClick={() => arrayHelpers.remove(index)}
                            className="text-red-400 hover:text-red-600 mt-6 p-1.5 rounded-lg hover:bg-red-50 transition-colors"
                          >
                            <Trash2 size={18} />
                          </button>
                        </div>
                      ))
                    ) : (
                      <p className="text-sm text-gray-500 italic">Aucune unité supplémentaire définie.</p>
                    )}
                    
                    <button
                      type="button"
                      onClick={() => {
                        arrayHelpers.push({
                          unit_name: '',
                          conversion_factor: 1,
                          prix_vente: '',
                          prix_vente_2: '',
                          facteur_isNormal: 1,
                          is_default: false
                        });
                      }}
                      className="flex items-center gap-2 text-sm text-white bg-blue-600 hover:bg-blue-700 font-semibold mt-3 px-4 py-2 rounded-lg shadow-sm transition-colors"
                    >
                      <Plus size={16} /> Ajouter une unité
                    </button>
                  </div>
                )}
              />
            </FormikProvider>
          </div>

          {/* Variantes */}
          <div className="mt-6 p-5 bg-gradient-to-br from-gray-50 to-white rounded-xl border border-gray-200 shadow-sm">
            <div className="flex flex-wrap justify-between items-center gap-3 mb-4">
              <div className="flex items-center gap-2">
                <h3 className="text-base font-bold text-gray-900">Variantes du produit</h3>
                <span className="px-2 py-0.5 rounded-full bg-gray-200 text-gray-700 text-xs font-semibold">
                  {Array.isArray(formik.values.variants) ? formik.values.variants.length : 0}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                {Array.isArray(formik.values.variants) && formik.values.variants.length > 1 && (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setVariantOpenOverrides(Object.fromEntries(formik.values.variants.map((v: any, i: number) => [getVariantCardKey(v, i), true])))}
                      className="flex items-center gap-1 px-2 py-1 text-xs font-medium text-gray-600 rounded-md hover:bg-gray-100"
                    >
                      <ChevronsUpDown size={14} /> Tout déplier
                    </button>
                    <button
                      type="button"
                      onClick={() => setVariantOpenOverrides(Object.fromEntries(formik.values.variants.map((v: any, i: number) => [getVariantCardKey(v, i), false])))}
                      className="flex items-center gap-1 px-2 py-1 text-xs font-medium text-gray-600 rounded-md hover:bg-gray-100"
                    >
                      <ChevronsDownUp size={14} /> Tout replier
                    </button>
                  </div>
                )}
                <label className="flex items-center gap-2 text-sm text-gray-700 font-semibold">
                  <input
                    type="checkbox"
                    checked={!!(formik.values as any).isObligatoireVariant}
                    disabled={!Array.isArray(formik.values.variants) || formik.values.variants.length === 0}
                    onChange={(e) => formik.setFieldValue('isObligatoireVariant', e.target.checked)}
                  />
                  Variante obligatoire dans les bons
                </label>
              </div>
            </div>

            {showInternalPrices && Array.isArray(formik.values.variants) && formik.values.variants.length > 0 && (() => {
              const prices = formik.values.variants.map((v: any) => toNonNegativeNum(v?.prix_achat));
              const min = Math.min(...prices), max = Math.max(...prices);
              const fmt = (n: number) => n.toLocaleString('fr-MA', { maximumFractionDigits: 2 });
              return (
                <div className="mb-4 flex flex-wrap items-end gap-3 rounded-lg border border-blue-100 bg-blue-50/60 p-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold uppercase tracking-wide text-blue-900">Prix d’achat global des variantes</p>
                    <p className="mt-0.5 text-xs text-blue-800">Actuel : {min === max ? `${fmt(min)} DH pour toutes les variantes` : `de ${fmt(min)} à ${fmt(max)} DH selon la variante`}</p>
                  </div>
                  <label className="flex flex-col text-xs font-medium text-gray-600">
                    <span className="sr-only">Prix d’achat global</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={globalVariantPrixAchat}
                      onChange={(e) => setGlobalVariantPrixAchat(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void applyGlobalVariantPrixAchat(); } }}
                      placeholder="Prix d’achat (DH)"
                      aria-label="Prix d’achat global pour toutes les variantes"
                      className="w-40 rounded-lg border-2 border-gray-200 bg-white px-2.5 py-1.5 text-sm focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => void applyGlobalVariantPrixAchat()}
                    disabled={globalVariantPrixAchat.trim() === ''}
                    className="rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Appliquer à toutes les variantes
                  </button>
                </div>
              );
            })()}

            <FormikProvider value={formik}>
              <FieldArray
                name="variants"
                render={arrayHelpers => (
                  <div className="space-y-3">
                    {formik.values.variants && formik.values.variants.length > 0 ? (
                      formik.values.variants.map((variant: any, index: number) => {
                        const cardKey = getVariantCardKey(variant, index);
                        const variantErrors = (formik.errors.variants as any)?.[index];
                        const hasVariantErrors = !!variantErrors && typeof variantErrors === 'object' && Object.keys(variantErrors).length > 0;
                        const showVariantError = hasVariantErrors && (formik.submitCount > 0
                          || submitErrorMessages.some((error) => error.path?.startsWith(`variants[${index}]`)));
                        const variantSnapshots: any[] = Array.isArray(variant?.snapshot_rows) ? variant.snapshot_rows : [];
                        const hasVariantSnapshots = !!editingProduct && variantSnapshots.length > 0;
                        const isCardOpen = (showVariantError && variantOpenOverrides[cardKey] !== false) || (variantOpenOverrides[cardKey] ?? !variant.id);
                        const swatch = variant.variant_type === 'Couleur' ? getVariantColor(variant.color_name, variant.variant_name) : null;
                        return (
                        <div key={index} data-variant-index={index} className={`bg-white rounded-xl border-2 shadow-sm transition-shadow ${showVariantError ? 'border-red-300' : isCardOpen ? 'border-blue-200 shadow-md' : 'border-gray-200 hover:shadow-md'}`}>
                          {/* En-tête résumé (cliquable) */}
                          <div
                            role="button"
                            tabIndex={0}
                            onClick={() => setVariantOpenOverrides(prev => ({ ...prev, [cardKey]: !isCardOpen }))}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                setVariantOpenOverrides(prev => ({ ...prev, [cardKey]: !isCardOpen }));
                              }
                            }}
                            className={`flex items-center gap-3 px-4 py-3 cursor-pointer select-none ${isCardOpen ? 'border-b border-gray-100 bg-blue-50/40 rounded-t-xl' : 'rounded-xl hover:bg-gray-50'}`}
                          >
                            {isCardOpen ? <ChevronDown size={18} className="text-blue-600 shrink-0" /> : <ChevronRight size={18} className="text-gray-400 shrink-0" />}
                            {swatch ? (
                              <span
                                className="h-7 w-7 shrink-0 rounded-full border border-gray-300"
                                style={{ backgroundColor: swatch.background }}
                                title={variant.color_name || variant.variant_name}
                              />
                            ) : (
                              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gray-100 text-xs font-bold text-gray-600">
                                {index + 1}
                              </span>
                            )}
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className={`truncate text-sm font-bold ${variant.variant_name ? 'text-gray-900' : 'text-gray-400 italic'}`}>
                                  {variant.variant_name || 'Nouvelle variante'}
                                </span>
                                <span className="px-1.5 py-0.5 rounded bg-gray-100 text-[10px] font-semibold uppercase tracking-wide text-gray-600">
                                  {variant.variant_type || 'Autre'}
                                </span>
                                {variant.reference && (
                                  <span className="text-xs text-gray-500">Réf: {variant.reference}</span>
                                )}
                              </div>
                            </div>
                            <div className="hidden sm:flex items-center gap-1.5 flex-wrap justify-end">
                              <span className="px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 text-xs font-semibold">
                                Stock: {formatNumber(Number(variant.stock_quantity || 0))}
                              </span>
                              <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-xs font-semibold">
                                {formatNumber(Number(variant.prix_vente || 0))} DH
                              </span>
                              {hasVariantSnapshots && (
                                <span className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 text-xs font-semibold">
                                  <History size={12} /> {variantSnapshots.length}
                                </span>
                              )}
                              {variantSnapshots.some((s: any) => snapshotEdits[s.id]) && (
                                <span className="px-2 py-0.5 rounded-full bg-orange-100 text-orange-800 text-xs font-bold">modifié</span>
                              )}
                            </div>
                            {showVariantError && (
                              <AlertCircle size={18} className="text-red-500 shrink-0" aria-label="Champs invalides" />
                            )}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                arrayHelpers.remove(index);
                              }}
                              className="shrink-0 text-red-400 hover:text-red-600 p-1.5 rounded-lg hover:bg-red-50 transition-colors"
                              title="Supprimer la variante"
                            >
                              <Trash2 size={16} />
                            </button>
                          </div>

                          {isCardOpen && (
                          <div className="flex flex-col gap-3 p-4">
                          {/* Identification */}
                          <VariantSection icon={<Tag size={13} />} title="Identification">
                          <div className={`grid grid-cols-1 gap-3 ${variant.variant_type === 'Couleur' ? 'md:grid-cols-2 lg:grid-cols-4' : 'md:grid-cols-3'}`}>
                            <div>
                              <label className="block text-xs font-medium text-gray-500 mb-1">Type</label>
                              <select
                                name={`variants.${index}.variant_type`}
                                value={variant.variant_type || 'Autre'}
                                onChange={(event) => {
                                  const nextType = event.target.value;
                                  void formik.setFieldValue(`variants.${index}.variant_type`, nextType);
                                  if (nextType !== 'Couleur') {
                                    void formik.setFieldValue(`variants.${index}.color_name`, '');
                                  }
                                }}
                                className="w-full px-2.5 py-1.5 text-sm border-2 border-gray-200 rounded-lg bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                              >
                                <option value="Couleur">Couleur</option>
                                <option value="Taille">Taille</option>
                                <option value="Poids">Poids</option>
                                <option value="Unité">Unité</option>
                                <option value="Autre">Autre</option>
                              </select>
                              {asStringError(((formik.errors.variants as any)?.[index] as any)?.variant_type) && (
                                <p className="mt-1 text-xs text-red-600">{asStringError(((formik.errors.variants as any)?.[index] as any)?.variant_type)}</p>
                              )}
                            </div>
                            <div>
                              <label className="block text-xs font-medium text-gray-500 mb-1">Nom / code de variante</label>
                              <input
                                list={variant.variant_type === 'Couleur' ? undefined : `suggestions-${index}`}
                                name={`variants.${index}.variant_name`}
                                value={variant.variant_name}
                                onChange={formik.handleChange}
                                className="w-full px-2.5 py-1.5 text-sm border-2 border-gray-200 rounded-lg bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                                placeholder="Ex. KK4, XL"
                              />
                              {asStringError(((formik.errors.variants as any)?.[index] as any)?.variant_name) && (
                                <p className="mt-1 text-xs text-red-600">{asStringError(((formik.errors.variants as any)?.[index] as any)?.variant_name)}</p>
                              )}
                              <datalist id={`suggestions-${index}`}>
                                {(VARIANT_SUGGESTIONS[variant.variant_type || 'Autre'] || []).map((s) => (
                                  <option key={s} value={s} />
                                ))}
                              </datalist>
                            </div>
                            <div>
                              <label className="block text-xs font-medium text-gray-500 mb-1">Référence</label>
                              <input
                                name={`variants.${index}.reference`}
                                value={variant.reference || ''}
                                onChange={formik.handleChange}
                                className="w-full px-2.5 py-1.5 text-sm border-2 border-gray-200 rounded-lg bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                                placeholder="Réf"
                              />
                            </div>
                            {variant.variant_type === 'Couleur' && (
                              <div>
                                <label className="block text-xs font-medium text-gray-500 mb-1" title="Si vide, la couleur est déduite du nom de variante.">
                                  Couleur <span className="font-normal text-gray-400">(optionnel)</span>
                                </label>
                                <div className="flex items-center gap-2">
                                  <input
                                    type="color"
                                    aria-label={`Choisir la couleur de ${variant.variant_name || 'la variante'}`}
                                    value={getVariantColor(variant.color_name, variant.variant_name).background}
                                    onChange={(event) => void formik.setFieldValue(`variants.${index}.color_name`, event.target.value)}
                                    className="h-9 w-10 shrink-0 cursor-pointer rounded border border-gray-200 bg-white p-0.5"
                                  />
                                  <input
                                    aria-label="Nom ou code hex de la couleur"
                                    list={`color-suggestions-${index}`}
                                    name={`variants.${index}.color_name`}
                                    value={variant.color_name || ''}
                                    onChange={formik.handleChange}
                                    maxLength={100}
                                    className="min-w-0 w-full px-2.5 py-1.5 text-sm border-2 border-gray-200 rounded-lg bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                                    placeholder="Rouge, #FF0000"
                                  />
                                </div>
                                {asStringError(((formik.errors.variants as any)?.[index] as any)?.color_name) && (
                                  <p className="mt-1 text-xs text-red-600">{asStringError(((formik.errors.variants as any)?.[index] as any)?.color_name)}</p>
                                )}
                                <datalist id={`color-suggestions-${index}`}>
                                  {VARIANT_SUGGESTIONS.Couleur.map((color) => (
                                    <option key={color} value={color} />
                                  ))}
                                </datalist>
                              </div>
                            )}
                          </div>
                          </VariantSection>

                          {/* Stock & prix de vente */}
                          <VariantSection icon={<Coins size={13} />} title="Stock & prix de vente">
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            <div>
                              <label className="block text-xs font-medium text-gray-500 mb-1">Stock</label>
                              <input
                                type="number"
                                name={`variants.${index}.stock_quantity`}
                                value={variant.stock_quantity}
                                onChange={(e) => {
                                  const rawValue = e.target.value;
                                  if (String(rawValue ?? '').trim() !== '' && !isSignedDecimalLike(String(rawValue))) return;
                                  formik.setFieldValue(`variants.${index}.stock_quantity`, rawValue);
                                }}
                                onBlur={() => {
                                  void commitSignedFieldValue(`variants.${index}.stock_quantity`, (formik.values.variants?.[index] as any)?.stock_quantity, 0);
                                }}
                                disabled={!!editingProduct && Number((variant as any)?.id) > 0 && !canAdjustStock}
                                title={!!editingProduct && Number((variant as any)?.id) > 0 && !canAdjustStock
                                  ? 'Seuls le PDG et ManagerPlus peuvent modifier le stock'
                                  : 'Stock de la variante (même valeur que le tableau). Un changement est vérifié avant d’être appliqué sur son dernier lot.'}
                                className={`w-full px-2.5 py-1.5 text-sm tabular-nums border-2 border-gray-200 rounded-lg bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all disabled:cursor-not-allowed disabled:opacity-70 ${toNum(variant.stock_quantity) < 0 ? 'text-red-700 font-semibold' : ''}`}
                                placeholder="0"
                              />
                              {asStringError(((formik.errors.variants as any)?.[index] as any)?.stock_quantity) && (
                                <p className="mt-1 text-xs text-red-600">{asStringError(((formik.errors.variants as any)?.[index] as any)?.stock_quantity)}</p>
                              )}
                            </div>
                            <div>
                              <label className="block text-xs font-medium text-gray-500 mb-1">Prix Vente</label>
                              <input
                                type="number"
                                name={`variants.${index}.prix_vente`}
                                value={variant.prix_vente}
                                onChange={(e) => {
                                  if (!setNonNegativeFieldValue(`variants.${index}.prix_vente`, e.target.value)) return;
                                }}
                                onBlur={() => {
                                  if (variantPrixVenteLock.lock) return;
                                  void commitNonNegativeFieldValue(`variants.${index}.prix_vente`, (formik.values.variants?.[index] as any)?.prix_vente, 0);
                                }}
                                disabled={variantPrixVenteLock.lock}
                                className="w-full px-2.5 py-1.5 text-sm border-2 border-gray-200 rounded-lg bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all disabled:bg-gray-100 disabled:text-gray-500 disabled:cursor-not-allowed"
                                placeholder="0.00"
                                min={0}
                              />
                              {asStringError(((formik.errors.variants as any)?.[index] as any)?.prix_vente) && (
                                <p className="mt-1 text-xs text-red-600">{asStringError(((formik.errors.variants as any)?.[index] as any)?.prix_vente)}</p>
                              )}
                            </div>
                            <div>
                              <label className="block text-xs font-medium text-gray-500 mb-1">Prix Vente 2</label>
                              <input
                                type="number"
                                name={`variants.${index}.prix_vente_2`}
                                value={(variant as any).prix_vente_2 ?? 0}
                                onChange={(e) => {
                                  if (!setNonNegativeFieldValue(`variants.${index}.prix_vente_2`, e.target.value)) return;
                                }}
                                onBlur={() => {
                                  void commitNonNegativeFieldValue(`variants.${index}.prix_vente_2`, (formik.values.variants?.[index] as any)?.prix_vente_2, 0);
                                }}
                                className="w-full px-2.5 py-1.5 text-sm border-2 border-gray-200 rounded-lg bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                                placeholder="0.00"
                                min={0}
                              />
                              {asStringError(((formik.errors.variants as any)?.[index] as any)?.prix_vente_2) && (
                                <p className="mt-1 text-xs text-red-600">{asStringError(((formik.errors.variants as any)?.[index] as any)?.prix_vente_2)}</p>
                              )}
                            </div>
                            <div>
                              <label className="block text-xs font-medium text-gray-500 mb-1">Prix Vente 3 · PV2 − 3 %</label>
                              <input type="text" readOnly value={calculateSalePrice3((variant as any).prix_vente_2)} className="w-full px-2.5 py-1.5 text-sm border-2 border-gray-200 rounded-lg bg-gray-50" />
                            </div>
                          </div>
                          </VariantSection>

                          {/* Historique achats variante */}
                          {hasVariantSnapshots && (
                            <div className="rounded-lg border border-indigo-200 bg-indigo-50/40 p-3">
                              <div className="flex items-center justify-between mb-2.5">
                                <h5 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-indigo-700">
                                  <History size={13} />
                                  Historique achats variante <span className="normal-case font-normal text-indigo-500">({variantSnapshots.length})</span>
                                </h5>
                              </div>
                              <div className="space-y-2">
                                {(variant as any).snapshot_rows.map((s: any) => {
                                  const isOpen = expandedSnapshots.has(s.id);
                                  const hasEdits = !!snapshotEdits[s.id];
                                  return (
                                    <div key={String(s.id)} className={`rounded-lg border-2 transition-all ${
                                      hasEdits ? 'border-orange-400 bg-orange-50/50 shadow-md' : 'border-gray-200 bg-white shadow-sm'
                                    }`}>
                                      <button
                                        type="button"
                                        onClick={() => toggleSnapshotExpanded(s.id)}
                                        className="w-full flex items-center justify-between px-4 py-3 text-left hover:bg-indigo-50/40 rounded-t-lg transition-colors"
                                      >
                                        <div className="flex items-center gap-3 flex-wrap">
                                          {isOpen ? <ChevronDown size={16} className="text-indigo-600" /> : <ChevronRight size={16} className="text-gray-400" />}
                                          <span className="px-2 py-0.5 rounded-md bg-gray-800 text-white text-xs font-mono font-semibold" title="ID du snapshot">Snapshot #{s.id}</span>
                              {s.bon_commande_id && <span className="text-sm font-bold text-gray-800">Bon #{s.bon_commande_id}</span>}
                                          <span className="text-sm text-gray-500">{String(s.created_at ?? '').slice(0, 10)}</span>
                                          <span className="px-2.5 py-1 bg-indigo-100 text-indigo-800 rounded-full text-sm font-semibold">
                                            Qte: {formatNumber(Number(getSnapshotEditValue(s, 'quantite')))}
                                          </span>
                                          {showInternalPrices && (<span className="px-2.5 py-1 bg-green-100 text-green-800 rounded-full text-sm font-medium">
                                            Achat: {formatNumber(Number(getSnapshotEditValue(s, 'prix_achat')))} DH
                                          </span>)}
                                          {hasEdits && <span className="px-2 py-0.5 bg-orange-200 text-orange-800 rounded-full text-xs font-bold">modifié</span>}
                                        </div>
                                      </button>
                                      {isOpen && (
                                        <div className="px-4 pb-4 pt-2 border-t-2 border-gray-100">
                                          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                                            {[
                                              { key: 'quantite', label: 'Quantité' },
                                              { key: 'prix_achat', label: 'Prix Achat' },
                                              { key: 'cout_revient', label: 'Coût Revient' },
                                              { key: 'cout_revient_pourcentage', label: '% Coût Rev.' },
                                              { key: 'prix_gros', label: 'Prix Gros' },
                                              { key: 'prix_gros_pourcentage', label: '% Gros' },
                                              { key: 'prix_vente', label: 'Prix Vente' },
                                              { key: 'prix_vente_pourcentage', label: '% Vente' },
                                              { key: 'prix_vente_2', label: 'Prix Vente 2' },
                                              { key: 'prix_vente_3', label: 'Prix Vente 3 · PV2 − 3 %' },
                                            ].filter(({ key }) => (currentUserRole === 'PDG' || !key.startsWith('prix_gros')) && (showInternalPrices || !isInternalPriceField(key))).map(({ key, label }) => (
                                              <div key={key}>
                                                <label className="block text-xs font-semibold text-gray-600 mb-1">{label}</label>
                                                <input
                                                  type="text"
                                                  inputMode="decimal"
                                                  value={getSnapshotEditValue(s, key)}
                                      readOnly={key === 'prix_vente_3'}
                                                  disabled={key === 'prix_vente_3' || (!canEditHistoryCostWholesale && isHistoryCostWholesaleField(key))}
                                                  onChange={(e) => { if (key !== 'prix_vente_3') handleSnapshotFieldChange(s, key, e.target.value); }}
                                                  onBlur={() => {
                                                    if (key !== 'quantite') return;
                                                    setSnapshotEditField(s.id, key, String(Math.max(0, toNum(getSnapshotEditValue(s, key)))));
                                                  }}
                                                  className={`w-full px-3 py-2 text-sm font-medium border-2 rounded-lg focus:ring-2 focus:ring-indigo-400 focus:border-indigo-400 transition-colors ${
                                                    !canEditHistoryCostWholesale && isHistoryCostWholesaleField(key)
                                                      ? 'border-gray-200 bg-gray-100 text-gray-500 cursor-not-allowed'
                                                      :
                                                    snapshotEdits[s.id]?.[key] !== undefined ? 'border-orange-400 bg-orange-50' : 'border-gray-200 bg-white'
                                                  }`}
                                                />
                                      {key !== 'quantite' && (canEditHistoryCostWholesale || !isHistoryCostWholesaleField(key)) && (
                                        <button type="button"
                                          onClick={() => setSnapshotEdits(previous => bulkSnapshotPrices(variantSnapshots || [], s, key, previous, canEditHistoryCostWholesale))}
                                          aria-label={`Appliquer ${label} de l’achat ${s.id} à tout l’historique de cette variante`}
                                          title={key === 'prix_vente_3' ? 'Appliquer ce PV3 à tout cet historique via PV2' : 'Appliquer cette valeur à tous les achats de cette fiche, lots épuisés compris'}
                                          className="mt-1.5 text-xs font-semibold text-indigo-700 hover:text-indigo-900 hover:underline">
                                          Appliquer à tout l’historique
                                        </button>
                                      )}
                                              </div>
                                            ))}
                                          </div>
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          )}

                          {/* Prix et calculs variante — masqué si snapshots variante existent */}
                          {showInternalPrices && !hasVariantSnapshots && (
                          <VariantSection icon={<Percent size={13} />} title="Prix d'achat & marges">
                          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                            {/* Prix Achat */}
                            {showInternalPrices && (<div>
                              <div className="flex justify-between items-center mb-1">
                                <label className="block text-xs font-medium text-gray-500">Prix Achat</label>
                                <label className="flex items-center gap-1 cursor-pointer" title="Copier les prix du produit parent">
                                  <input
                                    type="checkbox"
                                    className="w-3 h-3 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                                    disabled={variantPrixVenteLock.lock}
                                    checked={
                                      variantPrixVenteLock.lock
                                        ? true
                                        : (
                                            variant.prix_achat == formik.values.prix_achat &&
                                            variant.prix_vente == dynamicPrices.prix_vente &&
                                            (formik.values.prix_achat !== '' || dynamicPrices.prix_vente !== 0)
                                          )
                                    }
                                    onChange={(e) => {
                                      if (variantPrixVenteLock.lock) return;
                                      if (e.target.checked) {
                                        formik.setFieldValue(`variants.${index}.prix_achat`, formik.values.prix_achat);
                                        if (canEditCoutRevient || !variant.id) {
                                          formik.setFieldValue(`variants.${index}.cout_revient_pourcentage`, formik.values.cout_revient_pourcentage);
                                          formik.setFieldValue(`variants.${index}.cout_revient`, dynamicPrices.cout_revient);
                                        }
                                        formik.setFieldValue(`variants.${index}.prix_gros_pourcentage`, formik.values.prix_gros_pourcentage);
                                        formik.setFieldValue(`variants.${index}.prix_gros`, dynamicPrices.prix_gros);
                                        formik.setFieldValue(
                                          `variants.${index}.prix_vente_pourcentage`,
                                          formik.values.prix_vente_pourcentage
                                        );
                                        formik.setFieldValue(
                                          `variants.${index}.prix_vente`,
                                          dynamicPrices.prix_vente
                                        );
                                        formik.setFieldValue(
                                          `variants.${index}.prix_vente_2`,
                                          (formik.values as any).prix_vente_2 ?? 0
                                        );
                                      }
                                    }}
                                  />
                                  <span className="text-[10px] text-blue-600 whitespace-nowrap">
                                    Même prix{variantPrixVenteLock.lock ? ' (obligatoire)' : ''}
                                  </span>
                                </label>
                              </div>
                              <input
                                type="number"
                                name={`variants.${index}.prix_achat`}
                                value={variant.prix_achat}
                                onChange={(e) => {
                                  if (!setNonNegativeFieldValue(`variants.${index}.prix_achat`, e.target.value)) return;
                                  const pa = toNonNegativeNum(e.target.value);
                                  const crp = Number(variant.cout_revient_pourcentage || 0);
                                  const pgp = Number(variant.prix_gros_pourcentage || 0);
                                  const pvp = Number(variant.prix_vente_pourcentage || 0);
                                  if (canEditCoutRevient || !variant.id) {
                                    formik.setFieldValue(`variants.${index}.cout_revient`, Number((pa * (1 + crp/100)).toFixed(2)));
                                  }
                                  formik.setFieldValue(`variants.${index}.prix_gros`, Number((pa * (1 + pgp/100)).toFixed(2)));
                                  if (variantPrixVenteLock.lock) {
                                    formik.setFieldValue(`variants.${index}.prix_vente`, Number(variantPrixVenteLock.forcedPrixVente ?? 0));
                                  } else {
                                    formik.setFieldValue(`variants.${index}.prix_vente`, Number((pa * (1 + pvp/100)).toFixed(2)));
                                  }
                                }}
                                onBlur={() => {
                                  void commitNonNegativeFieldValue(`variants.${index}.prix_achat`, (formik.values.variants?.[index] as any)?.prix_achat, 0);
                                }}
                                className="w-full px-2.5 py-1.5 text-sm border-2 border-gray-200 rounded-lg bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                                placeholder="0.00"
                                min={0}
                              />
                              {asStringError(((formik.errors.variants as any)?.[index] as any)?.prix_achat) && (
                                <p className="mt-1 text-xs text-red-600">{asStringError(((formik.errors.variants as any)?.[index] as any)?.prix_achat)}</p>
                              )}
                            </div>)}

                            {/* Coût Revient */}
                            {showInternalPrices && (<div className="flex gap-2">
                              <div className="w-1/3">
                                <label className="block text-xs font-medium text-gray-500 mb-1">% Marge</label>
                                <input
                                  type="number"
                                  name={`variants.${index}.cout_revient_pourcentage`}
                                  value={variant.cout_revient_pourcentage}
                                  disabled={!canEditCoutRevient}
                                  onChange={(e) => {
                                    if (!canEditCoutRevient) return;
                                    if (!setNonNegativeFieldValue(`variants.${index}.cout_revient_pourcentage`, e.target.value)) return;
                                    const pct = toNonNegativeNum(e.target.value);
                                    const pa = toNonNegativeNum(variant.prix_achat || 0);
                                    formik.setFieldValue(`variants.${index}.cout_revient`, Number((pa * (1 + pct/100)).toFixed(2)));
                                  }}
                                  onBlur={() => {
                                    void commitNonNegativeFieldValue(`variants.${index}.cout_revient_pourcentage`, (formik.values.variants?.[index] as any)?.cout_revient_pourcentage, 0);
                                  }}
                                  className={`w-full px-2.5 py-1.5 text-sm border-2 border-gray-200 rounded-lg transition-all ${canEditCoutRevient ? 'bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500' : 'bg-gray-100 text-gray-500 cursor-not-allowed'}`}
                                  placeholder="%"
                                  min={0}
                                />
                              </div>
                              <div className="w-2/3">
                                <label className="block text-xs font-medium text-gray-500 mb-1">Coût Revient</label>
                                <input
                                  type="number"
                                  name={`variants.${index}.cout_revient`}
                                  value={variant.cout_revient}
                                  readOnly
                                  disabled={!canEditCoutRevient}
                                  className="w-full px-2.5 py-1.5 text-sm border-2 border-gray-200 rounded-lg bg-gray-50/80 text-gray-600 disabled:cursor-not-allowed"
                                  placeholder="0.00"
                                />
                              </div>
                            </div>)}

                            {/* Prix Gros */}
                            {currentUserRole === 'PDG' && (<div className="flex gap-2">
                              <div className="w-1/3">
                                <label className="block text-xs font-medium text-gray-500 mb-1">% Gros</label>
                                <input
                                  type="number"
                                  name={`variants.${index}.prix_gros_pourcentage`}
                                  value={variant.prix_gros_pourcentage}
                                  onChange={(e) => {
                                    if (!setNonNegativeFieldValue(`variants.${index}.prix_gros_pourcentage`, e.target.value)) return;
                                    const pct = toNonNegativeNum(e.target.value);
                                    const pa = toNonNegativeNum(variant.prix_achat || 0);
                                    formik.setFieldValue(`variants.${index}.prix_gros`, Number((pa * (1 + pct/100)).toFixed(2)));
                                  }}
                                  onBlur={() => {
                                    void commitNonNegativeFieldValue(`variants.${index}.prix_gros_pourcentage`, (formik.values.variants?.[index] as any)?.prix_gros_pourcentage, 0);
                                  }}
                                  className="w-full px-2.5 py-1.5 text-sm border-2 border-gray-200 rounded-lg bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                                  placeholder="%"
                                  min={0}
                                />
                              </div>
                              <div className="w-2/3">
                                <label className="block text-xs font-medium text-gray-500 mb-1">Prix Gros</label>
                                <input
                                  type="number"
                                  name={`variants.${index}.prix_gros`}
                                  value={variant.prix_gros}
                                  readOnly
                                  className="w-full px-2.5 py-1.5 text-sm border-2 border-gray-200 rounded-lg bg-gray-50/80 text-gray-600"
                                  placeholder="0.00"
                                />
                              </div>
                            </div>)}

                          </div>
                          </VariantSection>
                          )}

                          {SHOW_COMMERCIAL_PRICE_INPUTS && currentUserRole === 'PDG' && <div className="grid grid-cols-1 gap-3 rounded-lg border border-indigo-100 bg-indigo-50/30 p-3 sm:grid-cols-2">
                            {(['prix_commercial', 'prix_commercial_2'] as const).map((field, priceIndex) => <label key={field} className="block text-xs font-medium text-indigo-900">
                              {priceIndex === 0 ? 'Prix commercial' : 'Prix commercial 2'}
                              <input type="number" min="0" step="0.000001" value={(variant as any)[field] ?? ''} onChange={e => formik.setFieldValue(`variants.${index}.${field}`, e.target.value)} placeholder="Hériter du produit" className="mt-1 w-full rounded-lg border border-indigo-200 bg-white px-3 py-2 text-sm text-gray-900" />
                              <span className="mt-1 block text-[11px] text-slate-500">Vide : tarif du produit · 0 : tarif nul</span>
                            </label>)}
                          </div>}

                          {/* Remises */}
                          <VariantSection
                            icon={<Percent size={13} />}
                            title="Remises"
                            right={
                              <label className="inline-flex items-center gap-1.5 text-xs text-gray-700">
                                <input
                                  type="checkbox"
                                  checked={variantUseProductRemise[(variant.id as number) ?? index] || false}
                                  onChange={(e) => {
                                    const key = (variant.id as number) ?? index;
                                    setVariantUseProductRemise(prev => ({ ...prev, [key]: e.target.checked }));
                                    if (e.target.checked) {
                                      formik.setFieldValue(`variants.${index}.remise_client`, Number((formik.values as any).remise_client ?? 0));
                                      formik.setFieldValue(`variants.${index}.remise_artisan`, Number((formik.values as any).remise_artisan ?? 0));
                                      formik.setFieldValue(`variants.${index}.remise_promoteur`, Number((formik.values as any).remise_promoteur ?? 0));
                                    }
                                  }}
                                  className="w-3 h-3"
                                />
                                Même remises que le produit
                              </label>
                            }
                          >
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                              <label className="block text-xs font-medium text-gray-500 mb-1">Remise client (montant)</label>
                              <input
                                type="number"
                                step="0.01"
                                min={0}
                                name={`variants.${index}.remise_client`}
                                value={(variant as any).remise_client ?? 0}
                                onChange={(e) => {
                                  if (!setNonNegativeFieldValue(`variants.${index}.remise_client`, e.target.value)) return;
                                }}
                                onBlur={() => {
                                  void commitNonNegativeFieldValue(`variants.${index}.remise_client`, (formik.values.variants?.[index] as any)?.remise_client, 0);
                                }}
                                className="w-full px-2.5 py-1.5 text-sm border-2 border-gray-200 rounded-lg bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                                disabled={variantUseProductRemise[(variant.id as number) ?? index]}
                              />
                            </div>
                            <div>
                              <label className="block text-xs font-medium text-gray-500 mb-1">Remise artisan (montant)</label>
                              <input
                                type="number"
                                step="0.01"
                                min={0}
                                name={`variants.${index}.remise_artisan`}
                                value={(variant as any).remise_artisan ?? 0}
                                onChange={(e) => {
                                  if (!setNonNegativeFieldValue(`variants.${index}.remise_artisan`, e.target.value)) return;
                                }}
                                onBlur={() => {
                                  void commitNonNegativeFieldValue(`variants.${index}.remise_artisan`, (formik.values.variants?.[index] as any)?.remise_artisan, 0);
                                }}
                                className="w-full px-2.5 py-1.5 text-sm border-2 border-gray-200 rounded-lg bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                                disabled={variantUseProductRemise[(variant.id as number) ?? index]}
                              />
                            </div>
                            <div>
                              <label className="block text-xs font-medium text-gray-500 mb-1">Remise promoteur (montant)</label>
                              <input
                                type="number"
                                step="0.01"
                                min={0}
                                name={`variants.${index}.remise_promoteur`}
                                value={(variant as any).remise_promoteur ?? 0}
                                onChange={(e) => {
                                  if (!setNonNegativeFieldValue(`variants.${index}.remise_promoteur`, e.target.value)) return;
                                }}
                                onBlur={() => {
                                  void commitNonNegativeFieldValue(`variants.${index}.remise_promoteur`, (formik.values.variants?.[index] as any)?.remise_promoteur, 0);
                                }}
                                className="w-full px-2.5 py-1.5 text-sm border-2 border-gray-200 rounded-lg bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                                disabled={variantUseProductRemise[(variant.id as number) ?? index]}
                              />
                            </div>
                          </div>
                          </VariantSection>

                          {/* Traductions (repliable) */}
                          <details className="group rounded-lg border border-gray-200 bg-gray-50/40">
                            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2.5 text-[11px] font-semibold uppercase tracking-wide text-gray-500">
                              <span className="flex items-center gap-1.5">
                                <Languages size={13} />
                                Traductions du nom
                                <span className="normal-case font-normal text-gray-400">
                                  {[variant.variant_name_ar && 'AR', variant.variant_name_en && 'EN', variant.variant_name_zh && 'ZH'].filter(Boolean).join(' · ') || 'aucune'}
                                </span>
                              </span>
                              <ChevronDown size={14} className="transition-transform group-open:rotate-180" />
                            </summary>
                            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 px-3 pb-3">
                              <div>
                                <label className="block text-xs font-medium text-gray-500 mb-1">Nom AR</label>
                                <input
                                  name={`variants.${index}.variant_name_ar`}
                                  value={(variant as any).variant_name_ar || ''}
                                  onChange={formik.handleChange}
                                  dir="rtl"
                                  className="w-full px-2.5 py-1.5 text-sm border-2 border-gray-200 rounded-lg bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                                  placeholder="العربية"
                                />
                              </div>
                              <div>
                                <label className="block text-xs font-medium text-gray-500 mb-1">Nom EN</label>
                                <input
                                  name={`variants.${index}.variant_name_en`}
                                  value={(variant as any).variant_name_en || ''}
                                  onChange={formik.handleChange}
                                  className="w-full px-2.5 py-1.5 text-sm border-2 border-gray-200 rounded-lg bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                                  placeholder="English"
                                />
                              </div>
                              <div>
                                <label className="block text-xs font-medium text-gray-500 mb-1">Nom ZH</label>
                                <input
                                  name={`variants.${index}.variant_name_zh`}
                                  value={(variant as any).variant_name_zh || ''}
                                  onChange={formik.handleChange}
                                  className="w-full px-2.5 py-1.5 text-sm border-2 border-gray-200 rounded-lg bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                                  placeholder="中文"
                                />
                              </div>
                            </div>
                          </details>

                          {/* Médias de la variante (non partagés) */}
                          {variant.id && (
                            <VariantSection icon={<ImageIcon size={13} />} title="Médias">
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                              {/* Image principale de la variante */}
                              <div>
                                <label className="block text-xs font-medium text-gray-500 mb-1">Image de la variante</label>
                                <div className="flex items-center gap-3">
                                  {variantMainImages[variant.id as number] ? (
                                    <div className="relative inline-block">
                                      <img
                                        src={URL.createObjectURL(variantMainImages[variant.id as number])}
                                        alt="aperçu variante"
                                        className="w-16 h-16 object-cover rounded border"
                                      />
                                      <button
                                        type="button"
                                        onClick={() => setVariantMainImages(prev => {
                                          const copy = { ...prev } as Record<number, File>;
                                          delete copy[variant.id as number];
                                          return copy;
                                        })}
                                        className="absolute -top-1 -right-1 text-[10px] px-1 py-0.5 rounded bg-red-600 text-white"
                                      >
                                        Retirer
                                      </button>
                                    </div>
                                  ) : (
                                    variant.image_url ? (
                                      <div className={`relative inline-block ${variantDeleteMainImageMap[variant.id as number] ? 'opacity-50' : ''}`}>
                                        <img
                                          src={toBackendUrl(variant.image_url)}
                                          alt="variant"
                                          className="w-16 h-16 object-cover rounded border"
                                        />
                                        <button
                                          type="button"
                                          onClick={() => setVariantDeleteMainImageMap((prev) => ({
                                            ...prev,
                                            [variant.id as number]: !prev[variant.id as number],
                                          }))}
                                          className={`absolute -top-1 -right-1 text-[10px] px-1 py-0.5 rounded text-white ${variantDeleteMainImageMap[variant.id as number] ? 'bg-gray-600' : 'bg-red-600'}`}
                                          title={variantDeleteMainImageMap[variant.id as number] ? 'Annuler la suppression' : "Supprimer l'image principale de la variante"}
                                        >
                                          {variantDeleteMainImageMap[variant.id as number] ? 'Annuler' : 'Suppr'}
                                        </button>
                                      </div>
                                    ) : null
                                  )}
                                  <input
                                    type="file"
                                    accept="image/*"
                                    onChange={(e) => onVariantMainImageChange(variant.id as number, e)}
                                    className="text-sm"
                                  />
                                </div>
                              </div>

                              {/* Galerie de la variante */}
                              <div>
                                <label className="block text-xs font-medium text-gray-500 mb-1">Galerie de la variante</label>
                                {(variant.image_url || (Array.isArray((variant as any).gallery) && (variant as any).gallery.length > 0)) && (
                                  <div className="flex flex-wrap gap-2 mb-2">
                                    {variant.image_url && (
                                      <div className={`relative border rounded p-1 ${variantDeleteMainImageMap[variant.id as number] ? 'opacity-50' : ''}`}>
                                        <img src={toBackendUrl(variant.image_url)} alt="v-principale" className="w-16 h-16 object-cover rounded" />
                                        <div className="absolute bottom-1 left-1 text-[10px] bg-black/60 text-white rounded px-1">Principale</div>
                                      </div>
                                    )}
                                    {Array.isArray((variant as any)?.gallery) && (variant as any).gallery.map((img: any) => {
                                      const marked = (variantDeletedGalleryIdsMap[variant.id as number] || []).includes(img.id);
                                      return (
                                        <div key={img.id} className={`relative border rounded p-1 ${marked ? 'opacity-50' : ''}`}>
                                          <img src={toBackendUrl(img.image_url)} alt="v-img" className="w-16 h-16 object-cover rounded" />
                                          <button
                                            type="button"
                                            onClick={() => toggleDeleteExistingVariantGallery(variant.id as number, img.id)}
                                            className={`absolute top-1 right-1 text-[10px] px-1 py-0.5 rounded ${marked ? 'bg-gray-600 text-white' : 'bg-red-600 text-white'}`}
                                          >
                                            {marked ? 'Annuler' : 'Suppr'}
                                          </button>
                                        </div>
                                      );
                                    })}
                                  </div>
                                )}
                                <input
                                  type="file"
                                  multiple
                                  accept="image/*"
                                  onChange={(e) => onVariantGalleryChange(variant.id as number, e)}
                                  className="text-sm"
                                />
                                {(variantGalleryFilesMap[variant.id as number] || []).length > 0 && (
                                  <div className="flex flex-wrap gap-2 mt-2">
                                    {(variantGalleryFilesMap[variant.id as number] || []).map((f, i) => (
                                      <div key={i} className="relative border rounded p-1">
                                        <img src={URL.createObjectURL(f)} alt="new-v" className="w-16 h-16 object-cover rounded" />
                                        <button
                                          type="button"
                                          onClick={() => removeNewVariantGalleryFile(variant.id as number, i)}
                                          className="absolute top-1 right-1 text-[10px] px-1 py-0.5 rounded bg-red-600 text-white"
                                        >
                                          Retirer
                                        </button>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>
                            </div>
                            </VariantSection>
                          )}
                          </div>
                          )}
                        </div>
                        );
                      })
                    ) : (
                      <div className="rounded-xl border-2 border-dashed border-gray-200 py-6 text-center text-sm text-gray-500">
                        Aucune variante ajoutée.
                      </div>
                    )}
                    
                    <button
                      type="button"
                      onClick={() => arrayHelpers.push({
                        variant_name: '',
                        variant_name_ar: '',
                        variant_name_en: '',
                        variant_name_zh: '',
                        color_name: '',
                        variant_type: 'Couleur',
                        reference: '',
                        ...resolveVariantPrices({}, {
                          prix_achat: formik.values.prix_achat,
                          cout_revient_pourcentage: formik.values.cout_revient_pourcentage,
                          prix_gros_pourcentage: formik.values.prix_gros_pourcentage,
                        }, { isService: formik.values.est_service }),
                        prix_vente_pourcentage: formik.values.prix_vente_pourcentage,
                        prix_vente: dynamicPrices.prix_vente,
                        prix_vente_2: formik.values.prix_vente_2,
                        stock_quantity: 0
                      })}
                      className="flex items-center gap-2 text-sm text-white bg-blue-600 hover:bg-blue-700 font-semibold mt-3 px-4 py-2 rounded-lg shadow-sm transition-colors"
                    >
                      <Plus size={16} /> Ajouter une variante
                    </button>
                  </div>
                )}
              />
            </FormikProvider>
          </div>

          {isOpen && editingProduct?.id && (
            <ProductDetailedStats key={editingProduct.id} productId={editingProduct.id} />
          )}

          {/* Boutons */}
          <div className="flex justify-end gap-3 mt-8 pt-6 border-t border-gray-200">
            <button
              type="button"
              onClick={() => {
                onClose();
                formik.resetForm();
              }}
              className="px-6 py-2.5 text-sm font-semibold text-gray-700 bg-gray-100 hover:bg-gray-200 rounded-lg border border-gray-300 transition-colors"
            >
              Annuler
            </button>
            <button
              type="button"
              onClick={() => {
                void handlePrimarySubmit();
              }}
              disabled={formik.isSubmitting || savingSnapshots || hasCostRuleViolation}
              className="px-6 py-2.5 text-sm font-semibold text-white bg-gradient-to-r from-blue-600 to-blue-500 hover:from-blue-700 hover:to-blue-600 disabled:from-gray-400 disabled:to-gray-400 disabled:cursor-not-allowed rounded-lg shadow-sm transition-all"
              title={hasCostRuleViolation ? costRuleViolations[0] : undefined}
            >
              {formik.isSubmitting ? (editingProduct ? 'Mise à jour...' : 'Ajout...') : submitAfterEnrichment ? 'Enregistrement...' : isEnrichingDraft && !editingProduct ? 'Recherche IA…' : savingSnapshots ? 'Enregistrement...' : (editingProduct ? 'Mettre à jour' : 'Ajouter')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default ProductFormModal;
