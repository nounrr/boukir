import { canPerformOperation } from '../utils/operationPermissions';
import { resolveStockDisplayPrices } from '../../../shared/stockDisplayPrices.js';
import { getStockVariantCostFields } from '../utils/stockVariantCosts';
import { calculateSalePrice3 } from '../../../shared/salePrice3.js';
import { convertStockUnitPrices } from '../utils/stockUnitPrices';
import { filterStockRowsByUnvalidatedName } from '../utils/stockNameValidation';
import { useCanViewInternalPrices } from '../hooks/useCanViewInternalPrices';
﻿
import React, { useState, useMemo, useRef } from 'react';
import { useSelector } from 'react-redux';
import type { Product, Category, ProductImageTarget } from '../types';
import { Plus, Edit, Trash2, Search, Package, Settings, Eye, Download, FileSpreadsheet, GitMerge, Images, LoaderCircle, ImagePlus, Link2, BadgeCheck } from 'lucide-react';
import { selectProducts } from '../store/slices/productsSlice';
import { selectCategories } from '../store/slices/categoriesSlice';
import { useGetCategoriesQuery } from '../store/api/categoriesApi';
import { useGetBrandsQuery } from '../store/api/brandsApi';
import { useGetProductsPaginatedQuery, useDeleteProductMutation, useBulkAttachProductsMutation, useConvertProductsToVariantsMutation, useCloneProductPhotosMutation, useUploadProductMainAndGalleryImageMutation, useTranslateProductsMutation, useGenerateSpecsMutation, useToggleEcomStockMutation,
  useSetProductCommercialHiddenMutation, useChangeProductBaseUnitMutation, useSetProductVerificationMutation } from '../store/api/productsApi';
import { showError, showSuccess, showConfirmation } from '../utils/notifications';
import ProductFormModal from '../components/ProductFormModal';
import CategoryProductOrderModal from '../components/CategoryProductOrderModal';
import CategoryFormModal from '../components/CategoryFormModal';
import Swal from 'sweetalert2';
import { printProductTicket } from '../utils/productTicketPrint';
import { filterStockRowsByMissingImage } from '../utils/stockMissingImage';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../components/ui/dialog';
import SearchableSelect from '../components/SearchableSelect';
import StockQuantityEditDialog, { type StockEditTarget } from '../components/StockQuantityEditDialog';
import StockQuantityInlineEditor from '../components/StockQuantityInlineEditor';

const cleanDesignationText = (value: unknown) => String(value ?? '').replace(/\s+/g, ' ').trim();

const normalizeSearchText = (value: unknown) => String(value ?? '')
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLocaleLowerCase('fr')
  .trim();

const supportedImageTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);

const getVisibleImageDropSurface = (
  event: React.DragEvent<HTMLTableRowElement>,
  scrollContainer: HTMLDivElement | null
) => {
  const rowBounds = event.currentTarget.getBoundingClientRect();
  const scrollBounds = scrollContainer?.getBoundingClientRect();
  const scrollViewportRight = scrollBounds && scrollContainer
    ? scrollBounds.left + scrollContainer.clientWidth
    : rowBounds.right;
  const visibleLeft = scrollBounds ? Math.max(rowBounds.left, scrollBounds.left) : rowBounds.left;
  const visibleRight = scrollBounds ? Math.min(rowBounds.right, scrollViewportRight) : rowBounds.right;
  const visibleWidth = Math.max(visibleRight - visibleLeft, 1);

  return {
    target: (event.clientX < visibleLeft + visibleWidth / 2
      ? 'main_and_gallery'
      : 'gallery') as ProductImageTarget,
    left: Math.max(visibleLeft - rowBounds.left, 0),
    width: visibleWidth,
  };
};

const hasSupportedDraggedImage = (dataTransfer: DataTransfer) => {
  if (!Array.from(dataTransfer.types || []).includes('Files')) return false;
  const fileItems = Array.from(dataTransfer.items || []).filter((item) => item.kind === 'file');
  return fileItems.length === 0 || fileItems.some((item) => !item.type || supportedImageTypes.has(item.type));
};

const StockPage: React.FC = () => {
  // const dispatch = useDispatch();
  const operationUser = useSelector((state: any) => state.auth?.user);
  const authToken = useSelector((state: any) => state.auth?.token);
  const currentUserRole = useSelector((state: any) => state.auth?.user?.role);
  // Same roles as the server's /products/:id/stock-adjustment.
  const canAdjustStock = currentUserRole === 'PDG' || currentUserRole === 'ManagerPlus';
  // Compte commercial : même page, sans modification ni suppression.
  const isReadOnly = currentUserRole === 'Commercial';
  const [stockEditTarget, setStockEditTarget] = useState<StockEditTarget | null>(null);
  // Row (product.id of the table row) whose quantity is being typed in place.
  const [inlineStockRowId, setInlineStockRowId] = useState<string | null>(null);
  const showInternalPrices = useCanViewInternalPrices();
  const showCommercialPrices = operationUser?.role === 'PDG';
  // Prix base (achat + 8 %) et Prix gros commercial (achat + 18 %) : PDG et commercial.
  const showCommercialTariffs = operationUser?.role === 'PDG' || operationUser?.role === 'Commercial';
  const [searchInput, setSearchInput] = useState('');
  const [searchInput2, setSearchInput2] = useState('');
  const [priceInput, setPriceInput] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [searchTerm2, setSearchTerm2] = useState('');
  const [priceTerm, setPriceTerm] = useState('');
  const [filterCategory, setFilterCategory] = useState('');
  const [publicationFilter, setPublicationFilter] = useState<'' | '1' | '0'>('');
  const [orderingCategory, setOrderingCategory] = useState<number | null>(null);
  const [missingImageOnly, setMissingImageOnly] = useState(false);
  const [missingCategoryOnly, setMissingCategoryOnly] = useState(false);
  const [missingBrandOnly, setMissingBrandOnly] = useState(false);
  const [unvalidatedNameOnly, setUnvalidatedNameOnly] = useState(false);
  const [negativeStockOnly, setNegativeStockOnly] = useState(false);
  const [tableScrollRequest, setTableScrollRequest] = useState(0);
  const productsTableRef = useRef<HTMLDivElement | null>(null);
  const [activeTab, setActiveTab] = useState<'Produits' | 'Produits non stockables' | 'Services'>('Produits');
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(30);
  const [sortMode, setSortMode] = useState<'recent' | 'quantite_desc' | 'quantite_asc'>('recent');

  const productType =
    activeTab === 'Services'
      ? 'service'
      : activeTab === 'Produits non stockables'
        ? 'non_stockable'
        : 'stockable';

  // Load from backend
  const { data: productsApiData, refetch: refetchProducts } = useGetProductsPaginatedQuery({
    page: currentPage,
    limit: itemsPerPage,
    q: searchTerm || undefined,
    q2: searchTerm2 || undefined,
    price: priceTerm || undefined,
    category_id: filterCategory || undefined,
    ecom_published: publicationFilter || undefined,
    missing_image: missingImageOnly || undefined,
    missing_category: missingCategoryOnly || undefined,
    missing_brand: missingBrandOnly || undefined,
    unvalidated_name: unvalidatedNameOnly || undefined,
    negative_stock: negativeStockOnly || undefined,
    type: productType,
    sortBy: sortMode === 'recent' ? 'id' : 'quantite',
    sortDir: sortMode === 'quantite_asc' ? 'asc' : 'desc',
  });
  // Every stockable product below zero, whatever the page or filters shown.
  const { data: negativeStockData } = useGetProductsPaginatedQuery({
    page: 1,
    limit: 5,
    negative_stock: true,
    type: 'stockable',
    sortBy: 'quantite',
    sortDir: 'asc',
  });
  // Catalogue totals for the cards (the table only holds the current page).
  const { data: stockableCountData } = useGetProductsPaginatedQuery({ page: 1, limit: 1, type: 'stockable' });
  const { data: serviceCountData } = useGetProductsPaginatedQuery({ page: 1, limit: 1, type: 'service' });
  const { data: nonStockableCountData } = useGetProductsPaginatedQuery({ page: 1, limit: 1, type: 'non_stockable' });
  const {
    data: categoriesApiData,
    isLoading: areCategoriesLoading,
    isError: categoriesLoadFailed,
  } = useGetCategoriesQuery();
  const {
    data: brands = [],
    isLoading: areBrandsLoading,
    isError: brandsLoadFailed,
  } = useGetBrandsQuery();
  // Keep legacy selectors as fallback during transition
  const productsState = useSelector(selectProducts);
  const categoriesState = useSelector(selectCategories);
  const products = productsApiData?.data ?? productsState;
  const productsMeta = productsApiData?.meta;
  const categories = categoriesApiData ?? categoriesState;

  const categoryChildrenMap = useMemo(() => {
    const childrenMap = new Map<number, Category[]>();
    categories.forEach((c: Category) => {
      if (c.parent_id) {
        const list = childrenMap.get(c.parent_id) || [];
        list.push(c);
        childrenMap.set(c.parent_id, list);
      }
    });
    return childrenMap;
  }, [categories]);

  const organizedCategories = useMemo(() => {
    const roots = categories.filter((c: Category) => !c.parent_id);
    const result: { id: number; nom: string; level: number }[] = [];

    const traverse = (cats: Category[], level: number) => {
      cats.forEach(c => {
        result.push({ id: c.id, nom: c.nom, level });
        const children = categoryChildrenMap.get(c.id);
        if (children) {
          traverse(children, level + 1);
        }
      });
    };

    traverse(roots, 0);
    return result;
  }, [categories, categoryChildrenMap]);

  const categoryFilterOptions = useMemo(() => ([
    { value: '', label: 'Toutes les catégories' },
    ...organizedCategories.map((category) => ({
      value: String(category.id),
      label: `${' '.repeat(category.level * 4)}${category.nom}`,
    })),
  ]), [organizedCategories]);

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isCategoryModalOpen, setIsCategoryModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [deleteProductMutation] = useDeleteProductMutation();
  const [setProductVerification] = useSetProductVerificationMutation();
  const [verifyingProductId, setVerifyingProductId] = useState<number | null>(null);
  const handleVerification = async (product: Product) => {
    const verified = Boolean(product.is_verified);
    const answer = await Swal.fire({
      title: verified ? 'Produit vérifié' : 'Vérifier ce produit',
      text: `${product.designation} — ${verified ? 'retirer la vérification ?' : 'marquer comme vérifié ?'}`,
      icon: 'question',
      showCancelButton: true,
      confirmButtonText: verified ? 'Retirer la vérification' : 'Marquer comme vérifié',
      cancelButtonText: 'Annuler',
    });
    if (!answer.isConfirmed) return;
    try {
      setVerifyingProductId(product.id);
      await setProductVerification({ id: product.id, verified: !verified }).unwrap();
      showSuccess(verified ? 'Vérification retirée' : 'Produit marqué comme vérifié');
    } catch (error: any) {
      showError(error?.data?.message || 'Impossible de mettre à jour la vérification');
    } finally {
      setVerifyingProductId(null);
    }
  };
  const [changeProductBaseUnit, { isLoading: isChangingBaseUnit }] = useChangeProductBaseUnitMutation();
  const [bulkAttachProducts, { isLoading: isBulkAttaching }] = useBulkAttachProductsMutation();
  const [convertProductsToVariants] = useConvertProductsToVariantsMutation();
  const [cloneProductPhotos] = useCloneProductPhotosMutation();
  const [uploadProductMainAndGalleryImage] = useUploadProductMainAndGalleryImageMutation();
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [selectedVariantIds, setSelectedVariantIds] = useState<Set<number>>(new Set());
  const [isAttachmentDialogOpen, setIsAttachmentDialogOpen] = useState(false);
  const [baseUnitProduct, setBaseUnitProduct] = useState<any | null>(null);
  const [baseUnitChoice, setBaseUnitChoice] = useState('label:u');
  const [customBaseUnit, setCustomBaseUnit] = useState('');
  const [attachmentTargetType, setAttachmentTargetType] = useState<'category' | 'brand'>('category');
  const [attachmentTargetId, setAttachmentTargetId] = useState('');
  const [keepExistingCategories, setKeepExistingCategories] = useState(true);
  const [attachmentTargetSearch, setAttachmentTargetSearch] = useState('');
  const [isConvertingToVariants, setIsConvertingToVariants] = useState(false);
  const [isCloningPhotos, setIsCloningPhotos] = useState(false);
  const [isCloningToOwnVariants, setIsCloningToOwnVariants] = useState(false);
  const [imageDropIntent, setImageDropIntent] = useState<{
    rowId: string;
    target: ProductImageTarget;
    left: number;
    width: number;
  } | null>(null);
  const stockTableScrollRef = useRef<HTMLDivElement>(null);
  const [uploadingImageProductId, setUploadingImageProductId] = useState<string | null>(null);
  const [isTranslating, setIsTranslating] = useState(false);
  const [isGeneratingSpecs, setIsGeneratingSpecs] = useState(false);
  const [isExportingStockExcel, setIsExportingStockExcel] = useState(false);
  const [isGeneratingStockPdf, setIsGeneratingStockPdf] = useState(false);
  // translation mutation
  const [translateProducts] = useTranslateProductsMutation();
  const [generateSpecs] = useGenerateSpecsMutation();
  const [toggleEcomStock] = useToggleEcomStockMutation();
  const [setCommercialHidden] = useSetProductCommercialHiddenMutation();
  const normalizedAttachmentTargetSearch = normalizeSearchText(attachmentTargetSearch);
  const filteredAttachmentCategories = useMemo(() => {
    if (!normalizedAttachmentTargetSearch) return organizedCategories;
    return organizedCategories.filter((category) => (
      normalizeSearchText(category.nom).includes(normalizedAttachmentTargetSearch)
      || String(category.id) === attachmentTargetId
    ));
  }, [attachmentTargetId, normalizedAttachmentTargetSearch, organizedCategories]);
  const filteredAttachmentBrands = useMemo(() => {
    if (!normalizedAttachmentTargetSearch) return brands;
    return brands.filter((brand) => (
      normalizeSearchText(brand.nom).includes(normalizedAttachmentTargetSearch)
      || String(brand.id) === attachmentTargetId
    ));
  }, [attachmentTargetId, brands, normalizedAttachmentTargetSearch]);
  const selectedPhotoTargetCount = selectedIds.size + selectedVariantIds.size;
  const selectedProductForVariantClone = useMemo(() => {
    if (selectedIds.size !== 1) return null;
    const selectedProductId = Array.from(selectedIds)[0];
    const selectedProduct = (products || []).find((product: any) => (
      Number(product.id) === Number(selectedProductId)
    ));
    return selectedProduct && Array.isArray(selectedProduct.variants) && selectedProduct.variants.length > 0
      ? selectedProduct
      : null;
  }, [products, selectedIds]);

  // Unit display selection per product (keyed by product id or originalId for variants)
  const [unitSelection, setUnitSelection] = useState<Record<string, string>>({});
  const [hoverPreview, setHoverPreview] = useState<null | {
    url: string;
    x: number;
    y: number;
    alt: string;
  }>(null);
  const [snapshotHover, setSnapshotHover] = useState<null | {
    rows: any[];
    x: number;
    y: number;
    designation: string;
  }>(null);

  const getTabForProduct = (product: Partial<Product> & { non_stockable?: boolean | number | null; est_service?: boolean | number | null }) => {
    if (product.est_service) return 'Services' as const;
    if (product.non_stockable) return 'Produits non stockables' as const;
    return 'Produits' as const;
  };

  const formatNum = (n: number) => String(parseFloat((Number(n || 0)).toFixed(2)));

  // Dynamically compute percentage from actual prices: pct = ((price / prix_achat) - 1) * 100
  const computePct = (price: any, prixAchat: number): string => {
    const p = Number(price);
    if (!Number.isFinite(p) || prixAchat <= 0) return '0';
    const pct = ((p / prixAchat) - 1) * 100;
    return parseFloat(pct.toFixed(2)).toString();
  };

  const getSnapshotAwareQuantite = (p: any) => {
    const hasRequiredVariants =
      !p?.isVariantRow &&
      (p?.has_variants === true || p?.has_variants === 1) &&
      (p?.is_obligatoire_variant === true || p?.is_obligatoire_variant === 1 || p?.isObligatoireVariant === true);

    if (hasRequiredVariants && Array.isArray(p?.variants) && p.variants.length > 0) {
      return p.variants.reduce((sum: number, variant: any) => {
        const snapshotQty = variant?.snapshot_quantite_total;
        const qty = snapshotQty === null || snapshotQty === undefined
          ? Number(variant?.stock_quantity || 0)
          : Number(snapshotQty);
        return sum + (Number.isFinite(qty) ? qty : Number(variant?.stock_quantity || 0));
      }, 0);
    }

    // Prefer snapshot totals when backend provides them
    const v = p?.snapshot_quantite_total;
    if (v === null || v === undefined) return Number(p?.quantite || 0);
    const n = Number(v);
    return Number.isFinite(n) ? n : Number(p?.quantite || 0);
  };

  const getSnapshotDisplayPrices = resolveStockDisplayPrices;

  const unitOptionsForProduct = (prod: any) => {
    const base = prod.base_unit || 'u';
    const opts: Array<{ key: string; label: string; factor: number; prix_vente?: number | null; prix_vente_2?: number | null; facteur_isNormal?: number }> = [
      { key: 'base', label: base, factor: 1, prix_vente: null }
    ];
    if (Array.isArray(prod.units)) {
      prod.units.forEach((u: any) => {
        if (!u || Number(u.is_default) === 1) return;
        const f = Number(u.conversion_factor) || 1;
        const name = String(u.unit_name || `${f} ${base}`);
        const pv = u.prix_vente === null || u.prix_vente === undefined || u.prix_vente === '' ? null : Number(u.prix_vente);
        const pv2 = u.prix_vente_2 == null || u.prix_vente_2 === '' ? null : Number(u.prix_vente_2);
        opts.push({ prix_vente_2: pv2 != null && Number.isFinite(pv2) ? pv2 : null, key: `id:${u.id ?? name}`, label: name, factor: f, facteur_isNormal: Number(u.facteur_isNormal ?? 1), prix_vente: Number.isFinite(pv as any) ? (pv as any) : null });
      });
    }
    return opts;
  };

  const getSelectedUnitKey = (prod: any) => {
    const keyBase = prod.isVariantRow ? String(prod.originalId) : String(prod.id);
    return unitSelection[keyBase] || 'base';
  };

  const getSelectedUnitFactor = (prod: any) => {
    const key = getSelectedUnitKey(prod);
    const opts = unitOptionsForProduct(prod);
    const found = opts.find(o => o.key === key);
    return found ? Number(found.factor) || 1 : 1;
  };

  const getSelectedUnitPrixVenteOverride = (prod: any) => {
    const key = getSelectedUnitKey(prod);
    const opts = unitOptionsForProduct(prod);
    const found = opts.find(o => o.key === key);
    const pv = !prod.isVariantRow && found?.facteur_isNormal === 0 ? found.prix_vente : null;
    const numericPrice = Number(pv);
    return pv === null || pv === undefined || !Number.isFinite(numericPrice) || numericPrice <= 0
      ? null
      : numericPrice;
  };

  // A parent with variants holds no stock of its own: each variant is edited on its row.
  const canEditRowStock = (prod: any) => canAdjustStock && !prod.est_service && !prod.non_stockable
    && (prod.isVariantRow || !(Array.isArray(prod.variants) && prod.variants.length > 0));

  const openStockEdit = (prod: any) => {
    setStockEditTarget({
      productId: Number(prod.isVariantRow ? prod.originalId : prod.id),
      variantId: prod.isVariantRow ? Number(prod.variantId) : null,
      name: String(prod.designation || ''),
      currentBase: getSnapshotAwareQuantite(prod),
      baseUnitLabel: prod.base_unit || 'u',
      units: unitOptionsForProduct(prod).map(({ key, label, factor }) => ({ key, label, factor: Number(factor) || 1 })),
      initialUnitKey: getSelectedUnitKey(prod),
    });
  };

  const startInlineStockEdit = (prod: any) => {
    if (!canAdjustStock || prod.est_service || prod.non_stockable) return;
    if (!canEditRowStock(prod)) {
      showError('Ce produit a des variantes : double-cliquez sur la quantité de chaque variante.');
      return;
    }
    setInlineStockRowId(String(prod.id));
  };

  const getSelectedUnitPrixVente2Override = (prod: any) => {
    if (prod.isVariantRow) return null;
    return unitOptionsForProduct(prod).find(option => option.key === getSelectedUnitKey(prod))?.prix_vente_2 ?? null;
  };

  const getUnitDisplayPrices = (prod: any) => convertStockUnitPrices(
    getSnapshotDisplayPrices(prod), getSelectedUnitFactor(prod), getSelectedUnitPrixVenteOverride(prod), getSelectedUnitPrixVente2Override(prod)
  );

  const getSelectedUnitLabel = (prod: any) => {
    const key = getSelectedUnitKey(prod);
    const opts = unitOptionsForProduct(prod);
    const found = opts.find(o => o.key === key);
    return found ? found.label : (prod.base_unit || 'u');
  };

  const handleEdit = (product: any) => {
    if (!canPerformOperation(operationUser, 'produit_modifier')) { showError('Modification des produits non autorisée.'); return; }
    const realProduct = product.isVariantRow
      ? products.find((p: any) => p.id === product.originalId)
      : product;
    setEditingProduct(realProduct || product);
    setIsModalOpen(true);
  };

  const openBaseUnitDialog = (product: any) => {
    const realProduct = product.isVariantRow
      ? products.find((p: any) => Number(p.id) === Number(product.originalId))
      : product;
    if (!realProduct) return;
    const currentBase = String(realProduct.base_unit || 'u');
    const standardUnits = ['u', 'kg', 'm3', 'l', 'm', 'm2'];
    setBaseUnitProduct(realProduct);
    setBaseUnitChoice(standardUnits.includes(currentBase) ? `label:${currentBase}` : 'custom');
    setCustomBaseUnit(standardUnits.includes(currentBase) ? '' : currentBase);
  };

  const handleChangeBaseUnit = async () => {
    if (!baseUnitProduct) return;
    let sourceUnitId = baseUnitChoice.startsWith('unit:')
      ? Number(baseUnitChoice.slice('unit:'.length))
      : undefined;
    let sourceUnit = sourceUnitId
      ? (baseUnitProduct.units || []).find((unit: any) => Number(unit.id) === sourceUnitId)
      : null;
    const nextBaseUnit = sourceUnit
      ? String(sourceUnit.unit_name || '').trim()
      : baseUnitChoice === 'custom'
        ? customBaseUnit.replace(/\s+/g, ' ').trim()
        : baseUnitChoice.slice('label:'.length);
    if (!sourceUnit && nextBaseUnit.toLocaleLowerCase('fr') !== String(baseUnitProduct.base_unit || 'u').toLocaleLowerCase('fr')) {
      const matches = (baseUnitProduct.units || []).filter((unit: any) =>
        String(unit.unit_name || '').trim().toLocaleLowerCase('fr') === nextBaseUnit.toLocaleLowerCase('fr'));
      if (matches.length === 1) {
        sourceUnit = matches[0];
        sourceUnitId = Number(sourceUnit.id);
      }
    }
    if (!nextBaseUnit) {
      showError('Saisissez le nom de la nouvelle unité de base.');
      return;
    }

    if (sourceUnit) {
      const factor = Number(sourceUnit.conversion_factor) || 0;
      const confirmation = await showConfirmation(
        `1 ${nextBaseUnit} = ${formatNum(factor)} ${baseUnitProduct.base_unit || 'u'}. Les quantités, les prix, les variantes, les stocks d’achat et les autres facteurs seront convertis automatiquement. Les anciens bons garderont leur unité d’origine.`,
        `Définir « ${nextBaseUnit} » comme unité de base ?`,
        'Oui, convertir',
        'Annuler'
      );
      if (!confirmation.isConfirmed) return;
    }

    try {
      await changeProductBaseUnit({
        id: Number(baseUnitProduct.id),
        base_unit: nextBaseUnit,
        ...(sourceUnitId ? { source_unit_id: sourceUnitId } : {}),
      }).unwrap();
      setUnitSelection((previous) => ({ ...previous, [String(baseUnitProduct.id)]: 'base' }));
      setBaseUnitProduct(null);
      setBaseUnitChoice('label:u');
      setCustomBaseUnit('');
      showSuccess(sourceUnit ? 'Unité de base convertie avec succès' : 'Unité de base mise à jour');
      refetchProducts?.();
    } catch (error: any) {
      console.error("Erreur lors du changement d’unité de base:", error);
      showError(error?.data?.message || error?.error || "Impossible de changer l’unité de base.");
    }
  };

  const handleDelete = async (id: number) => {
    if (!canPerformOperation(operationUser, 'produit_archiver')) { showError('Archivage des produits non autorisé.'); return; }
    const result = await showConfirmation(
      'Cette action est irréversible.',
      'Êtes-vous sûr de vouloir supprimer ce produit ?',
      'Oui, supprimer',
      'Annuler'
    );

    if (result.isConfirmed) {
      try {
        await deleteProductMutation({ id }).unwrap();
        showSuccess('Produit supprimé avec succès');
        console.log('Produit supprimé via Redux Persist');
      } catch (error) {
        console.error('Erreur lors de la suppression:', error);
        showError('Erreur lors de la suppression du produit');
      }
    }
  };

  const flattenedProducts = useMemo(() => {
    const rows: any[] = [];
    const source = products || [];
    source.forEach((product: any) => {
      if (product.is_deleted === 1) return;

      // Add main product
      rows.push(product);

      // Add variants
      if (product.variants && Array.isArray(product.variants)) {
        product.variants.forEach((variant: any) => {
          const variantReference = String(
            variant.reference ?? variant.ref ?? variant.reference_variante ?? ''
          ).trim();
          const parentReference = String(product.reference ?? product.id ?? '').trim();
          rows.push({
            ...product,
            id: `var-${variant.id}`,
            originalId: product.id,
            variantId: Number(variant.id),
            designation: `${product.designation} - ${variant.variant_name}`,
            parent_designation: product.designation,
            variant_name: variant.variant_name,
            reference: variantReference || parentReference,
            variant_reference: variantReference,
            parent_reference: parentReference,
            prix_achat: variant.prix_achat,
            ...getStockVariantCostFields(variant),
            prix_vente: variant.prix_vente,
            prix_vente_2: variant.prix_vente_2 ?? product.prix_vente_2,
            prix_commercial: variant.prix_commercial ?? product.prix_commercial,
            prix_commercial_2: variant.prix_commercial_2 ?? product.prix_commercial_2,
            quantite: variant.stock_quantity,
            snapshot_quantite_total: variant.snapshot_quantite_total ?? null,
            snapshot_prix_achat_old: variant.snapshot_prix_achat_old ?? null,
            snapshot_prix_vente_old: variant.snapshot_prix_vente_old ?? null,
            snapshot_prix_vente_2_old: variant.snapshot_prix_vente_2_old ?? null,
            cout_revient_moyen_snapshot: variant.cout_revient_moyen_snapshot ?? null,
            snapshot_display: variant.snapshot_display ?? null,
            isVariantRow: true,
            name_validation_correct: variant.name_validation_correct,
            variant_image_url: variant.image_url || null,
          });
        });
      }
    });
    return rows;
  }, [products]);

  const filteredProducts = useMemo(() => {
    return filterStockRowsByUnvalidatedName(filterStockRowsByMissingImage(flattenedProducts, missingImageOnly), unvalidatedNameOnly);
  }, [flattenedProducts, missingImageOnly, unvalidatedNameOnly]);

  const handleExportExcel = async () => {
    setIsExportingStockExcel(true);
    try {
      const categoryLabel = filterCategory
        ? (organizedCategories.find((c) => String(c.id) === String(filterCategory))?.nom || '')
        : '';
      const params = new URLSearchParams();
      params.set('type', productType);
      if (searchTerm) params.set('q', searchTerm);
      if (searchTerm2) params.set('q2', searchTerm2);
      if (priceTerm) params.set('price', priceTerm);
      if (filterCategory) params.set('category_id', String(filterCategory));
      if (publicationFilter) params.set('ecom_published', publicationFilter);
      if (missingImageOnly) params.set('missing_image', 'true');
      if (missingCategoryOnly) params.set('missing_category', 'true');
      if (missingBrandOnly) params.set('missing_brand', 'true');
      if (unvalidatedNameOnly) params.set('unvalidated_name', 'true');
      if (negativeStockOnly) params.set('negative_stock', 'true');
      if (categoryLabel) params.set('category_label', categoryLabel);

      const resp = await fetch(`/api/products/stock-excel?${params.toString()}`, {
        headers: authToken ? { authorization: `Bearer ${authToken}` } : undefined,
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);

      const blob = await resp.blob();
      const url = window.URL.createObjectURL(blob);
      const suffix = activeTab === 'Services' ? 'services' : activeTab === 'Produits non stockables' ? 'produits-non-stockables' : 'produits';
      const a = document.createElement('a');
      a.href = url;
      a.download = `stock-${suffix}-${new Date().toISOString().slice(0, 10)}.xlsx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
      showSuccess('Fichier Excel du stock téléchargé');
      return;
    } catch (e) {
      console.error(e);
      showError('Erreur lors de la generation du fichier Excel stock');
      return;
    } finally {
      setIsExportingStockExcel(false);
    }
  };

  const handlePrintStockPdf = async () => {
    // PDF is generated server-side (snapshot-aware, full Arabic support) and
    // streamed back as a download. Exports ALL products matching current filters.
    setIsGeneratingStockPdf(true);
    try {
      const categoryLabel = filterCategory
        ? (organizedCategories.find((c) => String(c.id) === String(filterCategory))?.nom || '')
        : '';
      const params = new URLSearchParams();
      params.set('type', productType);
      if (searchTerm) params.set('q', searchTerm);
      if (searchTerm2) params.set('q2', searchTerm2);
      if (priceTerm) params.set('price', priceTerm);
      if (filterCategory) params.set('category_id', String(filterCategory));
      if (publicationFilter) params.set('ecom_published', publicationFilter);
      if (missingImageOnly) params.set('missing_image', 'true');
      if (missingCategoryOnly) params.set('missing_category', 'true');
      if (missingBrandOnly) params.set('missing_brand', 'true');
      if (unvalidatedNameOnly) params.set('unvalidated_name', 'true');
      if (negativeStockOnly) params.set('negative_stock', 'true');
      if (categoryLabel) params.set('category_label', categoryLabel);

      const resp = await fetch(`/api/products/stock-pdf?${params.toString()}`, {
        headers: authToken ? { authorization: `Bearer ${authToken}` } : undefined,
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const blob = await resp.blob();
      const url = window.URL.createObjectURL(blob);
      const suffix = activeTab === 'Services' ? 'services' : activeTab === 'Produits non stockables' ? 'produits-non-stockables' : 'produits';
      const a = document.createElement('a');
      a.href = url;
      a.download = `stock-${suffix}-${new Date().toISOString().slice(0, 10)}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
      showSuccess('PDF stock généré');
    } catch (e) {
      console.error(e);
      showError('Erreur lors de la génération du PDF stock');
    } finally {
      setIsGeneratingStockPdf(false);
    }
  };

  // Pagination
  const totalItems = productsMeta?.total ?? filteredProducts.length;
  const totalPages = productsMeta?.totalPages ?? Math.ceil(totalItems / itemsPerPage);
  const startIndex = (currentPage - 1) * itemsPerPage;
  const endIndex = startIndex + itemsPerPage;
  const paginatedProducts = filteredProducts;

  // Réinitialiser la page quand on change les filtres
  React.useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, searchTerm2, priceTerm, filterCategory, publicationFilter, missingImageOnly, missingCategoryOnly, missingBrandOnly, unvalidatedNameOnly, negativeStockOnly, activeTab, itemsPerPage, sortMode]);

  const handleSearch = () => {
    setCurrentPage(1);
    setSearchTerm(searchInput.trim());
    setSearchTerm2(searchInput2.trim());
    setPriceTerm(priceInput.trim().replace(',', '.'));
  };

  // Negative-stock warning: show the matching rows in the table, other filters cleared.
  const clearStockFilters = () => {
    setSearchInput(''); setSearchInput2(''); setPriceInput('');
    setSearchTerm(''); setSearchTerm2(''); setPriceTerm('');
    setFilterCategory(''); setPublicationFilter('');
    setMissingImageOnly(false); setMissingCategoryOnly(false); setMissingBrandOnly(false); setUnvalidatedNameOnly(false);
    setActiveTab('Produits');
    setCurrentPage(1);
  };
  const showNegativeStock = () => {
    clearStockFilters();
    setNegativeStockOnly(true);
    setSortMode('quantite_asc');
    setTableScrollRequest((n) => n + 1);
  };
  const showProductInTable = (productId: number | string) => {
    clearStockFilters();
    setNegativeStockOnly(false);
    setSearchInput(String(productId));
    setSearchTerm(String(productId));
    setTableScrollRequest((n) => n + 1);
  };
  React.useEffect(() => {
    if (tableScrollRequest) productsTableRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [tableScrollRequest]);

  const handleProductImageDrop = async (
    event: React.DragEvent<HTMLTableRowElement>,
    product: any
  ) => {
    event.preventDefault();
    event.stopPropagation();
    const { target } = getVisibleImageDropSurface(event, stockTableScrollRef.current);
    setImageDropIntent(null);

    if (uploadingImageProductId !== null) return;

    const destinationLabel = target === 'main_and_gallery'
      ? 'l’image principale et la galerie'
      : 'la galerie uniquement';

    const image = Array.from(event.dataTransfer.files || []).find((file) => {
      const extensionIsAllowed = /\.(jpe?g|png|webp)$/i.test(file.name);
      return ['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || extensionIsAllowed;
    });
    if (!image) {
      showError(`Dépôt vers ${destinationLabel} : utilisez une image JPG, PNG ou WebP.`);
      return;
    }
    if (image.size > 10 * 1024 * 1024) {
      showError(`Dépôt vers ${destinationLabel} : l’image ne doit pas dépasser 10 Mo.`);
      return;
    }

    const rowId = String(product.id);
    const productId = Number(product.isVariantRow ? product.originalId : product.id);
    const variantId = product.isVariantRow ? Number(product.variantId) : undefined;
    setUploadingImageProductId(rowId);
    setHoverPreview(null);
    try {
      const result = await uploadProductMainAndGalleryImage({
        id: productId,
        variantId,
        image,
        target,
      }).unwrap();
      const successDestination = result.target === 'main_and_gallery'
        ? 'comme image principale et dans la galerie'
        : 'dans la galerie uniquement';
      showSuccess(`Image ajoutée ${successDestination} de « ${result.product.designation} ».`);
      refetchProducts?.();
    } catch (error: any) {
      console.error('Erreur dépôt image produit:', error);
      showError(
        `Échec du dépôt vers ${destinationLabel} : ${
          error?.data?.message
          || error?.error
          || 'erreur lors de l’envoi de l’image'
        }`
      );
    } finally {
      setUploadingImageProductId(null);
    }
  };

  const handleBulkAttachment = async () => {
    const targetId = Number(attachmentTargetId);
    if (selectedIds.size === 0 || !Number.isInteger(targetId) || targetId <= 0 || isBulkAttaching) return;

    try {
      const result = await bulkAttachProducts({
        productIds: Array.from(selectedIds),
        targetType: attachmentTargetType,
        targetId,
        keepExistingCategories: attachmentTargetType === 'category' ? keepExistingCategories : undefined,
      }).unwrap();
      const targetLabel = attachmentTargetType === 'category' ? 'catégorie' : 'marque';
      showSuccess(attachmentTargetType === 'category' && !keepExistingCategories
        ? `${result.updated} produit(s) transféré(s) vers la catégorie choisie.`
        : `${result.updated} produit(s) modifié(s) et rattaché(s) à la ${targetLabel}.`);
      setIsAttachmentDialogOpen(false);
      setAttachmentTargetId('');
      setAttachmentTargetSearch('');
      setSelectedIds(new Set());
      setSelectedVariantIds(new Set());
      refetchProducts?.();
    } catch (error: any) {
      console.error('Erreur rattachement en lot:', error);
      showError(
        error?.data?.message
        || error?.error
        || 'Erreur lors du rattachement des produits'
      );
    }
  };

  return (
    <div className="p-6">
      {/* Hover image preview (fixed overlay so it isn't clipped by table overflow) */}
      {orderingCategory !== null && <CategoryProductOrderModal key={orderingCategory} categoryId={orderingCategory} categoryName={categories.find(category => category.id === orderingCategory)?.nom || String(orderingCategory)} onClose={() => setOrderingCategory(null)} />}
      {hoverPreview?.url && typeof window !== 'undefined' && (() => {
        const maxW = 420;
        const maxH = 320;
        const pad = 16;
        const left = Math.max(
          pad,
          Math.min(hoverPreview.x + 18, window.innerWidth - maxW - pad)
        );
        const top = Math.max(
          pad,
          Math.min(hoverPreview.y + 18, window.innerHeight - maxH - pad)
        );

        return (
          <div
            className="fixed z-[9999] pointer-events-none"
            style={{ left, top, maxWidth: maxW, maxHeight: maxH }}
          >
            <div className="w-fit h-fit max-w-[420px] max-h-[320px] rounded-lg border border-gray-200 bg-white shadow-2xl overflow-hidden p-2">
              <img loading="lazy" decoding="async"
                src={hoverPreview.url}
                alt={hoverPreview.alt}
                className="block max-w-full max-h-[304px] object-contain bg-white"
              />
            </div>
          </div>
        );
      })()}

      {/* Multi-snapshot hover popup */}
      {snapshotHover && snapshotHover.rows.length > 0 && typeof window !== 'undefined' && (() => {
        const maxW = 500;
        const maxH = 400;
        const pad = 16;
        const left = Math.max(pad, Math.min(snapshotHover.x + 18, window.innerWidth - maxW - pad));
        const top = Math.max(pad, Math.min(snapshotHover.y + 18, window.innerHeight - maxH - pad));
        return (
          <div
            className="fixed z-[9999] pointer-events-none"
            style={{ left, top, maxWidth: maxW, maxHeight: maxH }}
          >
            <div className="w-fit h-fit max-w-[500px] max-h-[400px] rounded-lg border border-gray-200 bg-white shadow-2xl overflow-auto p-3">
              <div className="text-xs font-bold text-gray-800 mb-2 truncate max-w-[460px]">
                {snapshotHover.designation} — Snapshots multiples
              </div>
              <table className="text-xs w-full border-collapse">
                <thead>
                  <tr className="bg-gray-100">
                    <th className="px-2 py-1 text-left font-semibold">Bon</th>
                    <th className="px-2 py-1 text-right font-semibold">Qté</th>
                    {showInternalPrices && (<th className="px-2 py-1 text-right font-semibold">P.Achat</th>)}
                    <th className="px-2 py-1 text-right font-semibold">P.Vente</th>
                    <th className="px-2 py-1 text-right font-semibold">PV2</th>
                    <th className="px-2 py-1 text-right font-semibold">PV3</th>
                    {showInternalPrices && (<th className="px-2 py-1 text-right font-semibold">C.Revient</th>)}
                    {showCommercialPrices && (<th className="px-2 py-1 text-right font-semibold">P.Gros</th>)}
                  </tr>
                </thead>
                <tbody>
                  {(() => {
                    // Group rows with identical prices, sum their quantities
                    const grouped: Array<{ key: string; prix_achat: number | null; prix_vente: number | null; prix_vente_2: number | null; cout_revient: number | null; prix_gros: number | null; quantite: number; bons: string[] }> = [];
                    const keyMap = new Map<string, number>();
                    for (const r of snapshotHover.rows) {
                      const k = `${r.prix_achat ?? ''}|${r.prix_vente ?? ''}|${r.prix_vente_2 ?? ''}|${r.cout_revient ?? ''}|${r.prix_gros ?? ''}`;
                      const idx = keyMap.get(k);
                      if (idx !== undefined) {
                        grouped[idx].quantite += Number(r.quantite || 0);
                        grouped[idx].bons.push(r.bon_commande_id ? `Bon #${r.bon_commande_id}` : `#${r.id}`);
                      } else {
                        keyMap.set(k, grouped.length);
                        grouped.push({
                          key: k,
                          prix_achat: r.prix_achat,
                          prix_vente: r.prix_vente,
                          prix_vente_2: r.prix_vente_2,
                          cout_revient: r.cout_revient,
                          prix_gros: r.prix_gros,
                          quantite: Number(r.quantite || 0),
                          bons: [r.bon_commande_id ? `Bon #${r.bon_commande_id}` : `#${r.id}`],
                        });
                      }
                    }
                    return grouped.map((g, i) => (
                      <tr key={i} className="border-t border-gray-100 hover:bg-gray-50">
                        <td className="px-2 py-1 text-gray-600 max-w-[120px] truncate" title={g.bons.join(', ')}>{g.bons.length > 1 ? `${g.bons.length} bons` : g.bons[0]}</td>
                        <td className="px-2 py-1 text-right font-semibold">{formatNum(g.quantite)}</td>
                        {showInternalPrices && (<td className="px-2 py-1 text-right">{g.prix_achat != null ? `${formatNum(g.prix_achat)} DH` : '—'}</td>)}
                        <td className="px-2 py-1 text-right">{g.prix_vente != null ? `${formatNum(g.prix_vente)} DH` : '—'}</td>
                        <td className="px-2 py-1 text-right">{g.prix_vente_2 != null ? `${formatNum(g.prix_vente_2)} DH` : '—'}</td>
                        <td className="px-2 py-1 text-right">{g.prix_vente_2 != null ? `${formatNum(calculateSalePrice3(g.prix_vente_2))} DH` : '—'}</td>
                        {showInternalPrices && (<td className="px-2 py-1 text-right">{g.cout_revient != null ? `${formatNum(g.cout_revient)} DH` : '—'}</td>)}
                        {showCommercialPrices && (<td className="px-2 py-1 text-right">{g.prix_gros != null ? `${formatNum(g.prix_gros)} DH` : '—'}</td>)}
                      </tr>
                    ));
                  })()}
                </tbody>
              </table>
            </div>
          </div>
        );
      })()}

      {(() => {
        const negativeTotal = Number(negativeStockData?.meta?.total ?? 0);
        const negativeNames = (negativeStockData?.data || []) as any[];
        if (!negativeTotal && !negativeStockOnly) return null;
        if (negativeStockOnly) {
          return (
            <div role="status" className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
              <span aria-hidden="true" className="text-lg leading-5">⚠</span>
              <p className="font-semibold">Filtre actif : uniquement les {negativeTotal} article{negativeTotal > 1 ? 's' : ''} en stock négatif</p>
              <button type="button" onClick={() => setNegativeStockOnly(false)} className="ml-auto rounded-md border border-red-300 bg-white px-3 py-1 text-xs font-semibold text-red-800 hover:bg-red-100 focus:outline-none focus:ring-2 focus:ring-red-500">
                Retirer le filtre
              </button>
            </div>
          );
        }
        return (
          <div role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 text-sm text-red-900">
            <button
              type="button"
              onClick={showNegativeStock}
              title="Afficher dans le tableau uniquement les articles en stock négatif"
              className="flex w-full items-start gap-3 rounded-lg px-4 py-3 text-left hover:bg-red-100 focus:outline-none focus:ring-2 focus:ring-red-500"
            >
              <span aria-hidden="true" className="text-lg leading-5">⚠</span>
              <span className="flex-1">
                <span className="block font-semibold">{negativeTotal} article{negativeTotal > 1 ? 's' : ''} en stock négatif</span>
                <span className="mt-0.5 block text-xs text-red-800">Vérifiez les bons de sortie, les retours et le dernier comptage.</span>
              </span>
              <span className="shrink-0 self-center rounded-md bg-red-600 px-3 py-1 text-xs font-semibold text-white">Voir la liste →</span>
            </button>
            {negativeNames.length > 0 && (
              <div className="flex flex-wrap gap-1.5 border-t border-red-200 px-4 py-2">
                {negativeNames.map((p: any) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => showProductInTable(p.id)}
                    title={`Afficher ${p.designation} dans le tableau`}
                    className="rounded-full border border-red-300 bg-white px-2.5 py-0.5 text-xs text-red-800 hover:bg-red-100 focus:outline-none focus:ring-2 focus:ring-red-500"
                  >
                    {p.id} · {p.designation}
                  </button>
                ))}
                {negativeTotal > negativeNames.length && (
                  <button type="button" onClick={showNegativeStock} className="px-1 text-xs font-semibold text-red-800 underline hover:text-red-900">
                    + {negativeTotal - negativeNames.length} autre{negativeTotal - negativeNames.length > 1 ? 's' : ''}
                  </button>
                )}
              </div>
            )}
          </div>
        );
      })()}

      {/* Header */}
      <div className="flex flex-col xl:flex-row xl:justify-between xl:items-center gap-4 mb-6">
        <div className="flex flex-col gap-2">
          <h1 className="text-2xl font-bold text-gray-900">Gestion du Stock</h1>
          <div className="inline-flex rounded-md border border-gray-300 bg-white overflow-hidden w-fit">
            <button
              type="button"
              onClick={() => {
                setActiveTab('Produits');
                setSelectedIds(new Set());
                setSelectedVariantIds(new Set());
              }}
              className={`px-4 py-2 text-sm font-medium ${activeTab === 'Produits'
                ? 'bg-blue-600 text-white'
                : 'bg-white text-gray-700 hover:bg-gray-50'
                }`}
            >
              Produits
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('Services');
                setSelectedIds(new Set());
                setSelectedVariantIds(new Set());
              }}
              className={`px-4 py-2 text-sm font-medium ${activeTab === 'Services'
                ? 'bg-blue-600 text-white'
                : 'bg-white text-gray-700 hover:bg-gray-50'
                }`}
            >
              Services
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('Produits non stockables');
                setSelectedIds(new Set());
                setSelectedVariantIds(new Set());
              }}
              className={`px-4 py-2 text-sm font-medium ${activeTab === 'Produits non stockables'
                ? 'bg-blue-600 text-white'
                : 'bg-white text-gray-700 hover:bg-gray-50'
                }`}
            >
              Produits non stockables
            </button>
          </div>
        </div>
        <div className="action-toolbar flex flex-wrap gap-2 xl:max-w-[60rem] xl:justify-end">
          {/* Generate Specs Button */}
          {!isReadOnly && (<>
          <button
            onClick={async () => {
              if (selectedIds.size === 0) return;

              // We use SwAlert's input feature for the checkbox? 
              // Or simpler: just ask "Générer + Traduire" vs "Générer seulement" via buttons?
              // The user said "direcy option de traduire". 
              // Let's us showConfirmation with distinct confirmButtonText or similar? 
              // Limitation: showConfirmation is a simple wrapper around Swal.fire.
              // We can use Swal directly here for more control.

              // We can use Swal directly here for more control.

              const { isConfirmed, value: translate } = await Swal.fire({
                title: 'Génération Fiche Technique',
                html: `
                  <p>Générer la fiche technique et description pour ${selectedIds.size} produit(s) ?</p>
                  <p class="text-sm text-gray-500 mt-2">Cela utilisera l'IA pour simuler une recherche web.</p>
                  <div class="mt-4 flex items-center justify-center gap-2">
                    <input type="checkbox" id="swal-translate-opt" class="w-4 h-4 text-blue-600 rounded">
                    <label for="swal-translate-opt" class="text-sm font-medium text-gray-700">Traduire automatiquement après génération ?</label>
                  </div>
                `,
                icon: 'question',
                showCancelButton: true,
                confirmButtonColor: '#3085d6',
                cancelButtonColor: '#d33',
                confirmButtonText: 'Démarrer',
                cancelButtonText: 'Annuler',
                preConfirm: () => {
                  return (document.getElementById('swal-translate-opt') as HTMLInputElement)?.checked;
                }
              });

              if (!isConfirmed) return;

              setIsGeneratingSpecs(true);
              try {
                const ids = Array.from(selectedIds);
                let ok = 0;
                let errs = 0;
                let skipped = 0;

                // Send one request per product for better stability
                for (let i = 0; i < ids.length; i += 1) {
                  const id = ids[i];
                  try {
                    const res = await generateSpecs({
                      ids: [id],
                      force: true,
                      translate: !!translate,
                    }).unwrap();

                    const r0 = Array.isArray(res?.results) ? res.results[0] : undefined;
                    if (r0?.status === 'error') errs += 1;
                    else if (r0?.status === 'skipped') skipped += 1;
                    else ok += 1;
                  } catch (e) {
                    console.error('Erreur génération specs produit:', id, e);
                    errs += 1;
                  }
                }

                if (ok > 0) {
                  showSuccess(
                    `Génération terminée: ${ok} succès${skipped ? `, ${skipped} ignoré(s)` : ''}${errs ? `, ${errs} échecs` : ''}`
                  );
                  refetchProducts?.();
                } else if (errs > 0) {
                  showError(`Échec de la génération (${errs} erreurs)`);
                } else {
                  // Status skipped or no action
                  showSuccess('Aucune mise à jour nécessaire (déjà existant)');
                }
              } catch (e) {
                console.error(e);
                showError('Erreur lors de la génération');
              } finally {
                setIsGeneratingSpecs(false);
              }
            }}
            disabled={selectedIds.size === 0 || isGeneratingSpecs}
            className="flex items-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 rounded-md transition-colors disabled:opacity-50"
            title="Générer Fiche Technique + Description via IA"
          >
            {isGeneratingSpecs ? 'Génération...' : 'Fiche Tech. Auto'}
          </button>
          </>)}

          {/* Traduire button */}
          {!isReadOnly && (<>
          <button
            onClick={async () => {
              if (selectedIds.size === 0) return;
              setIsTranslating(true);
              try {
                const ids = Array.from(selectedIds);
                const res = await translateProducts({
                  ids,
                  commit: true,
                  force: true,
                  includeVariants: true,
                  models: { clean: 'gpt-5.2', translate: 'gpt-5.2' },
                }).unwrap();

                // Summarize results
                const ok = res?.results?.filter((r: any) => r.status === 'ok').length ?? 0;
                const errs = res?.results?.filter((r: any) => r.status === 'error').length ?? 0;
                const skipped = res?.results?.filter((r: any) => r.status === 'skipped').length ?? 0;
                showSuccess(`Traduction: ${ok} ok, ${skipped} ignoré(s), ${errs} erreur(s)`);
                setSelectedIds(new Set());
                setSelectedVariantIds(new Set());
                refetchProducts?.();
              } catch (e) {
                console.error(e);
                showError('Erreur lors de la traduction');
              } finally {
                setIsTranslating(false);
              }
            }}
            disabled={selectedIds.size === 0 || isTranslating}
            className="flex items-center gap-2 bg-purple-600 hover:bg-purple-700 text-white px-4 py-2 rounded-md transition-colors disabled:opacity-50"
            title="Traduire les désignations sélectionnées"
          >
            {isTranslating ? 'Traduction...' : 'Traduire'}
          </button>

          <button
            type="button"
            onClick={() => {
              if (selectedIds.size === 0) return;
              setAttachmentTargetType('category');
              setKeepExistingCategories(true);
              setAttachmentTargetId('');
              setIsAttachmentDialogOpen(true);
            }}
            disabled={selectedIds.size === 0 || isBulkAttaching}
            className="flex items-center gap-2 bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-md transition-colors disabled:cursor-not-allowed disabled:opacity-50"
            title="Rattacher les produits sélectionnés à une catégorie ou une marque"
          >
            <Link2 size={18} />
            Rattacher
          </button>

          <button
            onClick={async () => {
              if (selectedIds.size === 0) return;

              const { isConfirmed, value } = await Swal.fire({
                title: 'Convertir en variantes',
                html: `
                  <p>Les ${selectedIds.size} produit(s) sélectionné(s) seront ajoutés comme variantes du produit original.</p>
                  <p class="text-sm text-gray-500 mt-2">Les anciens produits seront archivés afin de conserver leurs bons et historiques.</p>
                `,
                input: 'text',
                inputLabel: 'ID ou Réf 2 du produit original',
                inputPlaceholder: 'Ex. 1250',
                inputAttributes: {
                  autocapitalize: 'off',
                  autocomplete: 'off',
                },
                showCancelButton: true,
                confirmButtonColor: '#d97706',
                confirmButtonText: 'Convertir',
                cancelButtonText: 'Annuler',
                inputValidator: (inputValue) => (
                  String(inputValue || '').trim()
                    ? undefined
                    : 'Saisissez la référence du produit original.'
                ),
              });

              const originalReference = String(value || '').trim();
              if (!isConfirmed || !originalReference) return;

              setIsConvertingToVariants(true);
              try {
                const result = await convertProductsToVariants({
                  productIds: Array.from(selectedIds),
                  originalReference,
                }).unwrap();
                showSuccess(
                  `${result.converted.length} produit(s) converti(s) en variantes de « ${result.originalProduct.designation} » (ID ${result.originalProduct.id}).`
                );
                setSelectedIds(new Set());
                setSelectedVariantIds(new Set());
                refetchProducts?.();
              } catch (error: any) {
                console.error('Erreur conversion en variantes:', error);
                showError(
                  error?.data?.message
                  || error?.error
                  || 'Erreur lors de la conversion des produits en variantes'
                );
              } finally {
                setIsConvertingToVariants(false);
              }
            }}
            disabled={selectedIds.size === 0 || isConvertingToVariants || activeTab === 'Services'}
            className="flex items-center gap-2 bg-amber-600 hover:bg-amber-700 text-white px-4 py-2 rounded-md transition-colors disabled:opacity-50"
            title="Convertir les produits sélectionnés en variantes d’un produit original"
          >
            <GitMerge size={18} />
            {isConvertingToVariants ? 'Conversion...' : 'Convertir en variantes'}
          </button>

          <button
            onClick={async () => {
              if (selectedPhotoTargetCount === 0) return;

              const { isConfirmed, value } = await Swal.fire({
                title: 'Cloner les photos',
                html: `
                  <p>L’image principale et toute la galerie du produit source seront copiées vers ${selectedIds.size} produit(s) et ${selectedVariantIds.size} variante(s) sélectionné(s).</p>
                  <p class="text-sm text-red-600 mt-2">Les photos actuelles des produits et variantes sélectionnés seront remplacées.</p>
                `,
                input: 'text',
                inputLabel: 'ID ou Réf 2 du produit source',
                inputPlaceholder: 'Ex. 1250',
                inputAttributes: {
                  autocapitalize: 'off',
                  autocomplete: 'off',
                },
                showCancelButton: true,
                confirmButtonColor: '#0891b2',
                confirmButtonText: 'Cloner les photos',
                cancelButtonText: 'Annuler',
                inputValidator: (inputValue) => (
                  String(inputValue || '').trim()
                    ? undefined
                    : 'Saisissez la référence du produit source.'
                ),
              });

              const sourceReference = String(value || '').trim();
              if (!isConfirmed || !sourceReference) return;

              setIsCloningPhotos(true);
              try {
                const result = await cloneProductPhotos({
                  productIds: Array.from(selectedIds),
                  variantIds: Array.from(selectedVariantIds),
                  sourceReference,
                }).unwrap();
                showSuccess(
                  `Photos de « ${result.sourceProduct.designation} » clonées vers ${result.updatedProductIds.length} produit(s) et ${result.updatedVariantIds.length} variante(s) : ${result.mainImageCloned ? 'image principale' : 'sans image principale'} et ${result.galleryImagesCloned} image(s) de galerie.`
                );
                setSelectedIds(new Set());
                setSelectedVariantIds(new Set());
                refetchProducts?.();
              } catch (error: any) {
                console.error('Erreur clonage photos:', error);
                showError(
                  error?.data?.message
                  || error?.error
                  || 'Erreur lors du clonage des photos'
                );
              } finally {
                setIsCloningPhotos(false);
              }
            }}
            disabled={selectedPhotoTargetCount === 0 || isCloningPhotos || isCloningToOwnVariants}
            className="flex items-center gap-2 bg-cyan-600 hover:bg-cyan-700 text-white px-4 py-2 rounded-md transition-colors disabled:opacity-50"
            title="Remplacer les photos des produits et variantes sélectionnés par celles d’un produit source"
          >
            <Images size={18} />
            {isCloningPhotos ? 'Clonage...' : 'Cloner les photos'}
          </button>

          <button
            onClick={async () => {
              if (!selectedProductForVariantClone) return;

              const variantIds = (selectedProductForVariantClone.variants ?? [])
                .map((variant: any) => Number(variant.id))
                .filter((id: number) => Number.isInteger(id) && id > 0);
              if (variantIds.length === 0) return;

              const { isConfirmed } = await Swal.fire({
                title: 'Cloner vers ses variantes',
                text: `L’image principale et toute la galerie de « ${selectedProductForVariantClone.designation} » seront copiées vers ses ${variantIds.length} variante(s). Les photos actuelles de toutes ses variantes seront remplacées.`,
                icon: 'question',
                showCancelButton: true,
                confirmButtonColor: '#2563eb',
                confirmButtonText: 'Cloner vers les variantes',
                cancelButtonText: 'Annuler',
              });
              if (!isConfirmed) return;

              setIsCloningToOwnVariants(true);
              try {
                const result = await cloneProductPhotos({
                  productIds: [],
                  variantIds,
                  sourceReference: String(selectedProductForVariantClone.id),
                }).unwrap();
                showSuccess(
                  `Les photos de « ${result.sourceProduct.designation} » ont été clonées vers ${result.updatedVariantIds.length} variante(s).`
                );
                setSelectedIds(new Set());
                setSelectedVariantIds(new Set());
                refetchProducts?.();
              } catch (error: any) {
                console.error('Erreur clonage vers les variantes:', error);
                showError(
                  error?.data?.message
                  || error?.error
                  || 'Erreur lors du clonage des photos vers les variantes'
                );
              } finally {
                setIsCloningToOwnVariants(false);
              }
            }}
            disabled={!selectedProductForVariantClone || isCloningToOwnVariants || isCloningPhotos}
            className="flex items-center gap-2 bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-md transition-colors disabled:opacity-50"
            title="Cloner les photos du produit sélectionné vers toutes ses variantes"
          >
            <Images size={18} />
            {isCloningToOwnVariants ? 'Clonage variantes...' : 'Cloner vers ses variantes'}
          </button>

          <button
            onClick={async () => {
              if (selectedIds.size === 0) return;
              const ids = Array.from(selectedIds);
              const label = activeTab === 'Services' ? 'service(s)' : 'produit(s)';
              const result = await showConfirmation(
                'Cette action est irréversible.',
                `Supprimer ${ids.length} ${label} sélectionné(s) ?`,
                'Oui, supprimer',
                'Annuler'
              );

              if (!result.isConfirmed) return;

              let ok = 0;
              let err = 0;
              for (const id of ids) {
                try {
                  await deleteProductMutation({ id }).unwrap();
                  ok += 1;
                } catch (e) {
                  console.error('Erreur suppression produit:', id, e);
                  err += 1;
                }
              }

              if (ok > 0) {
                showSuccess(`Suppression: ${ok} OK${err ? `, ${err} erreur(s)` : ''}`);
              }
              if (err > 0 && ok === 0) {
                showError('Erreur lors de la suppression des éléments sélectionnés');
              }

              setSelectedIds(new Set());
              setSelectedVariantIds(new Set());
              refetchProducts?.();
            }}
            disabled={selectedIds.size === 0}
            className="flex items-center gap-2 bg-red-600 hover:bg-red-700 text-white px-4 py-2 rounded-md transition-colors disabled:opacity-50"
            title="Supprimer les éléments sélectionnés"
          >
            Supprimer sélection
          </button>

          <button
            onClick={() => setIsCategoryModalOpen(true)}
            className="flex items-center gap-2 bg-green-600 hover:bg-green-700 text-white px-4 py-2 rounded-md transition-colors"
          >
            <Settings size={20} />
            Nouvelle Catégorie
          </button>
          </>)}
          <button
            onClick={handleExportExcel}
            title="Télécharger le fichier Excel du stock"
            disabled={isExportingStockExcel}
            className="flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 rounded-md transition-colors disabled:opacity-50"
          >
            <FileSpreadsheet size={20} />
            {isExportingStockExcel ? 'Excel...' : 'Télécharger Excel'}
          </button>
          <button
            onClick={handlePrintStockPdf}
            disabled={isGeneratingStockPdf}
            className="flex items-center gap-2 bg-slate-700 hover:bg-slate-800 text-white px-4 py-2 rounded-md transition-colors disabled:opacity-50"
            title="Télécharger le PDF du stock"
          >
            <Download size={20} />
            {isGeneratingStockPdf ? 'PDF...' : 'Télécharger PDF'}
          </button>
          {!isReadOnly && (<>
          <button
            onClick={() => {
              if (!canPerformOperation(operationUser, 'produit_creer')) { showError('Création des produits non autorisée.'); return; }
              setEditingProduct(null);
              setIsModalOpen(true);
            }}
            className="flex items-center gap-2 bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-md transition-colors"
          >
            <Plus size={20} />
            {activeTab === 'Services' ? 'Nouveau Service' : activeTab === 'Produits non stockables' ? 'Nouveau Produit Non Stockable' : 'Nouveau Produit'}
          </button>
          </>)}
        </div>
      </div>

      {/* Filters */}
      <div className="mb-6 grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_minmax(160px,0.5fr)_auto]">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400" size={20} />
          <input
            type="text"
            placeholder="Recherche 1 : ID, Réf 2 ou désignation…"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleSearch();
            }}
            className="w-full pl-10 pr-4 py-2 border border-gray-300 rounded-md focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
          />
        </div>
        <div className="hidden xl:flex items-center justify-center">
          <span className="rounded-full bg-violet-100 px-2.5 py-1 text-xs font-bold text-violet-700">OU</span>
        </div>
        <div className="relative">
          <span className="absolute left-3 top-1/2 -translate-y-1/2 rounded bg-violet-100 px-1.5 py-0.5 text-[10px] font-bold text-violet-700 xl:hidden">
            OU
          </span>
          <Search className="absolute left-12 top-1/2 -translate-y-1/2 text-gray-400 xl:left-3" size={20} />
          <input
            type="text"
            placeholder="Recherche 2 facultative…"
            value={searchInput2}
            onChange={(e) => setSearchInput2(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleSearch();
            }}
            className="w-full py-2 pl-20 pr-4 border border-violet-300 rounded-md focus:ring-2 focus:ring-violet-500 focus:border-violet-500 xl:pl-10"
          />
        </div>
        <input
          type="text"
          inputMode="decimal"
          aria-label="Rechercher par prix de vente"
          placeholder="Prix de vente (DH)"
          value={priceInput}
          onChange={(event) => setPriceInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') handleSearch();
          }}
          className="min-w-40 rounded-md border border-gray-300 px-4 py-2 focus:border-blue-500 focus:ring-2 focus:ring-blue-500"
        />
        <button
          type="button"
          onClick={handleSearch}
          className="inline-flex items-center justify-center gap-2 bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-md transition-colors"
        >
          <Search size={18} />
          Rechercher
        </button>
        <SearchableSelect
          className="min-w-56"
          value={filterCategory}
          onChange={(value) => {
            setFilterCategory(value);
            if (value) setMissingCategoryOnly(false);
          }}
          placeholder="Toutes les catégories"
          minSearchLength={0}
          options={categoryFilterOptions}
        />
        <select
          value={publicationFilter}
          onChange={(event) => {
            setPublicationFilter(event.target.value as typeof publicationFilter);
            setCurrentPage(1);
          }}
          aria-label="Publication e-commerce"
          className="px-4 py-2 border border-gray-300 rounded-md focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
        >
          <option value="">E-commerce : tous</option>
          <option value="1">Publiés en e-commerce</option>
          <option value="0">Non publiés en e-commerce</option>
        </select>
        <select
          value={sortMode}
          onChange={(e) => setSortMode(e.target.value as typeof sortMode)}
          className="px-4 py-2 border border-gray-300 rounded-md focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
          title="Trier les produits"
        >
          <option value="recent">Tri: plus recent</option>
          <option value="quantite_desc">Quantite: plus grand</option>
          <option value="quantite_asc">Quantite: plus petit</option>
        </select>
        {!isReadOnly && (<>
        <button type="button" disabled={!filterCategory || activeTab !== 'Produits'} onClick={() => setOrderingCategory(Number(filterCategory))} title={filterCategory ? 'Glisser les produits pour définir leur ordre sur le site' : 'Sélectionnez une catégorie pour classer ses produits'} className="rounded-md border border-blue-300 bg-blue-50 px-4 py-2 font-medium text-blue-700 disabled:opacity-40">
          Classer les produits de cette catégorie
        </button>
        </>)}
        <label className={`inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm font-medium transition-colors focus-within:ring-2 focus-within:ring-blue-500 focus-within:ring-offset-1 ${
          missingImageOnly
            ? 'border-blue-300 bg-blue-50 text-blue-800'
            : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
        }`}>
          <input
            type="checkbox"
            checked={missingImageOnly}
            onChange={(event) => {
              setMissingImageOnly(event.target.checked);
              setCurrentPage(1);
            }}
            className="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
          />
          <span className="whitespace-nowrap">Sans image uniquement</span>
        </label>
        <label className={`inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm font-medium transition-colors focus-within:ring-2 focus-within:ring-blue-500 focus-within:ring-offset-1 ${
          missingCategoryOnly
            ? 'border-blue-300 bg-blue-50 text-blue-800'
            : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
        }`}>
          <input
            type="checkbox"
            checked={missingCategoryOnly}
            onChange={(event) => {
              const checked = event.target.checked;
              setMissingCategoryOnly(checked);
              if (checked) setFilterCategory('');
              setCurrentPage(1);
            }}
            className="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
          />
          <span className="whitespace-nowrap">Sans catégorie</span>
        </label>
        <label className={`inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm font-medium transition-colors focus-within:ring-2 focus-within:ring-blue-500 focus-within:ring-offset-1 ${
          missingBrandOnly
            ? 'border-blue-300 bg-blue-50 text-blue-800'
            : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
        }`}>
          <input
            type="checkbox"
            checked={missingBrandOnly}
            onChange={(event) => {
              setMissingBrandOnly(event.target.checked);
              setCurrentPage(1);
            }}
            className="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
          />
          <span className="whitespace-nowrap">Sans marque</span>
        </label>
        <label title="Produits et variantes sans validation Correct dans la page Correction des noms" className={`inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm font-medium transition-colors focus-within:ring-2 focus-within:ring-blue-500 ${unvalidatedNameOnly ? 'border-blue-300 bg-blue-50 text-blue-800' : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'}`}>
          <input type="checkbox" checked={unvalidatedNameOnly} onChange={event => { setUnvalidatedNameOnly(event.target.checked); setCurrentPage(1); }} className="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500" />
          <span className="whitespace-nowrap">Sans validation « Correct »</span>
        </label>
        <label title="Articles dont le stock est en dessous de zéro" className={`inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm font-medium transition-colors focus-within:ring-2 focus-within:ring-red-500 ${negativeStockOnly ? 'border-red-300 bg-red-50 text-red-800' : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'}`}>
          <input type="checkbox" checked={negativeStockOnly} onChange={event => { setNegativeStockOnly(event.target.checked); setCurrentPage(1); }} className="h-4 w-4 rounded border-gray-300 text-red-600 focus:ring-red-500" />
          <span className="whitespace-nowrap">Stock négatif</span>
        </label>
      </div>

      {/* Stats Cards */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-6 mb-6">
        <div className="bg-white p-6 rounded-lg shadow">
          <div className="flex items-center">
            <Package className="text-blue-600" size={32} />
            <div className="ml-4">
              <p className="text-sm font-medium text-gray-600">Total Produits</p>
              <p className="text-3xl font-bold text-gray-900">{stockableCountData?.meta?.total ?? '—'}</p>
            </div>
          </div>
        </div>
        <div className="bg-white p-6 rounded-lg shadow">
          <div className="flex items-center">
            <Settings className="text-green-600" size={32} />
            <div className="ml-4">
              <p className="text-sm font-medium text-gray-600">Services</p>
              <p className="text-3xl font-bold text-gray-900">
                {serviceCountData?.meta?.total ?? '—'}
              </p>
            </div>
          </div>
        </div>
        <div className="bg-white p-6 rounded-lg shadow">
          <div className="flex items-center">
            <Package className="text-amber-600" size={32} />
            <div className="ml-4">
              <p className="text-sm font-medium text-gray-600">Non stockables</p>
              <p className="text-3xl font-bold text-gray-900">
                {nonStockableCountData?.meta?.total ?? '—'}
              </p>
            </div>
          </div>
        </div>
        <div className="bg-white p-6 rounded-lg shadow">
          <div className="flex items-center">
            <Package className="text-purple-600" size={32} />
            <div className="ml-4">
              <p className="text-sm font-medium text-gray-600">Catégories</p>
              <p className="text-3xl font-bold text-gray-900">{categories.length}</p>
            </div>
          </div>
        </div>
      </div>

      {/* Contrôles de pagination */}
      <div ref={productsTableRef} className="mb-4 flex justify-between items-center scroll-mt-4">
        <div className="flex items-center gap-4">
          <span className="text-sm text-gray-700">
            Affichage de {startIndex + 1} à {Math.min(endIndex, totalItems)} sur {totalItems} éléments
          </span>
        </div>
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-2">
            <span className="text-sm text-gray-700">Produits par page:</span>
            <select
              value={itemsPerPage}
              onChange={(e) => {
                setItemsPerPage(Number(e.target.value));
                setCurrentPage(1);
              }}
              className="border border-gray-300 rounded px-2 py-1 text-sm"
            >
              <option value={10}>10</option>
              <option value={20}>20</option>
              <option value={30}>30</option>
              <option value={50}>50</option>
              <option value={100}>100</option>
              <option value={500}>500</option>
            </select>
          </div>
        </div>
      </div>

      {/* Table */}
      <div className="bg-white rounded-lg shadow overflow-hidden">
        <div ref={stockTableScrollRef} className="overflow-x-auto" data-testid="stock-table-scroll">
          <table className="min-w-full divide-y divide-gray-200">
            <thead className="bg-gray-50">
              <tr>
                <th className="px-6 py-3">
                  {/* Select all products and variants on the current page */}
                  <input
                    type="checkbox"
                    checked={paginatedProducts.length > 0 && paginatedProducts.every((p: any) => (
                      p.isVariantRow
                        ? selectedVariantIds.has(Number(p.variantId))
                        : selectedIds.has(Number(p.id))
                    ))}
                    onChange={(e) => {
                      const next = new Set(selectedIds);
                      const nextVariants = new Set(selectedVariantIds);
                      if (e.target.checked) {
                        paginatedProducts.forEach((p: any) => {
                          if (p.isVariantRow) nextVariants.add(Number(p.variantId));
                          else next.add(Number(p.id));
                        });
                      } else {
                        paginatedProducts.forEach((p: any) => {
                          if (p.isVariantRow) nextVariants.delete(Number(p.variantId));
                          else next.delete(Number(p.id));
                        });
                      }
                      setSelectedIds(next);
                      setSelectedVariantIds(nextVariants);
                    }}
                    title="Sélectionner tous les produits et variantes de cette page"
                  />
                </th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Image</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">ID</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Réf 2</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Désignation</th>
                <th className="px-6 py-3 text-center text-xs font-medium text-gray-500 uppercase tracking-wider">Ecomm Stock</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Catégorie</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Marque</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Quantité</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Unité</th>
                {showInternalPrices && (<th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Prix d'achat</th>)}
                {showInternalPrices && (<th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Coût de revient</th>)}
                {showCommercialPrices && (<th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Prix gros</th>)}
                {showCommercialTariffs && <th className="px-6 py-3 text-left text-xs font-medium uppercase tracking-wider text-indigo-700" title="Prix d'achat + 8 %">Prix base</th>}
                {showCommercialTariffs && <th className="px-6 py-3 text-left text-xs font-medium uppercase tracking-wider text-indigo-700" title="Prix base + 10 % du prix d'achat">Prix gros com.</th>}
                {showCommercialPrices && <th className="px-6 py-3 text-center text-xs font-medium uppercase tracking-wider text-indigo-700" title="Cocher pour cacher ce produit du stock des commerciaux">Caché commercial</th>}
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Prix vente</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Prix vente 2</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider" title="PV2 − 3 % · automatique">Prix vente 3</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Type</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Actions</th>
              </tr>
            </thead>
            <tbody className="bg-white divide-y divide-gray-200">
              {paginatedProducts.map((product: any) => (
                <tr
                  key={product.id}
                  onDragEnter={(event) => {
                    if (uploadingImageProductId !== null) return;
                    if (hasSupportedDraggedImage(event.dataTransfer)) {
                      event.preventDefault();
                      setImageDropIntent({
                        rowId: String(product.id),
                        ...getVisibleImageDropSurface(event, stockTableScrollRef.current),
                      });
                    }
                  }}
                  onDragOver={(event) => {
                    if (uploadingImageProductId !== null) return;
                    if (!hasSupportedDraggedImage(event.dataTransfer)) return;
                    event.preventDefault();
                    event.dataTransfer.dropEffect = 'copy';
                    setImageDropIntent({
                      rowId: String(product.id),
                      ...getVisibleImageDropSurface(event, stockTableScrollRef.current),
                    });
                  }}
                  onDragLeave={(event) => {
                    const nextTarget = event.relatedTarget as Node | null;
                    if (!nextTarget || !event.currentTarget.contains(nextTarget)) {
                      setImageDropIntent((current) => (
                        current?.rowId === String(product.id) ? null : current
                      ));
                    }
                  }}
                  onDrop={(event) => handleProductImageDrop(event, product)}
                  className={`relative isolate transition-colors hover:bg-gray-50 ${
                    product.isVariantRow ? 'bg-blue-50/30' : ''
                  } ${
                    uploadingImageProductId === String(product.id) ? 'bg-cyan-50/70' : ''
                  }`}
                >
                  <td className="px-6 py-4 whitespace-nowrap">
                    {imageDropIntent?.rowId === String(product.id) && (
                      <div
                        className="pointer-events-none absolute inset-0 z-20 grid grid-cols-2 overflow-hidden outline outline-2 outline-blue-500 outline-offset-[-2px]"
                        aria-hidden="true"
                        data-testid="stock-image-drop-surface"
                        style={{
                          left: imageDropIntent.left,
                          right: 'auto',
                          width: imageDropIntent.width,
                        }}
                      >
                        <div
                          data-drop-target="main_and_gallery"
                          data-active={imageDropIntent.target === 'main_and_gallery'}
                          className={`flex min-w-0 flex-col items-center justify-center gap-0.5 border-r border-cyan-500/60 px-2 text-center text-xs font-bold leading-tight transition-colors sm:flex-row sm:gap-2 sm:px-4 sm:text-sm ${
                          imageDropIntent.target === 'main_and_gallery'
                            ? 'bg-cyan-200/90 text-cyan-950 shadow-[inset_0_0_0_2px_rgb(6_182_212)]'
                            : 'bg-cyan-50/75 text-cyan-800'
                        }`}>
                          <ImagePlus size={20} />
                          <span className="min-w-0">Principale + galerie</span>
                        </div>
                        <div
                          data-drop-target="gallery"
                          data-active={imageDropIntent.target === 'gallery'}
                          className={`flex min-w-0 flex-col items-center justify-center gap-0.5 px-2 text-center text-xs font-bold leading-tight transition-colors sm:flex-row sm:gap-2 sm:px-4 sm:text-sm ${
                          imageDropIntent.target === 'gallery'
                            ? 'bg-violet-200/90 text-violet-950 shadow-[inset_0_0_0_2px_rgb(139_92_246)]'
                            : 'bg-violet-50/75 text-violet-800'
                        }`}>
                          <Images size={20} />
                          <span className="min-w-0">Galerie seulement</span>
                        </div>
                      </div>
                    )}
                    <input
                      type="checkbox"
                      checked={product.isVariantRow
                        ? selectedVariantIds.has(Number(product.variantId))
                        : selectedIds.has(Number(product.id))}
                      onChange={(e) => {
                        if (product.isVariantRow) {
                          const nextVariants = new Set(selectedVariantIds);
                          if (e.target.checked) nextVariants.add(Number(product.variantId));
                          else nextVariants.delete(Number(product.variantId));
                          setSelectedVariantIds(nextVariants);
                        } else {
                          const next = new Set(selectedIds);
                          if (e.target.checked) next.add(Number(product.id));
                          else next.delete(Number(product.id));
                          setSelectedIds(next);
                        }
                      }}
                      title={product.isVariantRow ? 'Sélectionner cette variante' : 'Sélectionner ce produit'}
                    />
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap">
                    <div className="flex items-center gap-1">
                      {uploadingImageProductId === String(product.id) ? (
                        <div className="flex h-12 min-w-[92px] items-center justify-center gap-1 rounded-md bg-cyan-50 px-2 text-xs font-semibold text-cyan-700">
                          <LoaderCircle className="animate-spin" size={18} />
                          Envoi...
                        </div>
                      ) : (() => {
                        const imgUrl = product.isVariantRow ? product.variant_image_url : product.image_url;
                        if (imgUrl) {
                          return (
                            <div
                              className={`inline-block ${product.isVariantRow ? 'ml-2' : ''}`}
                              onMouseEnter={(e) => {
                                setHoverPreview({
                                  url: imgUrl,
                                  x: e.clientX,
                                  y: e.clientY,
                                  alt: String(product.designation ?? 'Image'),
                                });
                              }}
                              onMouseMove={(e) => {
                                setHoverPreview((prev) => {
                                  if (!prev) return prev;
                                  if (prev.url !== imgUrl) return prev;
                                  return { ...prev, x: e.clientX, y: e.clientY };
                                });
                              }}
                              onMouseLeave={() => setHoverPreview(null)}
                            >
                              <img loading="lazy" decoding="async"
                                src={imgUrl}
                                alt={product.designation}
                                className={`object-cover rounded ${product.isVariantRow ? 'h-8 w-8' : 'h-10 w-10'}`}
                              />
                            </div>
                          );
                        }
                        if (product.isVariantRow) {
                          return (
                            <div className="flex items-center justify-center h-8 w-8 text-gray-400 ml-2">
                              <span className="text-lg">↳</span>
                            </div>
                          );
                        }
                        return (
                          <div className="h-10 w-10 bg-gray-200 rounded flex items-center justify-center text-gray-400">
                            <Package size={20} />
                          </div>
                        );
                      })()}
                      {/* Eye icon for multi-snapshot with different prices */}
                      {product.snapshot_display?.mode === 'multi_different' && (
                        <div
                          className="cursor-pointer"
                          onMouseEnter={(e) => {
                            setSnapshotHover({
                              rows: (product.snapshot_display.rows || []).map((row: any) => ({
                                ...row,
                                ...convertStockUnitPrices(row, getSelectedUnitFactor(product)),
                                quantite: Number(row.quantite || 0) / getSelectedUnitFactor(product),
                              })),
                              x: e.clientX,
                              y: e.clientY,
                              designation: `${product.designation ?? ''} / ${getSelectedUnitLabel(product)}`,
                            });
                          }}
                          onMouseMove={(e) => {
                            setSnapshotHover(prev => prev ? { ...prev, x: e.clientX, y: e.clientY } : prev);
                          }}
                          onMouseLeave={() => setSnapshotHover(null)}
                          title="Plusieurs snapshots avec prix différents"
                        >
                          <div className="relative flex items-center justify-center w-6 h-6 rounded-full bg-amber-100 border border-amber-300 shadow-sm">
                            <Eye size={14} className="text-amber-600" />
                            <span className="absolute -top-1 -right-1 flex items-center justify-center w-3.5 h-3.5 rounded-full bg-red-500 text-white text-[8px] font-bold leading-none">
                              {product.snapshot_display.rows?.length ?? 0}
                            </span>
                          </div>
                        </div>
                      )}
                    </div>
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap">
                    <div className="flex items-center gap-1.5 text-sm font-medium text-gray-900">
                      <span>{product.reference ?? product.id}</span>
                      {!product.isVariantRow && (
                        product.isObligatoireVariant === true
                        || product.is_obligatoire_variant === true
                        || product.is_obligatoire_variant === 1
                      ) && (
                        <span
                          className="inline-flex items-center justify-center rounded-full bg-violet-100 p-1 text-violet-700"
                          title="Variante obligatoire"
                          aria-label="Variante obligatoire"
                        >
                          <GitMerge size={13} />
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap">
                    {product.reference_2 ? (
                      <span
                        className="inline-flex max-w-[180px] items-center truncate rounded-md border border-violet-200 bg-violet-50 px-2 py-1 text-xs font-semibold text-violet-700"
                        title={String(product.reference_2)}
                      >
                        {product.reference_2}
                      </span>
                    ) : (
                      <span className="text-sm text-gray-400">-</span>
                    )}
                  </td>
                  <td className="px-6 py-4 min-w-[220px] max-w-[360px]">
                    {(() => {
                      const displayDesignation = cleanDesignationText(product.designation);
                      const currentDesignation = cleanDesignationText(
                        product.isVariantRow ? product.parent_designation : product.designation
                      );
                      const oldDesignation = cleanDesignationText(product.old_designation);
                      const arabicDesignation = cleanDesignationText(product.designation_ar);
                      const showOldDesignation = oldDesignation.length > 0
                        && oldDesignation.toLocaleLowerCase('fr') !== currentDesignation.toLocaleLowerCase('fr');

                      return (
                        <div className="space-y-0.5 break-words">
                          <div className="text-sm font-medium text-gray-900">
                            {displayDesignation}
                            {product.isVariantRow && <span className="ml-2 text-xs text-blue-600 font-normal">(Variante)</span>}
                          </div>
                          {showOldDesignation && (
                            <div className="text-xs text-gray-500">
                              {product.isVariantRow ? 'Ancien produit' : 'Ancien'} : {oldDesignation}
                            </div>
                          )}
                          {arabicDesignation && (
                            <div className="text-xs text-gray-700">
                              {product.isVariantRow ? 'Nom AR produit' : 'Nom AR'} :{' '}
                              <span lang="ar" dir="auto">{arabicDesignation}</span>
                            </div>
                          )}
                        </div>
                      );
                    })()}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-center">
                    {!product.isVariantRow && !product.est_service && !product.non_stockable && (
                      <input
                        type="checkbox"
                        checked={!!product.stock_partage_ecom}
                        disabled={isReadOnly}
                        onChange={async (e) => {
                          const enabled = e.target.checked;
                          try {
                            await toggleEcomStock({ id: product.id, enabled }).unwrap();
                            showSuccess(enabled ? 'Publié + Stock max partagé sur E-com' : 'E-com désactivé');
                          } catch (err) {
                            console.error('Erreur toggle ecom stock:', err);
                            showError('Erreur lors de la mise à jour');
                          }
                        }}
                        className="w-4 h-4 text-blue-600 rounded cursor-pointer"
                        title={product.stock_partage_ecom ? `E-com actif: publié + stock partagé (${product.stock_partage_ecom_qty ?? 0} unités)` : 'Activer E-com (publier + stock max)'}
                      />
                    )}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap">
                    <div className="flex max-w-xs flex-wrap gap-1">
                      {(product.categories?.length ? product.categories : product.categorie ? [product.categorie] : []).map((category: Category) => (
                        <span key={category.id} className="inline-flex px-2 py-1 text-xs font-semibold rounded-full bg-blue-100 text-blue-800">
                          {category.nom}
                        </span>
                      ))}
                      {!product.categories?.length && !product.categorie && <span className="text-gray-400">N/A</span>}
                    </div>
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-700">
                    {product.brand?.nom || <span className="text-gray-400">—</span>}
                  </td>
                  <td
                    className={`px-6 py-4 whitespace-nowrap text-sm text-gray-900 ${canAdjustStock && !product.est_service && !product.non_stockable ? 'cursor-text select-none' : ''}`}
                    onDoubleClick={() => startInlineStockEdit(product)}
                    title={canEditRowStock(product) && inlineStockRowId !== String(product.id) ? 'Double-cliquez pour modifier la quantité' : undefined}
                  >
                    {(product.est_service || product.non_stockable) ? '-' : (() => {
                      const qty = getSnapshotAwareQuantite(product);
                      if (inlineStockRowId === String(product.id) && canEditRowStock(product)) {
                        const unitKey = getSelectedUnitKey(product);
                        const unitMatch = /^id:(\d+)$/.exec(unitKey);
                        return (
                          <StockQuantityInlineEditor
                            productId={Number(product.isVariantRow ? product.originalId : product.id)}
                            variantId={product.isVariantRow ? Number(product.variantId) : null}
                            name={String(product.designation || '')}
                            currentBase={qty}
                            unitId={unitMatch ? Number(unitMatch[1]) : null}
                            factor={Number(getSelectedUnitFactor(product)) || 1}
                            unitLabel={getSelectedUnitLabel(product)}
                            onClose={() => setInlineStockRowId(null)}
                          />
                        );
                      }
                      const shown = formatNum(qty / getSelectedUnitFactor(product));
                      const editButton = canEditRowStock(product) && (
                        <button
                          type="button"
                          onClick={() => openStockEdit(product)}
                          className="inline-flex h-6 w-6 items-center justify-center rounded border border-gray-300 bg-white text-gray-500 transition-colors hover:border-blue-400 hover:bg-blue-50 hover:text-blue-700"
                          title="Modifier la quantité en stock"
                          aria-label={`Modifier la quantité en stock de ${product.designation}`}
                        >
                          <Edit size={12} />
                        </button>
                      );
                      if (!(qty < 0)) return <span className="inline-flex items-center gap-2"><span className="tabular-nums">{shown}</span>{editButton}</span>;
                      return (
                        <span className="inline-flex flex-col items-start gap-1">
                          <span className="inline-flex items-center gap-2"><span className="font-semibold text-red-700 tabular-nums">{shown}</span>{editButton}</span>
                          <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-semibold text-red-800" title="Le stock de cet article est en dessous de zéro : vérifiez les bons et le comptage.">⚠ Stock négatif</span>
                        </span>
                      );
                    })()}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap">
                    {!product.est_service && !product.non_stockable && (() => {
                      const unitOptions = unitOptionsForProduct(product);
                      return (
                        <div className="flex items-center gap-1.5">
                          {unitOptions.length <= 1 ? (
                            <span className="text-sm text-gray-900">
                              {unitOptions[0]?.label || product.base_unit || 'u'}
                            </span>
                          ) : (
                            <select
                              value={getSelectedUnitKey(product)}
                              onChange={(e) => {
                                const mapKey = product.isVariantRow ? String(product.originalId) : String(product.id);
                                setUnitSelection(prev => ({ ...prev, [mapKey]: e.target.value }));
                              }}
                              className="px-2 py-1 text-xs border border-gray-300 rounded-md focus:ring-2 focus:ring-blue-500"
                              title="Choisir l'unité d'affichage"
                            >
                              {unitOptions.map((opt) => (
                                <option key={opt.key} value={opt.key}>{opt.label}</option>
                              ))}
                            </select>
                          )}
                          {!isReadOnly && (<>
                          {!product.isVariantRow && (
                            <button
                              type="button"
                              onClick={() => openBaseUnitDialog(product)}
                              className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-gray-300 bg-white text-gray-600 transition-colors hover:border-blue-400 hover:bg-blue-50 hover:text-blue-700"
                              title="Changer l’unité de base"
                              aria-label={`Changer l’unité de base de ${product.designation}`}
                            >
                              <Settings size={14} />
                            </button>
                          )}
                          </>)}
                        </div>
                      );
                    })()}
                  </td>
                  {showInternalPrices && (<td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900">
                    {(() => {
                      const dp = getUnitDisplayPrices(product);
                      const variantPrices = !(product as any).isVariantRow && Array.isArray((product as any).variants)
                        ? (product as any).variants.map((v: any) => Number(v?.prix_achat)).filter((n: number) => Number.isFinite(n) && n > 0)
                        : [];
                      if (variantPrices.length > 0) {
                        const min = Math.min(...variantPrices), max = Math.max(...variantPrices);
                        return <div><div>{formatNum(dp.prix_achat!)} DH</div><div className="text-[11px] text-gray-500" title="Prix d’achat des variantes">{min === max ? `Variantes : ${formatNum(min)} DH` : `Variantes : ${formatNum(min)} – ${formatNum(max)} DH`}</div></div>;
                      }
                      return <>{formatNum(dp.prix_achat!)} DH</>;
                    })()}
                  </td>)}
                  {showInternalPrices && (<td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900">
                    {(() => {
                      const dp = getUnitDisplayPrices(product);
                      return (
                        <>
                          {formatNum(dp.cout_revient!)} DH
                          <span className="text-xs text-gray-500 ml-1">({computePct(dp.cout_revient!, dp.prix_achat!)}%)</span>
                        </>
                      );
                    })()}
                  </td>)}
                  {showCommercialPrices && (<td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900">
                    {(() => {
                      const dp = getUnitDisplayPrices(product);
                      return (
                        <>
                          {formatNum(dp.prix_gros!)} DH
                          <span className="text-xs text-gray-500 ml-1">({computePct(dp.prix_gros!, dp.prix_achat!)}%)</span>
                        </>
                      );
                    })()}
                  </td>)}
                  {showCommercialTariffs && (['tarif_base_commercial', 'tarif_gros_commercial'] as const).map(field => <td key={field} className="whitespace-nowrap px-6 py-4 text-sm font-medium text-indigo-900">
                    {product[field] == null ? '—' : `${formatNum(Number(product[field]) * getSelectedUnitFactor(product))} DH`}
                  </td>)}
                  {showCommercialPrices && <td className="px-6 py-4 text-center">
                    {!product.isVariantRow && <input
                      type="checkbox"
                      checked={Number(product.cache_commercial) === 1}
                      onChange={async event => {
                        const hidden = event.target.checked;
                        try { await setCommercialHidden({ id: Number(product.id), hidden }).unwrap(); showSuccess(hidden ? 'Produit caché aux commerciaux' : 'Produit visible pour les commerciaux'); refetchProducts?.(); }
                        catch { showError('Mise à jour impossible'); }
                      }}
                      className="h-4 w-4 cursor-pointer rounded text-indigo-600"
                      aria-label={`Cacher ${product.designation} aux commerciaux`}
                    />}
                  </td>}
                  <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900">
                    {(() => {
                      const dp = getUnitDisplayPrices(product);
                      const pa = dp.prix_achat!;
                      const basePv = Number(dp.prix_vente || 0);
                      const converted = basePv;
                      return (
                        <>
                          {formatNum(converted)} DH
                          <span className="text-[10px] text-gray-500 ml-1">/ {getSelectedUnitLabel(product)}</span>
                          {showInternalPrices && (<span className="text-xs text-gray-500 ml-1">({computePct(basePv, pa)}%)</span>)}
                        </>
                      );
                    })()}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900">
                    {(() => {
                      const displayPrices = getUnitDisplayPrices(product);
                      const convertedPv2 = Number(displayPrices.prix_vente_2 || 0);
                      return (
                        <>
                          {formatNum(convertedPv2)} DH
                          <span className="text-[10px] text-gray-500 ml-1">/ {getSelectedUnitLabel(product)}</span>
                        </>
                      );
                    })()}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900" title="PV2 − 3 % · automatique">
                    {formatNum(getUnitDisplayPrices(product).prix_vente_3)} DH
                    <span className="text-[10px] text-gray-500 ml-1">/ {getSelectedUnitLabel(product)}</span>
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap">
                    <span className={`inline-flex px-2 py-1 text-xs font-semibold rounded-full ${product.est_service
                      ? 'bg-blue-100 text-blue-800'
                      : product.non_stockable
                        ? 'bg-amber-100 text-amber-800'
                        : 'bg-green-100 text-green-800'
                      }`}>
                      {product.est_service ? 'Service' : product.non_stockable ? 'Non stockable' : 'Produit'}
                    </span>
                    {(product.est_service || product.non_stockable) && product.rappel_non_calcule && (
                      <span
                        className="mt-1 block w-fit rounded-full bg-amber-100 px-2 py-1 text-xs font-semibold text-amber-800"
                        title="Exclu du mouvement, du chiffre d’affaires, de la marge et des statistiques, sauf dans les bons de commande"
                      >
                        Non calculé
                      </span>
                    )}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-sm font-medium">
                    <div className="flex gap-2">
                      {!isReadOnly && (<>
                      {!product.isVariantRow && (
                        <button
                          type="button"
                          onClick={() => void handleVerification(product)}
                          disabled={verifyingProductId === product.id}
                          className={product.is_verified ? 'text-emerald-600 hover:text-emerald-800' : 'text-gray-400 hover:text-emerald-600'}
                          title={product.is_verified ? 'Produit vérifié — modifier' : 'Marquer comme vérifié'}
                          aria-label={product.is_verified ? `Modifier la vérification de ${product.designation}` : `Vérifier ${product.designation}`}
                        >
                          <BadgeCheck size={18} fill={product.is_verified ? 'currentColor' : 'none'} className={product.is_verified ? 'text-emerald-600 stroke-white' : ''} />
                        </button>
                      )}
                      </>)}
                      <button
                        onClick={() => printProductTicket({
                          name: String(product.isVariantRow ? (product.parent_designation || product.designation || '') : product.designation || ''),
                          variantName: product.isVariantRow ? String(product.variant_name || '').trim() || null : null,
                          reference: product.isVariantRow
                            ? (product.variant_reference || product.parent_reference || product.reference || product.id)
                            : (product.reference ?? product.id),
                        })}
                        className="text-gray-600 hover:text-gray-900"
                        title="Télécharger ticket produit PDF"
                      >
                        <Download size={16} />
                      </button>
                      {!isReadOnly && (<>
                      <button
                        disabled={!canPerformOperation(operationUser, 'produit_modifier')}
                        onClick={() => handleEdit(product)}
                        className="text-blue-600 hover:text-blue-900"
                        title="Modifier"
                      >
                        <Edit size={16} />
                      </button>
                      {!product.isVariantRow && (
                        <button
                          disabled={!canPerformOperation(operationUser, 'produit_archiver')}
                          onClick={() => handleDelete(product.id)}
                          className="text-red-600 hover:text-red-900"
                          title="Supprimer"
                        >
                          <Trash2 size={16} />
                        </button>
                      )}
                      </>)}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Navigation de pagination */}
      {totalPages > 1 && (
        <div className="mt-4 flex justify-center items-center gap-2">
          <button
            onClick={() => setCurrentPage(Math.max(1, currentPage - 1))}
            disabled={currentPage === 1}
            className="px-3 py-2 border border-gray-300 rounded-md hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Précédent
          </button>

          <div className="flex gap-1">
            {Array.from({ length: Math.min(5, totalPages) }, (_, i) => {
              let pageNum;
              if (totalPages <= 5) {
                pageNum = i + 1;
              } else if (currentPage <= 3) {
                pageNum = i + 1;
              } else if (currentPage >= totalPages - 2) {
                pageNum = totalPages - 4 + i;
              } else {
                pageNum = currentPage - 2 + i;
              }

              return (
                <button
                  key={pageNum}
                  onClick={() => setCurrentPage(pageNum)}
                  className={`px-3 py-2 border rounded-md ${currentPage === pageNum
                    ? 'bg-blue-600 text-white border-blue-600'
                    : 'border-gray-300 hover:bg-gray-50'
                    }`}
                >
                  {pageNum}
                </button>
              );
            })}
          </div>

          <button
            onClick={() => setCurrentPage(Math.min(totalPages, currentPage + 1))}
            disabled={currentPage === totalPages}
            className="px-3 py-2 border border-gray-300 rounded-md hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Suivant
          </button>
        </div>
      )}

      <StockQuantityEditDialog target={stockEditTarget} onClose={() => setStockEditTarget(null)} />

      <Dialog
        open={!!baseUnitProduct}
        onOpenChange={(open) => {
          if (isChangingBaseUnit) return;
          if (!open) {
            setBaseUnitProduct(null);
            setBaseUnitChoice('label:u');
            setCustomBaseUnit('');
          }
        }}
      >
        <DialogContent className="w-[calc(100vw-2rem)] max-w-lg p-0">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void handleChangeBaseUnit();
            }}
          >
            <DialogHeader className="border-b border-gray-200 px-6 py-5 text-left">
              <div className="flex items-center gap-3 pr-7">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-blue-100 text-blue-700">
                  <Settings size={20} />
                </span>
                <div>
                  <DialogTitle>Changer l’unité de base</DialogTitle>
                  <DialogDescription className="mt-1 text-gray-600">
                    {baseUnitProduct?.designation} — unité actuelle : {baseUnitProduct?.base_unit || 'u'}
                  </DialogDescription>
                </div>
              </div>
            </DialogHeader>

            <div className="space-y-4 px-6 py-5">
              <div>
                <label htmlFor="base-unit-choice" className="mb-2 block text-sm font-semibold text-gray-900">
                  Nouvelle unité de base
                </label>
                <select
                  id="base-unit-choice"
                  value={baseUnitChoice}
                  onChange={(event) => setBaseUnitChoice(event.target.value)}
                  disabled={isChangingBaseUnit}
                  className="w-full rounded-md border border-gray-300 bg-white px-3 py-2.5 text-sm text-gray-900 focus:border-blue-500 focus:ring-2 focus:ring-blue-500 disabled:bg-gray-100"
                >
                  <optgroup label="Unités standards — sans facteur requis">
                    <option value="label:u">Unité (u)</option>
                    <option value="label:kg">Kilogramme (kg)</option>
                    <option value="label:m3">Mètre cube (m3)</option>
                    <option value="label:l">Litre (l)</option>
                    <option value="label:m">Mètre (m)</option>
                    <option value="label:m2">Mètre carré (m2)</option>
                    <option value="custom">Autre unité…</option>
                  </optgroup>
                  {(baseUnitProduct?.units || []).some((unit: any) => !unit?.is_default) && (
                    <optgroup label="Unités existantes — convertir les valeurs">
                      {(baseUnitProduct?.units || [])
                        .filter((unit: any) => !unit?.is_default)
                        .map((unit: any) => (
                          <option key={unit.id} value={`unit:${unit.id}`}>
                            {unit.unit_name} (1 = {formatNum(Number(unit.conversion_factor) || 1)} {baseUnitProduct?.base_unit || 'u'})
                          </option>
                        ))}
                    </optgroup>
                  )}
                </select>
              </div>

              {baseUnitChoice === 'custom' && (
                <div>
                  <label htmlFor="custom-base-unit" className="mb-2 block text-sm font-semibold text-gray-900">
                    Nom de l’unité
                  </label>
                  <input
                    id="custom-base-unit"
                    type="text"
                    value={customBaseUnit}
                    onChange={(event) => setCustomBaseUnit(event.target.value)}
                    maxLength={50}
                    required
                    autoFocus
                    disabled={isChangingBaseUnit}
                    placeholder="Ex. palette, boîte, rouleau…"
                    className="w-full rounded-md border border-gray-300 bg-white px-3 py-2.5 text-sm text-gray-900 focus:border-blue-500 focus:ring-2 focus:ring-blue-500 disabled:bg-gray-100"
                  />
                </div>
              )}

              <div className={`rounded-md border px-4 py-3 text-sm ${
                baseUnitChoice.startsWith('unit:')
                  ? 'border-amber-200 bg-amber-50 text-amber-900'
                  : 'border-blue-200 bg-blue-50 text-blue-900'
              }`}>
                {baseUnitChoice.startsWith('unit:')
                  ? 'Cette unité possède déjà un facteur. Le stock, les prix, les variantes et les achats actifs seront convertis. L’ancienne unité de base restera disponible, et les anciens bons garderont leur unité d’origine.'
                  : 'Aucune unité supplémentaire ni aucun facteur n’est requis. Cette option remplace directement l’unité de base du produit.'}
              </div>
            </div>

            <DialogFooter className="gap-2 border-t border-gray-200 bg-gray-50 px-6 py-4">
              <button
                type="button"
                onClick={() => setBaseUnitProduct(null)}
                disabled={isChangingBaseUnit}
                className="inline-flex h-10 items-center justify-center rounded-md border border-gray-300 bg-white px-4 text-sm font-medium text-gray-700 hover:bg-gray-100 disabled:opacity-50"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={isChangingBaseUnit || (baseUnitChoice === 'custom' && !customBaseUnit.trim())}
                className="inline-flex h-10 items-center justify-center gap-2 rounded-md bg-blue-600 px-4 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {isChangingBaseUnit && <LoaderCircle className="animate-spin" size={17} />}
                {isChangingBaseUnit ? 'Mise à jour…' : 'Changer l’unité de base'}
              </button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={isAttachmentDialogOpen}
        onOpenChange={(open) => {
          if (isBulkAttaching) return;
          setIsAttachmentDialogOpen(open);
          if (!open) {
            setAttachmentTargetId('');
            setAttachmentTargetSearch('');
          }
        }}
      >
        <DialogContent className="max-h-[calc(100vh-2rem)] w-[calc(100vw-2rem)] max-w-lg overflow-y-auto p-0">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void handleBulkAttachment();
            }}
          >
            <DialogHeader className="border-b border-gray-200 px-6 py-5 text-left">
              <div className="flex items-center gap-3 pr-7">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-blue-100 text-blue-700">
                  <Link2 size={20} />
                </span>
                <div>
                  <DialogTitle>Rattacher les produits</DialogTitle>
                  <DialogDescription className="mt-1 text-gray-600">
                    {selectedIds.size} produit{selectedIds.size > 1 ? 's' : ''} parent{selectedIds.size > 1 ? 's' : ''} sélectionné{selectedIds.size > 1 ? 's' : ''}
                  </DialogDescription>
                </div>
              </div>
            </DialogHeader>

            <div className="space-y-5 px-6 py-5">
              <fieldset>
                <legend className="mb-2 text-sm font-semibold text-gray-900">Type de rattachement</legend>
                <div className="grid grid-cols-2 gap-2" role="radiogroup">
                  {([
                    ['category', 'Catégorie'],
                    ['brand', 'Marque'],
                  ] as const).map(([value, label]) => (
                    <label
                      key={value}
                      className={`flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2.5 text-sm font-medium transition-colors ${
                        attachmentTargetType === value
                          ? 'border-blue-500 bg-blue-50 text-blue-800 ring-1 ring-blue-500'
                          : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
                      }`}
                    >
                      <input
                        type="radio"
                        name="attachment-target-type"
                        value={value}
                        checked={attachmentTargetType === value}
                        onChange={() => {
                          setAttachmentTargetType(value);
                          setAttachmentTargetId('');
                          setAttachmentTargetSearch('');
                        }}
                        disabled={isBulkAttaching}
                        className="h-4 w-4 border-gray-300 text-blue-600 focus:ring-blue-500"
                      />
                      {label}
                    </label>
                  ))}
                </div>
              </fieldset>

              <div>
                <label htmlFor="attachment-target" className="mb-2 block text-sm font-semibold text-gray-900">
                  {attachmentTargetType === 'category' ? 'Catégorie cible' : 'Marque cible'}
                </label>
                <div className="relative mb-2">
                  <Search
                    size={17}
                    aria-hidden="true"
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-400"
                  />
                  <input
                    id="attachment-target-search"
                    type="search"
                    value={attachmentTargetSearch}
                    onChange={(event) => setAttachmentTargetSearch(event.target.value)}
                    disabled={
                      isBulkAttaching
                      || (attachmentTargetType === 'category' ? areCategoriesLoading : areBrandsLoading)
                    }
                    placeholder={`Rechercher une ${attachmentTargetType === 'category' ? 'catégorie' : 'marque'}…`}
                    aria-label={`Rechercher une ${attachmentTargetType === 'category' ? 'catégorie' : 'marque'}`}
                    autoComplete="off"
                    className="w-full rounded-md border border-gray-300 bg-white py-2.5 pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-500 disabled:cursor-not-allowed disabled:bg-gray-100"
                  />
                </div>
                <select
                  id="attachment-target"
                  value={attachmentTargetId}
                  onChange={(event) => setAttachmentTargetId(event.target.value)}
                  disabled={
                    isBulkAttaching
                    || (attachmentTargetType === 'category' ? areCategoriesLoading : areBrandsLoading)
                  }
                  required
                  className="w-full rounded-md border border-gray-300 bg-white px-3 py-2.5 text-sm text-gray-900 focus:border-blue-500 focus:ring-2 focus:ring-blue-500 disabled:cursor-not-allowed disabled:bg-gray-100"
                >
                  <option value="">
                    {(attachmentTargetType === 'category' ? areCategoriesLoading : areBrandsLoading)
                      ? 'Chargement…'
                      : `Choisir une ${attachmentTargetType === 'category' ? 'catégorie' : 'marque'}…`}
                  </option>
                  {attachmentTargetType === 'category'
                    ? filteredAttachmentCategories.map((category) => {
                        const hasChildren = categoryChildrenMap.has(category.id);
                        return (
                          <option key={category.id} value={category.id} disabled={hasChildren}>
                            {'\u00A0'.repeat(category.level * 4)}{category.nom}{hasChildren ? ' — groupe' : ''}
                          </option>
                        );
                      })
                    : filteredAttachmentBrands.map((brand) => (
                        <option key={brand.id} value={brand.id}>{brand.nom}</option>
                      ))}
                </select>
                {normalizedAttachmentTargetSearch
                  && (attachmentTargetType === 'category'
                    ? filteredAttachmentCategories.length === 0
                    : filteredAttachmentBrands.length === 0) && (
                    <p className="mt-2 text-sm text-gray-500" role="status">
                      Aucun résultat pour « {attachmentTargetSearch.trim()} ».
                    </p>
                  )}
                {(attachmentTargetType === 'category' ? categoriesLoadFailed : brandsLoadFailed) && (
                  <p className="mt-2 text-sm text-red-600" role="alert">
                    Impossible de charger les {attachmentTargetType === 'category' ? 'catégories' : 'marques'}.
                  </p>
                )}
                {attachmentTargetType === 'category' && !areCategoriesLoading && !categoriesLoadFailed && (
                  <p className="mt-2 text-xs text-gray-500">Les groupes sont affichés pour conserver la hiérarchie, mais seules les catégories feuilles sont sélectionnables.</p>
                )}
              </div>

              {attachmentTargetType === 'category' && (
                <label className="flex cursor-pointer items-start gap-3 text-sm text-gray-900">
                  <input
                    type="checkbox"
                    checked={keepExistingCategories}
                    onChange={(event) => setKeepExistingCategories(event.target.checked)}
                    disabled={isBulkAttaching}
                    className="mt-0.5 h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                  />
                  <span>
                    <span className="block font-semibold">Conserver les catégories actuelles (multicatégorie)</span>
                    <span className="text-gray-600">Décochez pour transférer les produits uniquement vers la catégorie cible.</span>
                  </span>
                </label>
              )}
              <div className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                {attachmentTargetType === 'category'
                  ? keepExistingCategories
                    ? 'La catégorie sera ajoutée aux catégories actuelles des produits sélectionnés.'
                    : 'Toutes les catégories actuelles seront remplacées par la catégorie cible.'
                  : 'La marque actuelle sera remplacée pour les produits sélectionnés.'}
                {selectedVariantIds.size > 0 && (
                  <span className="mt-1 block font-medium">Les {selectedVariantIds.size} variante(s) sélectionnée(s) ne sont pas concernées.</span>
                )}
              </div>
            </div>

            <DialogFooter className="gap-2 border-t border-gray-200 bg-gray-50 px-6 py-4">
              <button
                type="button"
                onClick={() => setIsAttachmentDialogOpen(false)}
                disabled={isBulkAttaching}
                className="inline-flex h-10 items-center justify-center rounded-md border border-gray-300 bg-white px-4 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={
                  !attachmentTargetId
                  || isBulkAttaching
                  || (attachmentTargetType === 'category' ? categoriesLoadFailed : brandsLoadFailed)
                }
                className="inline-flex h-10 items-center justify-center gap-2 rounded-md bg-blue-600 px-4 text-sm font-medium text-white transition-colors hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isBulkAttaching && <LoaderCircle className="animate-spin" size={17} />}
                {isBulkAttaching ? 'Enregistrement…' : `${attachmentTargetType === 'category' && !keepExistingCategories ? 'Transférer' : 'Rattacher'} ${selectedIds.size} produit${selectedIds.size > 1 ? 's' : ''}`}
              </button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Modal Nouveau/Modifier Produit */}
      <ProductFormModal
        isOpen={isModalOpen}
        defaultNonStockable={activeTab === 'Produits non stockables'}
        onClose={() => {
          setIsModalOpen(false);
          setEditingProduct(null);
        }}
        editingProduct={editingProduct}
        onProductAdded={(newProduct) => {
          console.log('Nouveau produit ajouté:', newProduct);
          showSuccess('Produit ajouté avec succès !');
          refetchProducts?.();
        }}
        onProductUpdated={(updatedProduct) => {
          setActiveTab(getTabForProduct(updatedProduct as any));
          console.log('Produit mis à jour:', updatedProduct);
          showSuccess('Produit mis à jour avec succès !');
          refetchProducts?.();
        }}
      />

      {/* Modal Nouvelle Catégorie */}
      <CategoryFormModal
        isOpen={isCategoryModalOpen}
        onClose={() => setIsCategoryModalOpen(false)}
        onSaved={() => {
          setIsCategoryModalOpen(false);
          showSuccess('Catégorie créée');
        }}
      />
    </div>
  );
};

export default StockPage;
