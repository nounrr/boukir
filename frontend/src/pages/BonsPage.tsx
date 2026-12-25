import { COMMERCIAL_DOCUMENT_TABS, commercialDocumentTab, commercialBonOrigin, type CommercialDocumentTab } from '../utils/commercialBonTabs';
import { getBonTypeLabel, getCommercialBonLabel } from '../../../shared/bonCommercialLabel.js';
import { canPerformOperation } from '../utils/operationPermissions';
import ChargePaymentsModal from '../components/ChargePaymentsModal';
import EcommerceBonEditModal from '../components/EcommerceBonEditModal';
import EcommerceBonCreateModal from '../components/EcommerceBonCreateModal';
import { ecommerceStatusLabel, ecommercePaymentLabel, ecommerceNextStatuses } from '../utils/ecommerceOrderWorkflow';
import DocumentSaisieCheckbox from '../components/DocumentSaisieCheckbox';
import { GoogleMapPreview } from '../components/GoogleMapPreview';
import BonModificationNote from '../components/BonModificationNote';
import { confirmBonExceptionAuthorization } from '../utils/confirmBonExceptionAuthorization';
import { useCanViewInternalPrices } from '../hooks/useCanViewInternalPrices';
import { useDeliveryAccessQuery, useAddDeliveryQueueMutation, useDeliveryQueueQuery } from '../store/api/deliveryRunsApi';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type React from 'react';
  import { Percent, Ban, Plus, ScanBarcode, Search, Trash2, Edit, Eye, CheckCircle2, Clock, XCircle, Printer, Copy, ChevronUp, ChevronDown, ChevronLeft, ChevronRight, MoreHorizontal, Send, Package, PackageCheck, Truck, RotateCcw, File, FileCheck2, MapPin } from 'lucide-react';
import { createPortal } from 'react-dom';
import { useCreateBonLinkMutation, useGetBonLinksBatchMutation } from '../store/api/bonLinksApi';
  import { Formik, Form, Field } from 'formik';
  import ProductFormModal from '../components/ProductFormModal';
  import ContactFormModal from '../components/ContactFormModal';
  import DevisTransformModal from '../components/DevisTransformModal';
  import BonFormModal from '../components/BonFormModal';
  import ChargeEditFormModal from '../components/ChargeEditFormModal';
  import AvoirFormModal from '../components/AvoirFormModal';
  import ThermalPrintModal from '../components/ThermalPrintModal';
  import BonPrintModal from '../components/BonPrintModal';
  import ComptantBatchPrintModal from '../components/ComptantBatchPrintModal';
  import SearchableSelect from '../components/SearchableSelect';
  import { 
    bonsApi,
    useGetBonsByTypePagedQuery,
    useDeleteBonMutation, 
    useUpdateBonLivreMutation,
    useUpdateComptantImprimeMutation,
    useUpdateBonStatusMutation,
    useUpdateEcommerceOrderStatusMutation,
    useUpdateEcommerceOrderRemisesMutation,
    useCreateBonMutation,
    useUpdateChargeInclusEnCaisseMutation,
    useUpdateCommandeInclusEnCaisseMutation,
    useUpdateAvoirInclusEnCaisseMutation
  } from '../store/api/bonsApi';
import { useBonContactDirectory } from '../hooks/useBonContactDirectory';
import { bonContactSearchLabel } from '../utils/bonContactSearch';
import ContactSoldeCumuleHint from '../components/ContactSoldeCumuleHint';
import { useGetProductsQuery, useGetProductsWithSnapshotsQuery } from '../store/api/productsApi';
import { isProductNonCalcule } from '../utils/productNonCalcule';
import { toCommandeDuplicateItem } from '../utils/bonDuplication';
import { DESIGNATION_LANG_OPTIONS, type DesignationLang } from '../utils/designationLang';
import {
  useGetComptantPaymentsQuery,
  useGetComptantPaymentVerificationAccessQuery,
  useVerifyComptantPaymentMutation,
  useLazyGetComptantPaymentCompletionQuery,
  useCreateComptantPaymentMutation,
  useDeleteComptantPaymentMutation
} from '../store/api/comptantApi';
import { useGetUiSettingsQuery } from '../store/api/uiSettingsApi';
import { useTableToolkit } from '../hooks/useTableToolkit';
import type { TablePrefs } from '../hooks/useTableToolkit';
import { ActiveFilterChips, BonsAdvancedFilters, EMPTY_ADVANCED } from '../components/BonsAdvancedFilters';
import type { AdvancedFilters, FilterState } from '../components/BonsAdvancedFilters';
import { unitCostFactor } from '../../../shared/unitCostFactor.js';
// Chargé seulement à l'ouverture : la lecture du code-barres (ZXing) ne pèse pas sur la page.
const BonBarcodeScanner = lazy(() => import('../components/BonBarcodeScanner'));

// Statuts filtrables, avec icône et teinte (le libellé reste toujours visible : pas de sens porté par la couleur seule).
const STATUS_FILTER_OPTIONS = [
  { value: 'En attente', Icon: Clock, tone: 'amber' },
  { value: 'Validé', Icon: CheckCircle2, tone: 'green' },
  { value: 'Refusé', Icon: XCircle, tone: 'red' },
  { value: 'Annulé', Icon: Ban, tone: 'slate' },
] as const;
  import { showError, showSuccess, showConfirmation, confirmAction } from '../utils/notifications';
  import { statusChangeConfirmation } from '../utils/bonStatusConfirmation';
  import BonPrintTemplate from '../components/BonPrintTemplate';
  import { generatePDFBlobFromElement } from '../utils/pdf';
  import { uploadBonPdf } from '../utils/uploads';
  import { formatDateInputToMySQL, formatDateTimeWithHour, getCurrentDateTimeInput } from '../utils/dateUtils';
  import { useSelector } from 'react-redux';
  import type { RootState } from '../store';
  import { getBonNumeroDisplay } from '../utils/numero';
  import { logout } from '../store/slices/authSlice';
  import { useAppDispatch, useAuth } from '../hooks/redux';
  import { canModifyBons } from '../utils/permissions';
import { canEditOwnCommercialBon } from '../utils/commercialBonPermissions';
  import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
  
  

// Centralize action/status icon size for easier adjustment
const ACTION_ICON_SIZE = 24; // increased from 20 per user request
const VehicleConsumptionCharts = lazy(() => import('../components/VehicleConsumptionCharts'));

type BonTabKey = CommercialDocumentTab | 'Commercial' | 'Commande' | 'Sortie' | 'VendreFournisseur' | 'Comptant' | 'ComptantNonPaye' | 'Charge' | 'ChargeNonPaye' | 'AvoirCharge' | 'Avoir' | 'AvoirVendreFournisseur' | 'AvoirComptant' | 'AvoirFournisseur' | 'AvoirEcommerce' | 'Devis' | 'Vehicule' | 'Ecommerce';

const BON_TAB_LABELS: Record<BonTabKey, string> = {
  ...Object.fromEntries(Object.entries(COMMERCIAL_DOCUMENT_TABS).map(([key, value]) => [key, value.label])) as Record<CommercialDocumentTab, string>,
  Commercial: 'Bon commercial',
  Commande: 'Bon de Commande',
  Sortie: 'Bon de Sortie',
  VendreFournisseur: 'Vendre fournisseur',
  Comptant: 'Bon Comptant',
  ComptantNonPaye: 'Bon Comptant non payé',
  Charge: 'Bon Charge',
  ChargeNonPaye: 'Charges non payées',
  AvoirCharge: 'Avoir Charge',
  Vehicule: 'Bon Véhicule',
  Avoir: 'Avoir Client',
  AvoirVendreFournisseur: 'Avoir vendre fournisseur',
  AvoirComptant: 'Avoir Comptant',
  AvoirFournisseur: 'Avoir Fournisseur',
  AvoirEcommerce: 'Avoir Ecommerce',
  Ecommerce: 'Bon Ecommerce',
  Devis: 'Devis'
};

type BonTabColor = {
  active: string;
  inactive: string;
};

const BON_TAB_COLORS: Record<BonTabKey, BonTabColor> = {
  ...Object.fromEntries(Object.keys(COMMERCIAL_DOCUMENT_TABS).map(key => [key, { active: 'border-indigo-700 bg-indigo-700 text-white shadow-sm', inactive: 'border-indigo-200 bg-indigo-50 text-indigo-800 hover:bg-indigo-100' }])) as Record<CommercialDocumentTab, BonTabColor>,
  Commercial: { active: 'border-indigo-700 bg-indigo-700 text-white shadow-sm', inactive: 'border-indigo-200 bg-indigo-50 text-indigo-800 hover:bg-indigo-100' },
  Commande: {
    active: 'border-blue-600 bg-blue-600 text-white shadow-sm',
    inactive: 'border-blue-200 bg-blue-50 text-blue-700 hover:border-blue-400 hover:bg-blue-100',
  },
  Sortie: {
    active: 'border-emerald-600 bg-emerald-600 text-white shadow-sm',
    inactive: 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:border-emerald-400 hover:bg-emerald-100',
  },
  VendreFournisseur: {
    active: 'border-emerald-600 bg-emerald-600 text-white shadow-sm',
    inactive: 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:border-emerald-400 hover:bg-emerald-100',
  },
  Comptant: {
    active: 'border-teal-600 bg-teal-600 text-white shadow-sm',
    inactive: 'border-teal-200 bg-teal-50 text-teal-700 hover:border-teal-400 hover:bg-teal-100',
  },
  ComptantNonPaye: {
    active: 'border-teal-600 bg-teal-600 text-white shadow-sm',
    inactive: 'border-teal-200 bg-teal-50 text-teal-700 hover:border-teal-400 hover:bg-teal-100',
  },
  Charge: {
    active: 'border-rose-600 bg-rose-600 text-white shadow-sm',
    inactive: 'border-rose-200 bg-rose-50 text-rose-700 hover:border-rose-400 hover:bg-rose-100',
  },
  ChargeNonPaye: {
    active: 'border-rose-600 bg-rose-600 text-white shadow-sm',
    inactive: 'border-rose-200 bg-rose-50 text-rose-700 hover:border-rose-400 hover:bg-rose-100',
  },
  AvoirCharge: {
    active: 'border-rose-600 bg-rose-600 text-white shadow-sm',
    inactive: 'border-rose-200 bg-rose-50 text-rose-700 hover:border-rose-400 hover:bg-rose-100',
  },
  Vehicule: {
    active: 'border-cyan-600 bg-cyan-600 text-white shadow-sm',
    inactive: 'border-cyan-200 bg-cyan-50 text-cyan-700 hover:border-cyan-400 hover:bg-cyan-100',
  },
  Avoir: {
    active: 'border-orange-600 bg-orange-600 text-white shadow-sm',
    inactive: 'border-orange-200 bg-orange-50 text-orange-700 hover:border-orange-400 hover:bg-orange-100',
  },
  AvoirVendreFournisseur: {
    active: 'border-orange-600 bg-orange-600 text-white shadow-sm',
    inactive: 'border-orange-200 bg-orange-50 text-orange-700 hover:border-orange-400 hover:bg-orange-100',
  },
  AvoirComptant: {
    active: 'border-orange-600 bg-orange-600 text-white shadow-sm',
    inactive: 'border-orange-200 bg-orange-50 text-orange-700 hover:border-orange-400 hover:bg-orange-100',
  },
  AvoirFournisseur: {
    active: 'border-orange-600 bg-orange-600 text-white shadow-sm',
    inactive: 'border-orange-200 bg-orange-50 text-orange-700 hover:border-orange-400 hover:bg-orange-100',
  },
  AvoirEcommerce: {
    active: 'border-orange-600 bg-orange-600 text-white shadow-sm',
    inactive: 'border-orange-200 bg-orange-50 text-orange-700 hover:border-orange-400 hover:bg-orange-100',
  },
  Ecommerce: {
    active: 'border-violet-600 bg-violet-600 text-white shadow-sm',
    inactive: 'border-violet-200 bg-violet-50 text-violet-700 hover:border-violet-400 hover:bg-violet-100',
  },
  Devis: {
    active: 'border-slate-600 bg-slate-600 text-white shadow-sm',
    inactive: 'border-slate-200 bg-slate-50 text-slate-700 hover:border-slate-400 hover:bg-slate-100',
  },
};

const getBonTabFromParam = (value: string | null): BonTabKey | null => (
  value && Object.prototype.hasOwnProperty.call(BON_TAB_LABELS, value) ? value as BonTabKey : null
);

const COMMERCIAL_TABS: { key: BonTabKey; label: string }[] = [
  { key: 'Commercial', label: 'Bon commercial' },
  { key: 'Comptant', label: 'Bon comptant commercial' },
  { key: 'Avoir', label: 'Avoir commercial' },
  { key: 'Charge', label: 'Charge commercial' },
];

const normalizeBonTab = (tab: BonTabKey): Exclude<BonTabKey, CommercialDocumentTab | 'Commercial' | 'ChargeNonPaye' | 'ComptantNonPaye' | 'VendreFournisseur' | 'AvoirVendreFournisseur'> => {
  const commercialTab = commercialDocumentTab(tab);
  if (commercialTab) return commercialTab.type;
  return tab === 'Commercial' ? 'Sortie' : tab === 'ChargeNonPaye' ? 'Charge' : tab === 'ComptantNonPaye' ? 'Comptant' : tab === 'VendreFournisseur' ? 'Sortie' : tab === 'AvoirVendreFournisseur' ? 'Avoir' : tab as Exclude<BonTabKey, CommercialDocumentTab | 'Commercial' | 'ChargeNonPaye' | 'ComptantNonPaye' | 'VendreFournisseur' | 'AvoirVendreFournisseur'>;
};

const isComptantPaymentPending = (bon: {
  non_paye?: boolean | number | string | null;
  reste?: number | string | null;
  montant_total?: number | string | null;
  statut?: string | null;
}) => {
  const statut = String(bon.statut ?? '').trim().toLowerCase();
  return Number(bon.non_paye) === 1 && bon.reste != null && Number(bon.reste) === 0 &&
    Number(bon.montant_total) > 0 && !statut.startsWith('annul') && statut !== 'avoir';
};

const normalizeHumanName = (value: unknown) => {
  return String(value ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
};

const readPositiveInteger = (value: unknown, fallback: number) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
};

const isKhezinAwatifName = (name: unknown) => {
  const n = normalizeHumanName(name);
  if (!n) return false;
  return ['khezin', 'awatif'].every((t) => n.includes(t));
};

const isContactBlocked = (contact: any) => {
  const value = contact?.bloque;
  if (value === true) return true;
  if (typeof value === 'number') return value === 1;
  if (typeof value === 'string') return value === '1' || value.toLowerCase() === 'true';
  return false;
};

const BonsPage = () => {
  const navigate = useNavigate();
  const { data: deliveryAccess } = useDeliveryAccessQuery(undefined, { pollingInterval: 30000, refetchOnFocus: true });
  const { data: deliveryQueue = [] } = useDeliveryQueueQuery(undefined, { skip: !deliveryAccess?.allowed, pollingInterval: 30000 });
  const [addDeliveryQueue, { isLoading: addingDelivery }] = useAddDeliveryQueueMutation();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const restoredListState = (location.state as any)?.restoreListState;
  const pendingListRestoreRef = useRef<any>(restoredListState || null);
  const didRunFilterResetRef = useRef(false);
  const [currentTab, setCurrentTab] = useState<BonTabKey>(() => getBonTabFromParam(restoredListState?.tab) || getBonTabFromParam(searchParams.get('tab')) || 'Commande');
  const changeCurrentTab = useCallback((tab: BonTabKey) => {
    setCurrentTab(tab);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set('tab', tab);
      return next;
    }, { replace: true });
  }, [setSearchParams]);
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const [isViewModalOpen, setIsViewModalOpen] = useState(false);
  const [selectedBon, setSelectedBon] = useState<any>(null);
  const effectiveCurrentTab = normalizeBonTab(currentTab);
  const isUnpaidComptantTab = currentTab === 'ComptantNonPaye' || currentTab === 'ComptantCommercialNonPaye';
  const isUnpaidChargeTab = currentTab === 'ChargeNonPaye' || currentTab === 'ChargeCommercialNonPaye';
  const isCommercialDocumentTab = Boolean(commercialDocumentTab(currentTab));
  const showContactRefCol = effectiveCurrentTab !== 'Comptant' && effectiveCurrentTab !== 'Vehicule';
  const contactRefColOffset = showContactRefCol ? 1 : 0;
  const currentTabLabel = BON_TAB_LABELS[currentTab];
  const effectiveCurrentTabLabel = BON_TAB_LABELS[effectiveCurrentTab];

  const [ecommerceEditId, setEcommerceEditId] = useState<number | null>(null);
  const [ecommerceCreateOpen, setEcommerceCreateOpen] = useState(false);
  const [isEcommerceRemiseModalOpen, setIsEcommerceRemiseModalOpen] = useState(false);
  const [selectedEcommerceForRemise, setSelectedEcommerceForRemise] = useState<any>(null);
  const [ecommerceRemiseDraftItems, setEcommerceRemiseDraftItems] = useState<Array<any>>([]);
  const [searchInput, setSearchInput] = useState(() => String(restoredListState?.searchInput ?? restoredListState?.searchTerm ?? searchParams.get('q') ?? ''));
  const [searchTerm, setSearchTerm] = useState(() => String(restoredListState?.searchTerm ?? searchParams.get('q') ?? ''));
  const [statusFilter, setStatusFilter] = useState<string[]>(() => Array.isArray(restoredListState?.statusFilter) ? restoredListState.statusFilter : []);
  // Filtres avancés (période, montant) appliqués par le serveur.
  const [advancedFilters, setAdvancedFilters] = useState<AdvancedFilters>(() => ({ ...EMPTY_ADVANCED, ...(restoredListState?.advancedFilters || {}) }));
  const [unassignedVehicleOnly, setUnassignedVehicleOnly] = useState(() => restoredListState?.unassignedVehicleOnly === true);
  const [isNewClientModalOpen, setIsNewClientModalOpen] = useState(false);
  const [isNewSupplierModalOpen, setIsNewSupplierModalOpen] = useState(false);
  const [isNewVehicleModalOpen, setIsNewVehicleModalOpen] = useState(false);
  const [isCreateAvoirModalOpen, setIsCreateAvoirModalOpen] = useState(false);
  const [selectedBonForAvoir, setSelectedBonForAvoir] = useState<any>(null);
  const [isCreateAvoirClientModalOpen, setIsCreateAvoirClientModalOpen] = useState(false);
  const [selectedBonForAvoirClient, setSelectedBonForAvoirClient] = useState<any>(null);
  const [isProductModalOpen, setIsProductModalOpen] = useState(false);
  const [isDevisTransformModalOpen, setIsDevisTransformModalOpen] = useState(false);
  const [selectedDevisToTransform, setSelectedDevisToTransform] = useState<any>(null);
  const [isThermalPrintModalOpen, setIsThermalPrintModalOpen] = useState(false);
  const [selectedBonForPrint, setSelectedBonForPrint] = useState<any>(null);
  const [isPrintModalOpen, setIsPrintModalOpen] = useState(false);
  const [selectedBonForPDFPrint, setSelectedBonForPDFPrint] = useState<any>(null);
  const [batchPrintBons, setBatchPrintBons] = useState<Map<number, any>>(new Map());
  const [batchPrintMode, setBatchPrintMode] = useState<'thermal' | 'pdf' | null>(null);
  const [updatingPrintIds, setUpdatingPrintIds] = useState<Set<number>>(new Set());
  const printUpdateRef = useRef<Set<number>>(new Set());
  const [printOverrides, setPrintOverrides] = useState<Record<number, boolean>>({});
  useEffect(() => {
    setBatchPrintBons(new Map());
    setBatchPrintMode(null);
  }, [currentTab]);
  const [chargeForPayments, setChargeForPayments] = useState<any>(null);
  const [isComptantPaymentsModalOpen, setIsComptantPaymentsModalOpen] = useState(false);
  const [selectedComptantForPayments, setSelectedComptantForPayments] = useState<any>(null);
  const [newComptantPaymentAmount, setNewComptantPaymentAmount] = useState('');
  const [newComptantPaymentDate, setNewComptantPaymentDate] = useState('');
  const [newComptantPaymentNote, setNewComptantPaymentNote] = useState('');
  const [newComptantPaymentMode, setNewComptantPaymentMode] = useState('');
  // État pour la modal de duplication
  const [isDuplicateModalOpen, setIsDuplicateModalOpen] = useState(false);
  const [selectedBonForDuplicate, setSelectedBonForDuplicate] = useState<any>(null);
  const [duplicatePaymentMode, setDuplicatePaymentMode] = useState('');
  const [duplicateType, setDuplicateType] = useState<'fournisseur' | 'client' | 'comptant' | 'avoirClient' | 'avoirFournisseur' | 'avoirComptant'>('client');
  const [selectedContactForDuplicate, setSelectedContactForDuplicate] = useState<string>('');
  const [comptantClientName, setComptantClientName] = useState<string>('');
  const [isDuplicationComplete, setIsDuplicationComplete] = useState(true);
  const [selectedArticlesForDuplicate, setSelectedArticlesForDuplicate] = useState<number[]>([]);
  // Clé pour forcer le remontage du formulaire (assure un état 100% vierge entre créations)

  const [bonFormKey] = useState(0);

  // Menu actions state
  const [openMenuBonId, setOpenMenuBonId] = useState<string | null>(null);
  const [menuAnchorEl, setMenuAnchorEl] = useState<HTMLElement | null>(null);
  const [menuPosition, setMenuPosition] = useState<{ top: number; left: number } | null>(null);
  const [sendingWhatsAppId, setSendingWhatsAppId] = useState<string | null>(null);
  const statusUpdateInProgressRef = useRef<Set<string>>(new Set());
  const [updatingStatusKeys, setUpdatingStatusKeys] = useState<Set<string>>(new Set());
  const livreUpdateInProgressRef = useRef<Set<string>>(new Set());
  const [updatingLivreKeys, setUpdatingLivreKeys] = useState<Set<string>>(new Set());
  const [pendingOpenAvoirEcommercePicker, setPendingOpenAvoirEcommercePicker] = useState(false);

  // Pagination
  const [currentPage, setCurrentPage] = useState(() => readPositiveInteger(restoredListState?.currentPage, 1));
  const [itemsPerPage, setItemsPerPage] = useState(() => readPositiveInteger(restoredListState?.itemsPerPage, 30));

  // Sorting
  const [sortField, setSortField] = useState<'numero' | 'date' | 'contact' | 'montant' | null>(() => restoredListState?.sortField ?? 'numero');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>(() => restoredListState?.sortDirection === 'asc' ? 'asc' : 'desc');

  // Auth context
  const currentUser = useSelector((state: RootState) => state.auth.user);
  const { data: uiSettings } = useGetUiSettingsQuery();
  const isPdg = currentUser?.role === 'PDG';
  const isCommercialUser = currentUser?.role === 'Commercial';
  const showInternalPrices = useCanViewInternalPrices();
  const isEmployee = currentUser?.role === 'Employé' || currentUser?.role === 'Commercial';
  const isChefChauffeur = currentUser?.role === 'ChefChauffeur';
  const canMarkLivre = Boolean(currentUser);
  const canSeeEcommerce = (uiSettings?.toggles?.showEcommerceBons ?? true) && (isPdg || isChefChauffeur || currentUser?.ecommerce_bons_access === true);
  // Gestion complète des bons/avoirs e-commerce : PDG, ManagerPlus ou employé autorisé « Bons Ecommerce ».
  const canManageEcommerce = isPdg || currentUser?.role === 'ManagerPlus' || currentUser?.ecommerce_bons_full_access === true;
  // Manager full access only for Commande & AvoirFournisseur
  const isFullAccessManager = currentUser?.role === 'Manager' && (currentTab === 'Commande' || currentTab === 'AvoirFournisseur');
  const isManager = currentUser?.role === 'Manager';
  const canDuplicateBon = (bon: any) =>
    (currentUser?.role === 'PDG' || currentUser?.role === 'ManagerPlus' || isManager) && bon.statut !== 'Annulé';
  const openDuplicateModal = (bon: any) => {
    setDuplicatePaymentMode(['Espèces', 'Virement', 'TPE'].includes(bon.mode_paiement) ? bon.mode_paiement : '');
    const sourceType = bon.type || effectiveCurrentTab;
    const targetBySource: Record<string, typeof duplicateType> = {
      Commande: 'fournisseur',
      Sortie: 'client',
      Comptant: 'comptant',
      Avoir: 'avoirClient',
      AvoirFournisseur: 'avoirFournisseur',
      AvoirComptant: 'avoirComptant',
    };
    const targetType = targetBySource[sourceType] || 'client';
    setDuplicateType(targetType);
    const contactId = targetType === 'fournisseur' || targetType === 'avoirFournisseur'
      ? bon.fournisseur_id || bon.contact_id
      : bon.client_id || bon.contact_id;
    setSelectedContactForDuplicate(String(contactId || ''));
    setComptantClientName(bon.client_nom || '');
    setIsDuplicationComplete(true);
    setSelectedArticlesForDuplicate([]);
    setSelectedBonForDuplicate(bon);
    setIsDuplicateModalOpen(true);
  };
  // Employé ID 26: accès complet sur le tab Commande (créer, modifier, changer statut)
  const isEmployee26CommandeOverride = isEmployee && currentUser?.id === 26 && currentTab === 'Commande';
  const canReopenValidated = currentUser?.role === 'Employé' && canPerformOperation(currentUser, 'bon_reouvrir');
  const canCancelBon = canPerformOperation(currentUser, 'bon_annuler');
  // ManagerPlus role value (not needed here currently)
  
  // Feature flag: show WhatsApp button only for PDG and Manager+
  const SHOW_WHATSAPP_BUTTON = currentUser?.role === 'PDG' || currentUser?.role === 'ManagerPlus';

  // Lock body scroll when any modal is open so only modal content scrolls
  const anyModalOpen = ecommerceEditId != null || ecommerceCreateOpen || isViewModalOpen || isEcommerceRemiseModalOpen ||
    isNewClientModalOpen || isNewSupplierModalOpen || isNewVehicleModalOpen ||
    isCreateAvoirModalOpen || isCreateAvoirClientModalOpen || isProductModalOpen ||
    isDevisTransformModalOpen || isThermalPrintModalOpen || isPrintModalOpen || isDuplicateModalOpen ||
    chargeForPayments !== null || isComptantPaymentsModalOpen || batchPrintMode !== null;
  useEffect(() => {
    if (anyModalOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => { document.body.style.overflow = ''; };
  }, [anyModalOpen]);

  // UI restrictions:
  // - Ecommerce + AvoirEcommerce: allowed for PDG, ChefChauffeur and employees granted in Autorisations
  // - Devis: not allowed for ChefChauffeur
  useEffect(() => {
    if (!canSeeEcommerce && (currentTab === 'Ecommerce' || currentTab === 'AvoirEcommerce')) {
      setCurrentTab('Commande');
      return;
    }
    // ChefChauffeur: hide Commande tab
    if (isChefChauffeur && currentTab === 'Commande') {
      setCurrentTab('Sortie');
      return;
    }
    if (isChefChauffeur && currentTab === 'Devis') {
      setCurrentTab('Sortie');
    }
  }, [canSeeEcommerce, isChefChauffeur, currentTab]);

  useEffect(() => {
    if (isCommercialUser) { if (!COMMERCIAL_TABS.some(tab => tab.key === currentTab)) setCurrentTab('Commercial'); }
    else if (currentTab === 'Commercial' && !isPdg) setCurrentTab('Sortie');
  }, [currentTab, isPdg, isCommercialUser]);

  // Helper to build the per-type storage key for auto-send checkbox
  const getAutoSendKey = (type: string) => `autoSendWhatsAppOnValidation_${type}`;

  // Auto-send WhatsApp on validation (stored per bon type in localStorage)
  // Legacy migration: if global key exists and per-type key missing for initial tab, migrate value.
  const [autoSendWhatsApp, setAutoSendWhatsApp] = useState<boolean>(() => {
    try {
      const initialType = 'Commande'; // corresponds to initial currentTab default
      const perTypeKey = getAutoSendKey(initialType);
      const perTypeVal = localStorage.getItem(perTypeKey);
      if (perTypeVal != null) return perTypeVal === 'true';
      // Migrate legacy global key
      const legacy = localStorage.getItem('autoSendWhatsAppOnValidation');
      if (legacy != null) {
        localStorage.setItem(perTypeKey, legacy);
        return legacy === 'true';
      }
      return false;
    } catch {
      return false;
    }
  });

  // Persist per-type value whenever it changes for the active tab
  useEffect(() => {
    try {
      const key = getAutoSendKey(effectiveCurrentTab);
      localStorage.setItem(key, String(autoSendWhatsApp));
    } catch (error) {
      console.warn('Erreur lors de la sauvegarde de autoSendWhatsApp (per-type):', error);
    }
  }, [autoSendWhatsApp, effectiveCurrentTab]);

  // Load the per-type value when the tab changes (with legacy fallback)
  useEffect(() => {
    try {
      const key = getAutoSendKey(effectiveCurrentTab);
      const val = localStorage.getItem(key);
      if (val != null) {
        setAutoSendWhatsApp(val === 'true');
      } else {
        // Fallback migration from legacy global key if present
        const legacy = localStorage.getItem('autoSendWhatsAppOnValidation');
        if (legacy != null) {
          setAutoSendWhatsApp(legacy === 'true');
          localStorage.setItem(key, legacy);
        } else {
          setAutoSendWhatsApp(false);
        }
      }
    } catch (error) {
      console.warn('Erreur lors du chargement de autoSendWhatsApp (per-type):', error);
    }
  }, [effectiveCurrentTab]);

  const backendSortBy = sortField || 'numero';
  const backendStatus = statusFilter.length ? statusFilter.join(',') : undefined;
  // Vue d'ensemble des filtres (recherche, statut, période, montant, tri) pour les filtres avancés et les vues enregistrées.
  const filterState: FilterState = { search: searchTerm, statuses: statusFilter, advanced: advancedFilters, sortField, sortDirection };
  const applyFilterState = (next: FilterState) => {
    setSearchInput(next.search);
    setSearchTerm(next.search);
    setStatusFilter(next.statuses);
    setAdvancedFilters({ ...EMPTY_ADVANCED, ...next.advanced });
    if (next.sortField) setSortField(next.sortField);
    setSortDirection(next.sortDirection === 'asc' ? 'asc' : 'desc');
    setCurrentPage(1);
  };
  const backendBonOrigin = commercialBonOrigin(currentTab, isCommercialUser);
  const backendPaymentState = commercialDocumentTab(currentTab)?.paymentState ?? (currentTab === 'Commercial' ? 'commercial' : currentTab === 'Sortie'
    ? 'normal_sortie'
    : currentTab === 'Avoir'
      ? 'normal_avoir_client'
      : (currentTab === 'Comptant' || currentTab === 'Charge')
        ? 'paid'
        : undefined);

  // RTK Query hooks
  // Load only the current tab from the backend with server-side pagination/search.
  const { currentData, isLoading, isFetching, refetch: refetchBons } = useGetBonsByTypePagedQuery({
    type: currentTab,
    page: currentPage,
    limit: itemsPerPage,
    search: searchTerm || undefined,
    status: backendStatus,
    sortBy: backendSortBy,
    sortDir: sortDirection,
    paymentState: backendPaymentState,
    bonOrigin: backendBonOrigin,
    vehiculeId: effectiveCurrentTab === 'Vehicule' && unassignedVehicleOnly ? 'unassigned' : undefined,
    dateFrom: advancedFilters.dateFrom || undefined,
    dateTo: advancedFilters.dateTo || undefined,
    amountMin: advancedFilters.amountMin || undefined,
    amountMax: advancedFilters.amountMax || undefined,
  }, { skip: (currentTab === 'Commercial' && !isPdg && !isCommercialUser) || (isCommercialUser && !COMMERCIAL_TABS.some(tab => tab.key === currentTab)) });
  const bonsResponse = currentData;
  const bonsLoading = isLoading || (isFetching && !currentData);
  const bons = bonsResponse?.data || [];
  const bonsPagination = bonsResponse?.pagination;
  // Les lignes des bons contiennent déjà variante, unité choisie et unité de base.
  // L'impression ne doit donc pas télécharger tout le catalogue produits + unités.
  const needsReferenceData = anyModalOpen && !isThermalPrintModalOpen && !isPrintModalOpen;
  const { clients, fournisseurs: suppliers, isLoading: contactsLoading, isError: contactsError, refetch: refetchContacts } =
    useBonContactDirectory(!needsReferenceData);
  const duplicateClientOptions = useMemo(() => clients.map(contact => {
    const blocked = duplicateType !== 'avoirClient' && isContactBlocked(contact);
    return {
      value: String(contact.id),
      label: bonContactSearchLabel(contact) + (blocked ? ' - Client bloqué' : ''),
      disabled: blocked,
    };
  }), [clients, duplicateType]);
  const duplicateSupplierOptions = useMemo(() => suppliers.map(contact => ({
    value: String(contact.id),
    label: bonContactSearchLabel(contact),
  })), [suppliers]);
  const { data: products = [], isLoading: productsLoading, refetch: refetchProducts } = useGetProductsQuery(undefined, { skip: !needsReferenceData });
  const safeRefetchProducts = useCallback(() => {
    if (!needsReferenceData) return;
    void refetchProducts();
  }, [needsReferenceData, refetchProducts]);
  const { currentData: comptantPayments = [], isFetching: isFetchingComptantPayments } = useGetComptantPaymentsQuery(selectedComptantForPayments?.id, {
    skip: !selectedComptantForPayments?.id
  });
  const { data: comptantVerificationAccess } = useGetComptantPaymentVerificationAccessQuery(undefined, {
    skip: !isUnpaidComptantTab,
    refetchOnMountOrArgChange: true,
    refetchOnFocus: true,
  });
  const canVerifyComptantPayment = currentUser?.role === 'PDG' || comptantVerificationAccess?.allowed === true;
  // Snapshot-expanded products (with historic prix_achat/cout_revient per bon de commande)
  const { data: snapshotProducts = [] } = useGetProductsWithSnapshotsQuery(undefined, { skip: !needsReferenceData });
  const [deleteBonMutation] = useDeleteBonMutation();
  const [updateBonLivre] = useUpdateBonLivreMutation();
  const [updateComptantImprime] = useUpdateComptantImprimeMutation();
  const toggleComptantImprime = async (bon: any) => {
    const id = Number(bon.id);
    if (printUpdateRef.current.has(id)) return;
    printUpdateRef.current.add(id);
    setUpdatingPrintIds(new Set(printUpdateRef.current));
    const imprime = !(printOverrides[id] ?? (bon.imprime === true || Number(bon.imprime) === 1));
    try {
      await updateComptantImprime({ id, imprime }).unwrap();
      setPrintOverrides(previous => ({ ...previous, [id]: imprime }));
    } catch (error: any) {
      showError(error?.data?.message || "Impossible de mémoriser l’état d’impression.");
    } finally {
      printUpdateRef.current.delete(id);
      setUpdatingPrintIds(new Set(printUpdateRef.current));
    }
  };
  const [updateBonStatus] = useUpdateBonStatusMutation();
  const [updateEcommerceOrderStatus] = useUpdateEcommerceOrderStatusMutation();
  const [updateEcommerceOrderRemises, { isLoading: isSavingEcommerceRemises }] = useUpdateEcommerceOrderRemisesMutation();
  const [createBon] = useCreateBonMutation();
  const [updateChargeInclusEnCaisse] = useUpdateChargeInclusEnCaisseMutation();
  const [updateCommandeInclusEnCaisse] = useUpdateCommandeInclusEnCaisseMutation();
  const [updateAvoirInclusEnCaisse] = useUpdateAvoirInclusEnCaisseMutation();
  const [createComptantPayment, { isLoading: isCreatingComptantPayment }] = useCreateComptantPaymentMutation();
  const [deleteComptantPayment] = useDeleteComptantPaymentMutation();
  const [verifyComptantPayment, { isLoading: isVerifyingComptantPayment }] = useVerifyComptantPaymentMutation();
  const [loadComptantCompletion] = useLazyGetComptantPaymentCompletionQuery();
  const comptantVerificationLock = useRef(false);
  const [isPreparingComptantVerification, setIsPreparingComptantVerification] = useState(false);
  // Bon links API: record duplications
  const [createBonLink] = useCreateBonLinkMutation();
  const [getBonLinksBatch] = useGetBonLinksBatchMutation();
  const [bonLinksMap, setBonLinksMap] = useState<Record<string, { outgoing: any[]; incoming: any[] }>>({});

  // Helper to format numero for a type+id quickly
  const formatNumeroByType = (type: string, id: number) => {
    const map: Record<string, string> = {
      'Commande': 'CMD',
      'Sortie': 'SOR',
      'Comptant': 'COM',
      'Charge': 'CHG',
      'AvoirCharge': 'ACH',
      'Devis': 'DEV',
      'Avoir': 'AVC',
      'AvoirFournisseur': 'AVF',
      'AvoirComptant': 'AVC',
      'AvoirEcommerce': 'AVE',
      'Vehicule': 'VEH',
      'Ecommerce': 'ORD',
    };
    const pref = map[type] || (type?.slice(0, 3).toUpperCase());
    return `${pref}${String(id).padStart(2, '0')}`;
  };
  const formatLinkedBonDisplay = (type: string, id: any) => {
    return `${type} ${formatNumeroByType(type, Number(id))}`;
  };
  const dispatch = useAppDispatch();
  // Column resizing state (persistent during the component lifetime)
  const showAuditCols = currentUser?.role === 'PDG' || currentUser?.role === 'Manager' || currentUser?.role === 'ManagerPlus';
  const defaultColWidths = useMemo(() => {
    if (showContactRefCol) {
      const base = ['120','120','80','220','160','220','120','80','120'];
      if (showAuditCols) {
        base.push('140','140');
      }
      base.push('180','110','120','140','120');
      return base.map(v => `${v}px`);
    }
    const base = ['120','120','220','160','220','120','80','120']; // numero,date,contact,téléphone,adresse,montant,poids,mouvement
    if (showAuditCols) {
      base.push('140','140'); // created_by, updated_by
    }
    base.push('180','110','120','140','120'); // lié, livré, statut, payment_status, actions
    return base.map(v => `${v}px`);
  }, [showAuditCols, showContactRefCol]);

  // Load column widths from localStorage or use defaults
  const getStoredColWidths = useCallback(() => {
    try {
      const storageKey = `bonsPage_colWidths_${showAuditCols ? 'with' : 'without'}Audit`;
      const stored = localStorage.getItem(storageKey);
      if (stored) {
        const parsed = JSON.parse(stored);
        // Validate that stored widths match expected column count
        if (Array.isArray(parsed) && parsed.length === defaultColWidths.length) {
          return parsed;
        }
      }
    } catch (error) {
      console.warn('Erreur lors du chargement des largeurs de colonnes:', error);
    }
    return defaultColWidths;
  }, [defaultColWidths, showAuditCols]);

  const [colWidths, setColWidths] = useState<string[]>(getStoredColWidths);

  // Save column widths to localStorage whenever they change
  useEffect(() => {
    try {
      const storageKey = `bonsPage_colWidths_${showAuditCols ? 'with' : 'without'}Audit`;
      localStorage.setItem(storageKey, JSON.stringify(colWidths));
    } catch (error) {
      console.warn('Erreur lors de la sauvegarde des largeurs de colonnes:', error);
    }
  }, [colWidths, showAuditCols]);

  // Update widths when audit cols toggle (load from localStorage for new configuration)
  useEffect(() => {
    setColWidths(getStoredColWidths());
  }, [getStoredColWidths]);

  // Affichage du tableau : colonnes / filtres visibles, largeurs, densité, glisser pour défiler.
  const bonsTable = useTableToolkit({
    storageKey: `bons-${currentTab}`,
    legacyStorageKey: 'bons',
    lockedColumns: ['Actions'],
    filters: [
      { key: 'recherche', label: 'Recherche' },
      { key: 'statut', label: 'Statut' },
      { key: 'affectation', label: 'Affectation véhicule' },
      { key: 'whatsapp', label: 'WhatsApp auto' },
      { key: 'pagination', label: 'Pagination' },
    ],
    defaultWidths: {
      'Numéro': 120, 'Date création': 130, 'Ref': 80, 'Client': 220, 'Fournisseur': 220, 'Véhicule': 200,
      'Téléphone': 150, 'Adresse livraison': 220, 'Montant': 120, 'Poids (kg)': 90, 'Inclus en caisse': 120,
      'Profit': 110, 'Mouvement': 120, 'Créé par': 140, 'Dernier modifié par': 150, 'Duplication': 170,
      'Livré': 100, 'Statut': 130, 'Statut de paiement': 140, 'Actions': 230, 'Imprimé': 80, '#1': 48,
    },
  });

  const resizingRef = useRef<{colIndex:number; startX:number; startWidth:number; isResizing:boolean}>({
    colIndex: -1,
    startX: 0,
    startWidth: 0,
    isResizing: false
  });
  const menuRef = useRef<HTMLDivElement>(null);
  const tabsNavRef = useRef<HTMLElement>(null);
  const [tabSearch, setTabSearch] = useState('');

  // Calculer la largeur minimale basée sur le contenu de la colonne
  // (column measurement helper removed - unused)

  const onMouseMove = useCallback((e: MouseEvent) => {
    const r = resizingRef.current;

    // Si on est en train de redimensionner
    if (r.isResizing && r.colIndex >= 0) {
      const delta = e.clientX - r.startX;
      const minWidth = 30; // Largeur minimale absolue simple
      const newW = Math.max(minWidth, Math.round(r.startWidth + delta));
      setColWidths((prev) => {
        const next = [...prev];
        next[r.colIndex] = `${newW}px`;
        return next;
      });
      return;
    }

    // Détecter si on est près d'un bord de colonne pour changer le curseur
    const table = document.querySelector('.responsive-table') as HTMLTableElement;
    if (!table) return;

    // Pour un redimensionnement libre, on supprime la logique de détection automatique
    // Le curseur sera géré par les poignées de redimensionnement uniquement
  }, [colWidths]);

  const onMouseDown = useCallback((_e: MouseEvent) => {
    // Fonction simplifiée - la logique de redimensionnement est maintenant dans startResize
    return;
  }, []);

  const stopResize = useCallback(() => {
    resizingRef.current.isResizing = false;

    // Remove resizing class from table
    const table = document.querySelector('.responsive-table') as HTMLTableElement;
    if (table) {
      table.classList.remove('resizing');
      table.style.cursor = '';
    }

    document.removeEventListener('mousemove', onMouseMove);
    document.removeEventListener('mouseup', stopResize);
  }, [onMouseMove]);

  const startResize = useCallback((e: React.MouseEvent, colIndex: number) => {
    e.preventDefault();
    e.stopPropagation();
    
    resizingRef.current.colIndex = colIndex;
    resizingRef.current.isResizing = true;
    resizingRef.current.startX = e.clientX;
    resizingRef.current.startWidth = parseInt(String(colWidths[colIndex] || '120').replace('px',''));

    // Add resizing class to table for visual feedback
    const table = document.querySelector('.responsive-table') as HTMLTableElement;
    if (table) table.classList.add('resizing');

    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', stopResize);
  }, [colWidths, onMouseMove, stopResize]);
  // const [markBonAsAvoir] = useMarkBonAsAvoirMutation();
  const getStatusUpdateKey = useCallback((bon: any) => `${bon?.type || effectiveCurrentTab}:${bon?.id}`, [effectiveCurrentTab]);
  const getLivreUpdateKey = useCallback((bon: any) => `${bon?.type || effectiveCurrentTab}:${bon?.id}`, [effectiveCurrentTab]);
  const handleToggleLivre = async (bon: any) => {
    if (!canMarkLivre) return;

    const updateKey = getLivreUpdateKey(bon);
    if (livreUpdateInProgressRef.current.has(updateKey)) return;

    const nextLivre = !(bon?.livre === true || Number(bon?.livre) === 1);
    livreUpdateInProgressRef.current.add(updateKey);
    setUpdatingLivreKeys((prev) => new Set(prev).add(updateKey));

    try {
      await updateBonLivre({
        id: Number(bon.id),
        type: (bon?.type || currentTab) as BonTabKey,
        livre: nextLivre,
      }).unwrap();
      showSuccess(nextLivre ? 'Bon marqué comme livré.' : 'Bon marqué comme non livré.');
    } catch (error: any) {
      showError(error?.data?.message || 'Erreur lors de la mise à jour de la livraison.');
    } finally {
      livreUpdateInProgressRef.current.delete(updateKey);
      setUpdatingLivreKeys((prev) => {
        const next = new Set(prev);
        next.delete(updateKey);
        return next;
      });
    }
  };
  const refreshAfterStatusChange = useCallback(() => {
    dispatch(bonsApi.util.invalidateTags(['Product', 'Contact', { type: 'Bon', id: 'LIST' }]));
    void refetchBons();
    safeRefetchProducts();
  }, [dispatch, refetchBons, safeRefetchProducts]);

  // Changer le statut d'un bon (Commande / Sortie / Comptant)
  const handleChangeStatus = async (bon: any, statut: 'Validé' | 'En attente' | 'Annulé' | 'Accepté' | 'Envoyé' | 'Refusé') => {
    if (statut === 'Annulé' && !canCancelBon) {
      showError('Vous ne pouvez pas annuler les bons.');
      return;
    }
    if (statut === 'Validé' && (bon?.type === 'Charge' || effectiveCurrentTab === 'Charge') && currentUser?.role !== 'PDG') {
      showError('Seul le PDG peut valider un bon charge.');
      return;
    }
    const statusUpdateKey = getStatusUpdateKey(bon);
    if (statusUpdateInProgressRef.current.has(statusUpdateKey)) {
      return;
    }
    statusUpdateInProgressRef.current.add(statusUpdateKey);
    setUpdatingStatusKeys((prev) => {
      const next = new Set(prev);
      next.add(statusUpdateKey);
      return next;
    });
    try {
      // ChefChauffeur: lecture seule avec exception: peut uniquement Annuler / Mettre en attente
      // (utile pour ajuster le stock via Annulation sur Comptant/Sortie)
      if (isChefChauffeur) {
        if (bon.statut === 'Validé') {
          showError('Permission refusée: Chef Chauffeur ne peut pas modifier un bon déjà validé.');
          return;
        }
        if (!['Annulé', 'En attente'].includes(statut)) {
          showError('Permission refusée: Chef Chauffeur peut uniquement mettre En attente ou Annuler.');
          return;
        }
      }

      // Employé: uniquement Annuler ou En attente, mais pas sur les bons déjà validés
      // Exception: employé ID 26 a accès complet sur Commande
      if (isEmployee && !isEmployee26CommandeOverride) {
        if (bon.statut === 'Validé' && !(canReopenValidated && statut === 'En attente')) {
          showError("Permission refusée: l'employé ne peut pas modifier un bon déjà validé.");
          return;
        }
        if (!['Annulé','En attente'].includes(statut)) {
          showError("Permission refusée: l'employé ne peut que mettre En attente ou Annuler.");
          return;
        }
      }
      // Manager: cannot turn a Validé bon into Annulé
      if (isManager) {
        if (bon.statut === 'Validé' && statut === 'Annulé') {
          showError("Permission refusée: un Manager ne peut pas annuler un bon déjà validé.");
          return;
        }
      }
      // Si c'est un devis et qu'on l'accepte, ouvrir le modal de transformation
      if (bon.type === 'Devis' && statut === 'Accepté') {
        setSelectedDevisToTransform(bon);
        setIsDevisTransformModalOpen(true);
        return;
      }
      
      // Say what the change does to the stock before doing it (purchases enter the
      // stock only when validated; cancelling removes a bon's effect).
      const confirmation = statusChangeConfirmation(bon, bon.type || effectiveCurrentTab, statut, getDisplayNumero(bon));
      if (confirmation && !(await confirmAction(confirmation))) return;

      const update = await confirmBonExceptionAuthorization((confirmed, priceConfirmed) => updateBonStatus({
        id: bon.id, statut, type: bon.type || effectiveCurrentTab, commercial_space: isCommercialUser, use_exception_authorization: confirmed, use_price_authorization: priceConfirmed,
      }).unwrap());
      if (!update.saved) return;
      showSuccess(`Statut mis à jour: ${statut}`);
      // IMPORTANT: refresh list and stock/products after any status change.
      refreshAfterStatusChange();

      // Auto-send WhatsApp if enabled and status is Validé
      if (autoSendWhatsApp && statut === 'Validé' && SHOW_WHATSAPP_BUTTON) {
        // Send WhatsApp automatically without popup (skipConfirmation = true)
        try {
          await handleSendWhatsAppFromRow(bon, true);
        } catch (error) {
          console.error('Erreur lors de l\'envoi automatique WhatsApp:', error);
          // Don't show error to user - it's automatic
        }
      }
    } catch (error: any) {
      console.error('Erreur mise à jour statut:', error);
      // PARSING_ERROR + originalStatus 200 = backend a réussi mais le body de la réponse était invalide/vide
      if (error?.status === 'PARSING_ERROR' && error?.originalStatus === 200) {
        showSuccess(`Statut mis à jour: ${statut}`);
        refreshAfterStatusChange();
        return;
      }
      const status = error?.status;
      const msg = error?.data?.message || error?.message || 'Erreur inconnue';
      if (isAbnormalCommandeValidationError(error)) {
        const d = error?.data?.details || {};
        const confirmation = await showConfirmation(
          `Produit: ${d.designation || d.product_id || '-'}\n` +
          `Prix unitaire commande: ${d.prix_unitaire ?? '-'}\n` +
          `Prix vente: ${d.prix_vente ?? '-'}\n` +
          `Valeur actuelle: ${d.source_prix_vente_pourcentage ?? '-'}\n` +
          `Valeur recalculée: ${d.computed_prix_vente_pourcentage ?? '-'}\n` +
          `Valeur SQL appliquée si vous continuez: ${d.clamped_computed_prix_vente_pourcentage ?? d.clamped_source_prix_vente_pourcentage ?? '-'}\n\n` +
          `Cette valeur n'est pas normale. Voulez-vous continuer quand même ?`,
          'Valeur anormale détectée',
          'Continuer',
          'Annuler'
        );
        if (confirmation.isConfirmed) {
          try {
            const retry = await confirmBonExceptionAuthorization((confirmed, priceConfirmed) => updateBonStatus({
              id: bon.id,
              statut,
              type: bon.type || effectiveCurrentTab,
              force_clamp_percentages: true,
              use_exception_authorization: confirmed,
              use_price_authorization: priceConfirmed,
            }).unwrap());
            if (!retry.saved) return;
            showSuccess(`Statut mis à jour: ${statut}`);
            refreshAfterStatusChange();
          } catch (retryError: any) {
            const retryMsg = retryError?.data?.message || retryError?.message || 'Erreur inconnue';
            showError(`Erreur lors du changement de statut: ${retryMsg}`);
          }
        }
        return;
      }
      if (status === 401) {
        showError('Session expirée. Veuillez vous reconnecter.');
        dispatch(logout());
      } else {
        showError(`Erreur lors du changement de statut: ${msg}`);
      }
    } finally {
      statusUpdateInProgressRef.current.delete(statusUpdateKey);
      setUpdatingStatusKeys((prev) => {
        const next = new Set(prev);
        next.delete(statusUpdateKey);
        return next;
      });
    }
  };

  const getEcommerceStatusValue = (bon: any): string => {
    const raw = (bon as any)?.ecommerce_status ?? bon?.statut ?? bon?.status;
    return String(raw || '').trim().toLowerCase();
  };

  const round2 = (v: any): number => {
    const n = Number(v);
    if (!Number.isFinite(n)) return 0;
    return Math.round(n * 100) / 100;
  };

  const isAbnormalCommandeValidationError = (error: any): boolean => {
    const status = Number(error?.status);
    const code = String(error?.data?.code || '');
    const message = String(error?.data?.message || error?.message || '').toLowerCase();
    const detail = String(error?.data?.error || error?.data?.detail || '').toLowerCase();
    const combined = `${message} ${detail}`;

    if (code === 'ABNORMAL_PRIX_VENTE_POURCENTAGE') return true;
    if (status === 409 && combined.includes('prix_vente_pourcentage')) return true;
    if (combined.includes('abnormal_prix_vente_pourcentage')) return true;
    if (combined.includes('valeur anormale') && combined.includes('prix_vente_pourcentage')) return true;
    if (combined.includes('out of range value') && combined.includes('prix_vente_pourcentage')) return true;
    if (combined.includes('numeric value out of range') && combined.includes('prix_vente_pourcentage')) return true;

    return false;
  };

  const openEcommerceRemiseEditor = (bon: any) => {
    const raw = (bon as any)?.ecommerce_raw ?? bon;
    const rawItems: any[] = Array.isArray(raw?.items) ? raw.items : [];
    const draft = rawItems.map((it: any) => {
      const subtotal = Number(it.subtotal ?? it.montant_ligne ?? 0) || 0;
      const remise_amount = Number(it.remise_amount ?? 0) || 0;
      const remise_percent_applied = Number(it.remise_percent_applied ?? (subtotal > 0 ? (remise_amount / subtotal) * 100 : 0)) || 0;
      const labelParts = [it.product_name, it.variant_name, it.unit_name].filter((v: any) => v != null && String(v).trim() !== '');
      return {
        order_item_id: Number(it.id ?? it.order_item_id),
        label: labelParts.length ? labelParts.join(' • ') : (it.product_name || 'Article'),
        quantity: Number(it.quantity ?? it.quantite ?? 0) || 0,
        unit_price: Number(it.unit_price ?? it.prix_unitaire ?? 0) || 0,
        subtotal: subtotal,
        remise_percent_applied: round2(remise_percent_applied),
        remise_amount: round2(remise_amount),
      };
    }).filter((it: any) => Number.isFinite(it.order_item_id));

    setSelectedEcommerceForRemise(bon);
    setEcommerceRemiseDraftItems(draft);
    setIsEcommerceRemiseModalOpen(true);
  };

  const canChangeEcommerceStatus = canManageEcommerce;

  const handleChangeEcommerceStatus = async (
    bon: any,
    status: 'pending' | 'confirmed' | 'processing' | 'shipped' | 'delivered' | 'cancelled' | 'refunded'
  ) => {
    try {
      if (!canChangeEcommerceStatus) {
        showError('Permission refusée: vous ne pouvez pas changer le statut e-commerce.');
        return;
      }
      if (status === 'cancelled' && !canCancelBon) {
        showError('Vous ne pouvez pas annuler les bons.');
        return;
      }
      await updateEcommerceOrderStatus({ id: bon.id, status }).unwrap();
      showSuccess(`Statut e-commerce mis à jour : ${ecommerceStatusLabel(status)}`);
    } catch (error: any) {
      console.error('Erreur mise à jour statut e-commerce:', error);
      const httpStatus = error?.status;
      const msg = error?.data?.message || error?.message || 'Erreur inconnue';
      if (httpStatus === 401) {
        showError('Session expirée. Veuillez vous reconnecter.');
        dispatch(logout());
      } else {
        showError(`Erreur lors du changement de statut: ${msg}`);
      }
    }
  };

  const handleChangeEcommercePaymentStatus = async (
    bon: any,
    payment_status: 'pending' | 'paid' | 'failed' | 'refunded'
  ) => {
    try {
      if (!canChangeEcommerceStatus) {
        showError('Permission refusée: vous ne pouvez pas changer le statut de paiement e-commerce.');
        return;
      }
      await updateEcommerceOrderStatus({ id: bon.id, payment_status }).unwrap();
      showSuccess(`Statut de paiement mis à jour : ${ecommercePaymentLabel(payment_status)}`);
    } catch (error: any) {
      console.error('Erreur mise à jour payment status e-commerce:', error);
      const httpStatus = error?.status;
      const msg = error?.data?.message || error?.message || 'Erreur inconnue';
      if (httpStatus === 401) {
        showError('Session expirée. Veuillez vous reconnecter.');
        dispatch(logout());
      } else {
        showError(`Erreur lors du changement du statut de paiement : ${msg}`);
      }
    }
  };
  // Hooks retirés pour éviter les warnings tant que la migration RTK n'est pas terminée

  // ...

  // Helper to get contact name (client or fournisseur) used by filtering/render
  const getContactName = (bon: any) => {
    const ecommerceRaw = bon?.ecommerce_raw ?? bon;
    const cleanName = (...values: any[]) => {
      for (const value of values) {
        if (value == null) continue;
        const text = String(value).trim();
        if (text) return text;
      }
      return '';
    };

    const ecommerceUserId = ecommerceRaw?.user_id != null && ecommerceRaw?.user_id !== '' ? Number(ecommerceRaw.user_id) : null;
    const ecommerceContactFromUserId =
      ecommerceUserId != null && Number.isFinite(ecommerceUserId)
        ? (clients || []).find((c: any) => Number(c?.id) === ecommerceUserId)
        : null;

    // Prefer contact lookup by user_id for e-commerce bons when available
    if ((bon?.type === 'Ecommerce' || effectiveCurrentTab === 'Ecommerce' || bon?.type === 'AvoirEcommerce' || effectiveCurrentTab === 'AvoirEcommerce') && ecommerceContactFromUserId?.nom_complet) {
      return String(ecommerceContactFromUserId.nom_complet);
    }

    const ecommerceContactName =
      ecommerceRaw?.contact_nom_complet ||
      ecommerceRaw?.contact_name ||
      [ecommerceRaw?.contact_prenom, ecommerceRaw?.contact_nom]
        .filter((v: any) => v != null && String(v).trim() !== '')
        .join(' ')
        .trim() ||
      null;

    if ((bon?.type === 'Ecommerce' || effectiveCurrentTab === 'Ecommerce' || bon?.type === 'AvoirEcommerce' || effectiveCurrentTab === 'AvoirEcommerce') && ecommerceContactName) {
      return String(ecommerceContactName);
    }

    // Prefer names already returned by the bon payload, including free-text names.
    const type = bon?.type || effectiveCurrentTab;
    const freeClientName = cleanName(bon?.client_nom, bon?.customer_name, bon?.customerName);
    const freeSupplierName = cleanName(bon?.fournisseur_nom, bon?.supplier_name, bon?.supplierName);
    const isVendreFournisseur = bon?.vendre_au_fournisseur === 1 || bon?.vendre_au_fournisseur === true || String(bon?.vendre_au_fournisseur) === '1';
    if ((type === 'Commande' || type === 'AvoirFournisseur' || ((type === 'Avoir' || type === 'Sortie') && isVendreFournisseur)) && freeSupplierName) {
      return freeSupplierName;
    }
    if ((type === 'Sortie' || type === 'Avoir') && isVendreFournisseur) {
      const fournisseurId = bon?.fournisseur_id ?? bon?.contact_id;
      if (fournisseurId && suppliers.length > 0) {
        const supplier = suppliers.find((s: any) => String(s.id) === String(fournisseurId));
        return supplier ? supplier.nom_complet : 'Fournisseur supprimé';
      }
    }
    if (
      (type === 'Sortie' || type === 'Comptant' || type === 'Charge' || type === 'AvoirCharge' || type === 'Avoir' || type === 'AvoirComptant' ||
       type === 'Devis' || type === 'Ecommerce' || type === 'AvoirEcommerce') &&
      freeClientName
    ) {
      return freeClientName;
    }
    const clientId = bon?.client_id ?? bon?.contact_id;
    if (clientId && clients.length > 0 && !isVendreFournisseur) {
      const client = clients.find((c: any) => String(c.id) === String(clientId));
      return client ? client.nom_complet : 'Client supprimé';
    }
    if (bon?.fournisseur_id && suppliers.length > 0) {
      const supplier = suppliers.find((s: any) => String(s.id) === String(bon.fournisseur_id));
      return supplier ? supplier.nom_complet : 'Fournisseur supprimé';
    }
    if (clientId && clients.length > 0) {
      const client = clients.find((c: any) => String(c.id) === String(clientId));
      return client ? client.nom_complet : 'Client supprimé';
    }
    return 'Non défini';
  };

  const getContactRef = (bon: any) => {
    const type = bon?.type || effectiveCurrentTab;
    if (type === 'Comptant' || effectiveCurrentTab === 'Comptant' || type === 'Vehicule' || effectiveCurrentTab === 'Vehicule') {
      return '-';
    }

    if (type === 'Commande' || type === 'AvoirFournisseur') {
      return bon?.fournisseur_id ?? bon?.contact_id ?? '-';
    }
    if ((type === 'Sortie' || type === 'Avoir') && bon?.vendre_au_fournisseur) {
      return bon?.fournisseur_id ?? bon?.contact_id ?? '-';
    }

    const ecommerceRaw = bon?.ecommerce_raw ?? bon;
    if (type === 'Ecommerce' || type === 'AvoirEcommerce') {
      return ecommerceRaw?.user_id ?? ecommerceRaw?.contact_id ?? bon?.client_id ?? bon?.contact_id ?? '-';
    }

    return bon?.client_id ?? bon?.contact_id ?? '-';
  };

  // Safely render any text value (handles Buffer-like {type:'Buffer', data:[..]})
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const isBufferLike = (o: any): o is { type: 'Buffer'; data: number[] } => {
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion
    return !!o && typeof o === 'object' && (o as any).type === 'Buffer' && Array.isArray((o as any).data);
  };
  const safeText = (v: any): string => {
    if (v == null) return '-';
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return String(v);
    if (isBufferLike(v)) {
      try {
        const arr = Uint8Array.from(v.data.map((n) => Number(n) || 0));
        return new TextDecoder().decode(arr) || '-';
      } catch {
        return '[binaire]';
      }
    }
    return String(v);
  };

  const formatPaymentMethod = (v: any): string => {
    const raw = (v == null ? '' : String(v)).trim();
    if (!raw) return '-';
    const s = raw.toLowerCase();
    if (s === 'solde') return 'Solde';
    if (s === 'cod' || s === 'cash_on_delivery' || s === 'cashondelivery') return 'Paiement à la livraison';
    if (s === 'card' || s === 'stripe' || s === 'online') return 'Carte (en ligne)';
    if (s === 'bank_transfer' || s === 'virement') return 'Virement';
    return raw;
  };

  const formatDeliveryMethod = (v: any): string => {
    const raw = (v == null ? '' : String(v)).trim();
    if (!raw) return '-';
    const s = raw.toLowerCase();
    if (s === 'pickup' || s === 'retrait') return 'Retrait';
    if (s === 'delivery' || s === 'livraison') return 'Livraison';
    return raw;
  };

  // Flatten a bon into a single searchable string containing most fields and nested item values
  const flattenBonForSearch = (bon: any): string => {
    const parts: string[] = [];

    // Normalize phone numbers to a short canonical form (last 9 digits for Morocco)
    const normalizePhone = (p: string | number | undefined | null) => {
      if (p == null) return '';
      const s = String(p).replace(/\D+/g, '');
      if (!s) return '';
      // If longer than 9, keep the last 9 digits (subscriber number)
      return s.length > 9 ? s.slice(-9) : s;
    };

    const push = (v: any) => {
      if (v == null) return;
      if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
        parts.push(String(v));
        return;
      }
      // Handle Buffer-like objects
      if (isBufferLike(v)) {
        parts.push(safeText(v));
        return;
      }
      // Arrays and objects will be processed recursively below
    };

    // Basic known fields
    try {
      push(getDisplayNumero(bon));
      push(bon?.statut);
      push(getContactRef(bon));
      push(getContactName(bon));
      push(bon?.client_nom);
      push(bon?.fournisseur_nom);
      push(bon?.adresse_livraison);
      push(bon?.lieu_chargement);
      push(bon?.observations || bon?.note || bon?.notes);
      push(String(computeMontantTotal(bon) || ''));

      // Chauffeur / véhicule related fields
      push(bon?.chauffeur || bon?.chauffeur_nom || bon?.driver || bon?.driver_name);
      push(bon?.vehicule_nom || bon?.vehicule || bon?.vehicle || '');
      push(bon?.immatriculation || bon?.vehicle_immatriculation || bon?.numero_immatriculation || '');

      // Dates: include ISO and simple local date so searching by yyyy-mm-dd or dd/mm/yyyy can match
      const bonDateForSearch = bon?.created_at || bon?.date_creation;
      if (bonDateForSearch) {
        try {
          const d = new Date(bonDateForSearch);
          if (!isNaN(d.getTime())) {
            // full ISO with time
            push(d.toISOString());
            // ISO short yyyy-mm-dd
            push(d.toISOString().slice(0, 10));
            // locale representations
            push(d.toLocaleDateString());
            push(d.toLocaleString());
            // dd/mm/yyyy and dd-mm-yyyy with zero padding
            const dd = String(d.getDate()).padStart(2, '0');
            const mm = String(d.getMonth() + 1).padStart(2, '0');
            const yyyy = String(d.getFullYear());
            push(`${dd}/${mm}/${yyyy}`);
            push(`${dd}-${mm}-${yyyy}`);
            // mm/dd/yyyy also (some users may type month first)
            push(`${mm}/${dd}/${yyyy}`);
          } else {
            push(String(bonDateForSearch));
          }
        } catch {
          push(String(bonDateForSearch));
        }
      }
    } catch (e) {
      // ignore helper errors
    }

  // Phone resolution (try common places)
  const phoneCandidates: string[] = [];
  if (bon?.phone) phoneCandidates.push(String(bon.phone));
    const clientId = bon?.client_id ?? bon?.contact_id;
    if (clientId && clients.length > 0) {
      const client = clients.find((c: any) => String(c.id) === String(clientId));
      if (client) {
        parts.push(String(client.id));
        if (client.reference) parts.push(String(client.reference));
        if (client.telephone) phoneCandidates.push(String(client.telephone));
        if (client.nom_complet) parts.push(String(client.nom_complet));
      }
    }
    if (bon?.fournisseur_id && suppliers.length > 0) {
      const supplier = suppliers.find((s: any) => String(s.id) === String(bon.fournisseur_id));
      if (supplier) {
        parts.push(String(supplier.id));
        if (supplier.reference) parts.push(String(supplier.reference));
        if (supplier.telephone) phoneCandidates.push(String(supplier.telephone));
        if (supplier.nom_complet) parts.push(String(supplier.nom_complet));
      }
    }
    if (phoneCandidates.length) parts.push(phoneCandidates.join(' '));
    // Also push normalized phone tokens so different formats match same canonical number
    const normalizedPhones = phoneCandidates.map(p => normalizePhone(p)).filter(Boolean);
    if (normalizedPhones.length) parts.push(normalizedPhones.join(' '));

    // Add full-digit tokens and country-code mapped variants (Morocco: country code 212)
    const countryCode = '212';
    const fullDigitTokens: string[] = [];
    for (const raw of phoneCandidates) {
      const digits = String(raw).replace(/\D+/g, '');
      if (!digits) continue;
      fullDigitTokens.push(digits);
      // if number is national like 06xxxxxxxx, add international form 2126xxxxxxxx
      if (digits.length >= 9 && digits.startsWith('0')) {
        const rest = digits.slice(1);
        fullDigitTokens.push(countryCode + rest);
      }
      // if number is international like 2126xxxxxxxx, add national form 06xxxxxxxx
      if (digits.startsWith(countryCode)) {
        const rest = digits.slice(countryCode.length);
        if (rest.length > 0) fullDigitTokens.push('0' + rest);
      }
    }
    if (fullDigitTokens.length) parts.push(fullDigitTokens.join(' '));

    // Recursively collect primitive values from the bon (shallow depth to avoid huge dumps)
    const collect = (obj: any, depth = 0) => {
      if (obj == null || depth > 3) return;
      if (typeof obj === 'string' || typeof obj === 'number' || typeof obj === 'boolean') {
        parts.push(String(obj));
        return;
      }
      if (Array.isArray(obj)) {
        for (const it of obj) collect(it, depth + 1);
        return;
      }
      if (typeof obj === 'object') {
        for (const k of Object.keys(obj)) {
          const val = obj[k];
          if (val == null) continue;
          if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
            parts.push(String(val));
          } else if (Array.isArray(val)) {
            for (const it of val) collect(it, depth + 1);
          } else if (isBufferLike(val)) {
            parts.push(safeText(val));
          } else if (typeof val === 'object') {
            // skip very large nested objects (keep depth small)
            collect(val, depth + 1);
          }
        }
      }
    };

    // Ensure items are included
    const items = parseItemsSafe(bon?.items);
    if (items && items.length) collect(items, 0);

    // Include other bon fields generically
    collect(bon, 0);

    return parts.join(' ').toLowerCase();
  };

    // Ensure Devis numbers are displayed with uppercase DEV prefix and Avoirs with AVO prefix
  const getDisplayNumero = (bon: any) => getBonNumeroDisplay(bon);

  // Compute mouvement (profit) and margin% for a bon EXACTLY comme dans BonFormModal :
  // FORMULE: profit = Σ ( (prix_unitaire - adjustedCost) * quantite )
  // adjustedCost = (variant.cout_revient || variant.prix_achat || item.cout_revient || item.prix_achat || product.cout_revient || product.prix_achat) × conversion_factor
  // margin% = profit / Σ( adjustedCost * quantite ) * 100
  const parseItemsSafe = (raw: any): any[] => {
    if (Array.isArray(raw)) return raw;
    if (typeof raw === 'string') { try { return JSON.parse(raw); } catch { return []; } }
    return [];
  };

  const resolveCostWithVariantUnit = (it: any): number => {
    const pid = it.product_id || it.produit_id;
    const prod = pid ? (products as any[]).find((p) => String(p.id) === String(pid)) : null;
    const isService =
      it?.est_service === true ||
      it?.est_service === 1 ||
      it?.est_service === '1' ||
      prod?.est_service === true ||
      prod?.est_service === 1 ||
      prod?.est_service === '1';
    if (isService) return 0;

    const toNum = (v: any): number => {
      if (v == null || v === '') return 0;
      const n = typeof v === 'number' ? v : Number(String(v).replace(',', '.'));
      return Number.isFinite(n) ? n : 0;
    };

    const resolveAverageSnapshotCost = (): number => {
      if (!pid || !(snapshotProducts as any[])?.length) return 0;
      const variantKey = String(it.variant_id || '');
      let weightedValue = 0;
      let totalQty = 0;

      for (const snap of snapshotProducts as any[]) {
        if (!snap?.snapshot_id) continue;
        if (String(snap.id) !== String(pid)) continue;
        if (String(snap.variant_id || '') !== variantKey) continue;

        const directAverage = toNum(snap.cout_revient_moyen_snapshot);
        if (directAverage > 0) return directAverage;

        const qty = toNum(snap.snapshot_commande_quantite);
        const cost = toNum(snap.snapshot_cout_revient ?? snap.cout_revient);
        if (!qty || !cost) continue;
        weightedValue += cost * qty;
        totalQty += qty;
      }

      return totalQty > 0 ? weightedValue / totalQty : 0;
    };

    if (it?.line_mode === 'detail') {
      return (
        toNum(it.cout_revient) ||
        toNum(it.cout_rev) ||
        toNum(it.cout) ||
        toNum(it.prix_achat) ||
        toNum(it.pa) ||
        toNum(it.prixA)
      );
    }

    // 1) Snapshot-level cost (priorité absolue: données historiques gelées)
    let baseCost = resolveAverageSnapshotCost();

    // 2) Variant-level cost
    if (!baseCost && it.variant_id && prod?.variants) {
      const v = (prod.variants as any[]).find((vr: any) => String(vr.id) === String(it.variant_id));
      if (v) {
        baseCost = toNum((v as any).cout_revient) || toNum((v as any).prix_achat);
      }
    }

    // 3) Item-level cost (from backend GET which fetches from products table = base unit value)
    if (!baseCost) {
      const itemCostCandidates = [
        it.cout_revient,
        it.cout_rev,
        it.cout,
        it.prix_achat,
        it.pa,
        it.prixA,
        it.product?.cout_revient,
        it.produit?.cout_revient,
        it.product?.prix_achat,
        it.produit?.prix_achat,
      ];
      for (const c of itemCostCandidates) {
        const n = toNum(c);
        if (n > 0) {
          baseCost = n;
          break;
        }
      }
    }

    // 4) Product-level cost
    if (!baseCost && prod) {
      const pAny: any = prod;
      baseCost =
        toNum(pAny.cout_revient) ||
        toNum(pAny.cr) ||
        toNum(pAny.cout) ||
        toNum(pAny.prix_achat);
    }

    if (!baseCost) return 0;

    // 5) Facteur de conversion unité : TOUJOURS appliquer quand un unit_id est sélectionné
    // car le cout_revient vient de la table products (valeur de base par unité),
    // jamais stocké par item — il faut donc multiplier par le facteur de conversion
    let convFactor = 1;
    if (it.unit_id && prod?.units) {
      const u = (prod.units as any[]).find((un: any) => String(un.id) === String(it.unit_id));
      if (u) {
        convFactor = unitCostFactor(u);
      } else if (it.conversion_factor) {
        const f = toNum(it.conversion_factor);
        if (f > 0) convFactor = f;
      }
    } else if (it.conversion_factor) {
      const f = toNum(it.conversion_factor);
      if (f > 0) convFactor = f;
    }

    return baseCost * convFactor;
  };
  const computeMouvementDetail = (bon: any): { profit: number; costBase: number; marginPct: number | null } => {
    const items = parseItemsSafe(bon?.items);
    let profit = 0; let costBase = 0;
    const type = bon?.type || currentTab;
    for (const it of items) {
      if (isProductNonCalcule(it, products as any[], type)) continue;
      const q = Number(it.quantite ?? it.qty ?? 0) || 0;
      if (!q) continue;
      const prixVente = Number(it.prix_unitaire ?? 0) || 0;
      const cost = resolveCostWithVariantUnit(it);
      const remiseUnitaire = Number(it.remise_montant || it.remise_valeur || 0) || 0;
      const remiseTotale = remiseUnitaire * q;
      profit += (prixVente - cost) * q - remiseTotale;
      costBase += cost * q;
    }
    const marginPct = costBase > 0 ? (profit / costBase) * 100 : null;
    return { profit, costBase, marginPct };
  };

  const parseMontantNumber = (value: any): number => {
    if (value == null || value === '') return 0;
    if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
    if (typeof value === 'string') {
      const cleaned = value.replace(/\s+/g, '').replace(',', '.');
      const parsed = parseFloat(cleaned);
      return Number.isFinite(parsed) ? parsed : 0;
    }
    return 0;
  };

  const formatNumber4 = (value: any): string => parseMontantNumber(value).toFixed(4);
  const formatNumber2 = (value: any): string => parseMontantNumber(value).toFixed(2);

  const getDisplayedUnitPrice = (item: any, type: string): number => {
    if (type === 'Commande') {
      return (
        parseMontantNumber(item.prix_unitaire) ||
        parseMontantNumber(item.prix_achat) ||
        parseMontantNumber(item.prix)
      );
    }

    return (
      parseMontantNumber(item.prix_unitaire) ||
      parseMontantNumber(item.prix_achat) ||
      parseMontantNumber(item.prixVente ?? item.prix)
    );
  };

  const computeDisplayedLineTotal = (item: any, type: string): number => {
    const quantity = parseMontantNumber(item.quantite ?? item.qty ?? item.qte);
    const unitPrice = getDisplayedUnitPrice(item, type);

    if (quantity > 0 && unitPrice > 0) {
      return quantity * unitPrice;
    }

    return parseMontantNumber(item.total ?? item.montant_ligne ?? item.montantLigne);
  };

  // Calcule le montant total d'un bon (aligné avec BonFormModal + tolérant aux données backend hétérogènes)
  const computeMontantTotal = (bon: any): number => {
    if ((bon?.type || currentTab) === 'Ecommerce') return Number(bon?.montant_total) || 0;
    const items = parseItemsSafe(bon?.items);
    if (!items.length) return Number(bon?.montant_total) || 0; // fallback direct
    const type = bon?.type || currentTab;

    let total = 0;
    for (const item of items) {
      total += computeDisplayedLineTotal(item, type);
    }

    // Si total calculé = 0 mais backend fournit montant_total non nul, utiliser celui-ci
    if (total === 0) {
      const backendTotal = parseMontantNumber(bon?.montant_total);
      if (backendTotal > 0) return backendTotal;
    }
    return total;
  };

  const getComptantPaymentRows = (payments: any[]): any[] => {
    return (Array.isArray(payments) ? payments : [])
      .filter((payment: any) => {
        const statut = String(payment?.statut || '').trim().toLowerCase();
        return parseMontantNumber(payment?.montant) > 0 && !statut.startsWith('annul');
      })
      .sort((a: any, b: any) => {
        const dateA = new Date(a?.date_paiement || a?.created_at || 0).getTime();
        const dateB = new Date(b?.date_paiement || b?.created_at || 0).getTime();
        if (dateA !== dateB) return dateA - dateB;
        return Number(a?.id || 0) - Number(b?.id || 0);
      });
  };

  const getComptantPaidAmount = (bon: any, payments?: any[]): number => {
    const paymentRows = getComptantPaymentRows(payments || []);
    if (paymentRows.length) {
      return paymentRows.reduce((sum, payment: any) => sum + parseMontantNumber(payment?.montant), 0);
    }

    const explicitPaid = parseMontantNumber(bon?.montant_paye);
    if (explicitPaid > 0) return explicitPaid;

    return Math.max(0, computeMontantTotal(bon) - parseMontantNumber(bon?.reste));
  };

  // Calcule le poids total d'un bon = somme (quantite * kg_unitaire)
  const computeTotalPoids = (bon: any): number => {
    const items = parseItemsSafe(bon?.items);
    let total = 0;
    for (const it of items) {
      const q = Number(it.quantite ?? it.qty ?? 0) || 0;
      if (!q) continue;
      let kgUnit = Number(it.kg ?? it.kg_value ?? 0);
      if (!kgUnit) {
        const pid = it.product_id || it.produit_id;
        const prod = (products as any[]).find(p => String(p.id) === String(pid));
        kgUnit = Number(prod?.kg ?? 0) || 0;
      }
  // Ancien fallback supprimé: si le poids n'est pas défini ou vaut 0, on considère désormais 0 (pas 1)
      total += kgUnit * q;
    }
    return total;
  };

  const isBonComptantNonPaye = (bon: any): boolean => {
    const statut = String(bon?.statut || '').trim().toLowerCase();
    if (statut === 'avoir') return false;
    return (bon as any)?.non_paye === true || Number((bon as any)?.non_paye ?? 0) === 1;
  };

  // Handle sorting
  const handleSort = (field: 'numero' | 'date' | 'contact' | 'montant') => {
    if (sortField === field) {
      setSortDirection(sortDirection === 'asc' ? 'desc' : 'asc');
    } else {
      setSortField(field);
      setSortDirection(field === 'numero' ? 'desc' : 'asc');
    }
  };

  // On ne filtre plus par bon.type car la requête est déjà segmentée par onglet,
  // et certains endpoints ne renvoyaient pas `type`.
  // Garder les bons dans leur onglet selon leur état de paiement, même annulés.
  const sortedBons = useMemo(() => {
    if (isUnpaidComptantTab || isUnpaidChargeTab) {
      return bons.filter(isBonComptantNonPaye);
    }
    return bons;
    // First filter - search across all bon attributes and nested item values
    const filtered = bons.filter(bon => {
      const term = (searchTerm || '').trim().toLowerCase();
      const searchText = flattenBonForSearch(bon);

      // Also compare normalized phone digits (last 9 digits) so +2126... and 06... match
      const normalizePhoneLocal = (s: string) => {
        if (!s) return '';
        const digits = s.replace(/\D+/g, '');
        return digits.length > 9 ? digits.slice(-9) : digits;
      };

      const termDigits = normalizePhoneLocal(term);

      const matchesSearch = !term || (
        searchText.includes(term) ||
        (termDigits && searchText.includes(termDigits))
      );

      const matchesStatus = !statusFilter || statusFilter.length === 0 ? true : (bon.statut && statusFilter.includes(String(bon.statut)));

      const matchesPaymentState = currentTab === 'ComptantNonPaye'
        ? isBonComptantNonPaye(bon)
        : currentTab === 'Comptant'
          ? !isBonComptantNonPaye(bon)
          : currentTab === 'VendreFournisseur'
            ? (bon.vendre_au_fournisseur === 1 || bon.vendre_au_fournisseur === true || String(bon.vendre_au_fournisseur) === '1')
            : currentTab === 'AvoirVendreFournisseur'
              ? (bon.vendre_au_fournisseur === 1 || bon.vendre_au_fournisseur === true || String(bon.vendre_au_fournisseur) === '1')
            : currentTab === 'Sortie'
              ? (bon.vendre_au_fournisseur !== 1 && bon.vendre_au_fournisseur !== true && String(bon.vendre_au_fournisseur) !== '1')
              : currentTab === 'Avoir'
                ? (bon.vendre_au_fournisseur !== 1 && bon.vendre_au_fournisseur !== true && String(bon.vendre_au_fournisseur) !== '1')
              : true;

      return matchesSearch && matchesStatus && matchesPaymentState;
    });

    // Then sort
    if (!sortField) return filtered;

    return [...filtered].sort((a, b) => {
      let aValue: any;
      let bValue: any;

      switch (sortField) {
        case 'numero':
          aValue = getDisplayNumero(a).toLowerCase();
          bValue = getDisplayNumero(b).toLowerCase();
          break;
        case 'date':
          aValue = new Date(a.created_at || a.date_creation || 0).getTime();
          bValue = new Date(b.created_at || b.date_creation || 0).getTime();
          break;
        case 'contact':
          aValue = (effectiveCurrentTab === 'Vehicule' ? (a.vehicule_nom || '') : getContactName(a)).toLowerCase();
          bValue = (effectiveCurrentTab === 'Vehicule' ? (b.vehicule_nom || '') : getContactName(b)).toLowerCase();
          break;
        case 'montant':
          aValue = computeMontantTotal(a);
          bValue = computeMontantTotal(b);
          break;
        default:
          return 0;
      }

      if (aValue < bValue) return sortDirection === 'asc' ? -1 : 1;
      if (aValue > bValue) return sortDirection === 'asc' ? 1 : -1;
      return 0;
    });
  }, [bons, currentTab, isUnpaidComptantTab, isUnpaidChargeTab]);

  // Pagination
  const totalItems = bonsPagination?.total ?? sortedBons.length;
  const totalPages = bonsPagination?.totalPages ?? Math.ceil(totalItems / itemsPerPage);
  useEffect(() => {
    if (isUnpaidComptantTab && bonsPagination && currentPage > Math.max(1, totalPages)) {
      setCurrentPage(Math.max(1, totalPages));
    }
  }, [bonsPagination, currentPage, isUnpaidComptantTab, totalPages]);
  const startIndex = (currentPage - 1) * itemsPerPage;
  const endIndex = startIndex + itemsPerPage;
  const paginatedBons = sortedBons;
  useEffect(() => {
    setPrintOverrides(previous => {
      const next = { ...previous };
      let changed = false;
      for (const bon of paginatedBons) {
        const id = Number(bon.id);
        if (id in next && next[id] === (bon.imprime === true || Number(bon.imprime) === 1)) {
          delete next[id];
          changed = true;
        }
      }
      return changed ? next : previous;
    });
    setBatchPrintBons(previous => {
      let changed = false;
      const next = new Map(previous);
      for (const bon of paginatedBons) {
        const id = Number(bon.id);
        if (next.has(id) && next.get(id) !== bon) { next.set(id, bon); changed = true; }
      }
      return changed ? next : previous;
    });
  }, [paginatedBons]);
  const allVisibleBonsSelected = paginatedBons.length > 0 && paginatedBons.every(bon => batchPrintBons.has(Number(bon.id)));
  const someVisibleBonsSelected = paginatedBons.some(bon => batchPrintBons.has(Number(bon.id)));
  const togglePrintSelection = (bon: any, checked: boolean) => {
    setBatchPrintBons(previous => {
      const next = new Map(previous);
      if (checked) next.set(Number(bon.id), bon); else next.delete(Number(bon.id));
      return next;
    });
  };

  const getCurrentListState = useCallback(() => {
    const container = document.querySelector('.responsive-table-container') as HTMLElement | null;
    return {
      tab: currentTab,
      currentPage,
      itemsPerPage,
      searchInput,
      searchTerm,
      statusFilter,
      unassignedVehicleOnly,
      sortField,
      sortDirection,
      windowScrollX: window.scrollX,
      windowScrollY: window.scrollY,
      tableScrollTop: container?.scrollTop ?? 0,
      tableScrollLeft: container?.scrollLeft ?? 0,
    };
  }, [currentPage, currentTab, itemsPerPage, searchInput, searchTerm, sortDirection, sortField, statusFilter, unassignedVehicleOnly]);

  const refreshFirstBonsPageAfterCreate = useCallback(() => {
    if (isUnpaidComptantTab || isUnpaidChargeTab) {
      pendingListRestoreRef.current = getCurrentListState();
      void refetchBons().finally(() => {
        window.setTimeout(() => {
          const restore = pendingListRestoreRef.current;
          if (!restore) return;
          pendingListRestoreRef.current = null;
          const container = document.querySelector('.responsive-table-container') as HTMLElement | null;
          if (container) {
            container.scrollTop = readPositiveInteger(restore.tableScrollTop, 0);
            container.scrollLeft = readPositiveInteger(restore.tableScrollLeft, 0);
          }
          window.scrollTo({
            top: readPositiveInteger(restore.windowScrollY, 0),
            left: readPositiveInteger(restore.windowScrollX, 0),
            behavior: 'auto',
          });
        }, 0);
      });
      safeRefetchProducts();
      return;
    }

    if (currentPage === 1) {
      void refetchBons();
    } else {
      setCurrentPage(1);
    }

    safeRefetchProducts();
  }, [currentPage, currentTab, getCurrentListState, refetchBons, safeRefetchProducts, isUnpaidComptantTab, isUnpaidChargeTab]);

  const refreshBonsPageKeepingPosition = useCallback(() => {
    pendingListRestoreRef.current = getCurrentListState();
    void refetchBons().finally(() => {
      window.setTimeout(() => {
        const restore = pendingListRestoreRef.current;
        if (!restore) return;
        pendingListRestoreRef.current = null;
        const container = document.querySelector('.responsive-table-container') as HTMLElement | null;
        if (container) {
          container.scrollTop = readPositiveInteger(restore.tableScrollTop, 0);
          container.scrollLeft = readPositiveInteger(restore.tableScrollLeft, 0);
        }
        window.scrollTo({
          top: readPositiveInteger(restore.windowScrollY, 0),
          left: readPositiveInteger(restore.windowScrollX, 0),
          behavior: 'auto',
        });
      }, 0);
    });
    safeRefetchProducts();
  }, [getCurrentListState, refetchBons, safeRefetchProducts]);

  // Fetch linked info for the visible bons
  const paginatedBonsIdsKey = useMemo(
    () => paginatedBons
      .map((bon: any) => Number(bon?.id))
      .filter((id: number) => Number.isFinite(id) && id > 0)
      .join(','),
    [paginatedBons]
  );

  useEffect(() => {
    const restore = pendingListRestoreRef.current;
    if (!restore || bonsLoading) return;

    pendingListRestoreRef.current = null;
    window.setTimeout(() => {
      const container = document.querySelector('.responsive-table-container') as HTMLElement | null;
      if (container) {
        container.scrollTop = readPositiveInteger(restore.tableScrollTop, 0);
        container.scrollLeft = readPositiveInteger(restore.tableScrollLeft, 0);
      }

      window.scrollTo({
        top: readPositiveInteger(restore.windowScrollY, 0),
        left: readPositiveInteger(restore.windowScrollX, 0),
        behavior: 'auto',
      });
    }, 0);
  }, [bonsLoading, paginatedBonsIdsKey]);

  useEffect(() => {
    let cancelled = false;
    const ids = paginatedBonsIdsKey
      ? paginatedBonsIdsKey.split(',').map((s) => Number(s)).filter((n) => Number.isFinite(n) && n > 0)
      : [];

    if (ids.length === 0) {
      setBonLinksMap((prev) => (Object.keys(prev).length === 0 ? prev : {}));
      return;
    }

    getBonLinksBatch({ type: effectiveCurrentTab, ids })
      .unwrap()
      .then((data) => {
        if (!cancelled) setBonLinksMap(data || {});
      })
      .catch((error) => {
        console.error('Erreur lors du chargement des liens de duplication:', error);
        if (!cancelled) setBonLinksMap({});
      });

    return () => {
      cancelled = true;
    };
  }, [effectiveCurrentTab, getBonLinksBatch, paginatedBonsIdsKey]);

  // showAuditCols already declared earlier; reuse it

  // Audit meta: created_by_name and updated_by_name per bon id, by type->table mapping
  const tableForType = (t: string) => {
    switch (t) {
      case 'Commande': return 'bons_commande';
      case 'Sortie': return 'bons_sortie';
      case 'Comptant': return 'bons_comptant';
      case 'Charge': return 'bons_charge';
      case 'AvoirCharge': return 'avoirs_charge';
      case 'Devis': return 'devis';
      case 'Avoir': return 'avoirs_client';
      case 'AvoirFournisseur': return 'avoirs_fournisseur';
      case 'AvoirComptant': return 'avoirs_comptant';
      case 'AvoirEcommerce': return 'avoirs_ecommerce';
      case 'Ecommerce': return 'ecommerce_orders';
      case 'Vehicule': return 'bons_vehicule';
      default: return '';
    }
  };
  const [auditMeta, setAuditMeta] = useState<Record<string, { created_by_name: string|null; updated_by_name: string|null }>>({});
  const { token } = useAuth();
  const apiBaseUrl = (import.meta as any)?.env?.VITE_API_BASE_URL || '';
  const fetchComptantPaymentHistoryForPrint = async (bon: any): Promise<any[]> => {
    const isUnpaid = bon?.type === 'Comptant'
      && (Number(bon?.reste || 0) > 0 || bon?.non_paye === true || Number(bon?.non_paye ?? 0) === 1);
    if (!isUnpaid || !bon?.id) return [];

    try {
      const res = await fetch(`/api/comptant/${bon.id}/paiements`, {
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      });
      if (!res.ok) return [];
      const data = await res.json().catch(() => []);
      return Array.isArray(data) ? data : [];
    } catch {
      return [];
    }
  };
  // Helper: envoyer WhatsApp pour un bon depuis la liste
  // (imports moved to top of file)
  const resolveBonPhone = (bon: any): string | null => {
    const type = normalizeBonTab((bon?.type || currentTab) as BonTabKey);
    const phoneFromRow = bon?.phone ? String(bon.phone) : null;

    // E-commerce n'est pas toujours lie a un contact backoffice: garder son telephone commande.
    if (type === 'Ecommerce' || type === 'AvoirEcommerce') {
      if ((bon as any)?.customer_phone) return String((bon as any).customer_phone);
      return phoneFromRow;
    }

    if (type === 'AvoirComptant' || type === 'Vehicule') {
      return phoneFromRow;
    }

    // Pour les bons lies a contacts, le telephone doit venir du client/fournisseur.
    const isVendreFournisseur =
      bon?.vendre_au_fournisseur === 1 ||
      bon?.vendre_au_fournisseur === true ||
      String(bon?.vendre_au_fournisseur) === '1';

    if (['Commande','AvoirFournisseur'].includes(type) || (['Sortie','Avoir'].includes(type) && isVendreFournisseur)) {
      const fournisseurId = bon?.fournisseur_id ?? bon?.contact_id;
      if (fournisseurId && suppliers.length > 0) {
        const supplier = suppliers.find((s: any) => String(s.id) === String(fournisseurId));
        return supplier?.telephone ? String(supplier.telephone) : null;
      }
      return phoneFromRow;
    }

    const clientId = bon?.client_id ?? bon?.contact_id;
    if (['Sortie','Comptant','Charge','AvoirCharge','Avoir','Devis'].includes(type)) {
      if (clientId && clients.length > 0) {
        const client = clients.find((c: any) => String(c.id) === String(clientId));
        return client?.telephone ? String(client.telephone) : null;
      }
      return phoneFromRow;
    }

    // Les bons sans contact backoffice gardent leur telephone propre.
    return phoneFromRow;
  };

  const handleSendWhatsAppFromRow = async (bon: any, skipConfirmation = false) => {
    // Debug helper to surface the media URL in case of error (needs outer scope for catch)
    let debugMediaUrl: string | null = null;
    try {
      const bonKey = bon?.id != null ? String(bon.id) : '__unknown__';
      setSendingWhatsAppId(bonKey);

      const toPhone = resolveBonPhone(bon);
      if (!toPhone) {
        if (!skipConfirmation) showError("Numéro de téléphone introuvable pour ce bon.");
        return;
      }

      const parseItems = (rawItems: any) => {
        if (Array.isArray(rawItems)) return rawItems;
        if (typeof rawItems === 'string') {
          try {
            const parsed = JSON.parse(rawItems);
            return Array.isArray(parsed) ? parsed : [];
          } catch {
            return [];
          }
        }
        return [];
      };

      const bonItems = parseItems(bon.items);
      const defaultLines = [
        `Bonjour ${getContactName(bon) || ''}`,
        `Type: ${getBonTypeLabel(bon, bon.type || effectiveCurrentTab)}`,
        `Numéro: ${getDisplayNumero(bon)}`,
        `Montant: ${formatNumber2(computeMontantTotal(bon))} DH`,
        (bon.created_at || bon.date_creation) ? `Date: ${formatDateTimeWithHour(bon.created_at || bon.date_creation)}` : '',
        bon.adresse_livraison ? `Adresse: ${bon.adresse_livraison}` : '',
        bon.lieu_chargement ? `Lieu de chargement: ${bon.lieu_chargement}` : '',
        bon.observations ? `Note: ${bon.observations}` : '',
        bonItems.length
          ? 'Articles:\n' + bonItems.map((it: any) => {
              const unit = it.prix_unitaire || it.prix || 0;
              return `  - ${it.nom || it.name || it.designation || ''} x${formatNumber2(it.quantite || it.qty || 1)} @ ${formatNumber2(unit)} DH`;
            }).join('\n')
          : '',
        'Merci.'
      ].filter(Boolean);
      const initialMessage = defaultLines.join('\n');

      let editedMessage = initialMessage;
      let selectedCompany: 'DIAMOND' | 'MPC' = 'DIAMOND';
      let selectedUsePromo: boolean = false;
      let selectedDesignationLang: DesignationLang = 'fr';

      // 1) Popup de prévisualisation/édition du message (sauf si skipConfirmation)
      if (!skipConfirmation) {
        const Swal = (await import('sweetalert2')).default;
        
        const result = await Swal.fire({
          title: 'Message WhatsApp',
          html: `
            <div style="text-align:left;font-size:13px;margin-bottom:12px">
              <div style="margin-bottom:6px">Téléphone: <b>${toPhone}</b></div>
              <div style="margin-bottom:8px">
                <label style="font-weight:600;display:block;margin-bottom:4px">Choisir l'en-tête:</label>
                <select id="company-select" class="swal2-input" style="width:100%;padding:8px;font-size:14px">
                  <option value="DIAMOND">DIAMOND BOUKIR</option>
                  <option value="MPC">MPC</option>
                </select>
              </div>
              <div style="margin-bottom:8px">
                <label style="font-weight:600;display:block;margin-bottom:4px">Langue désignation:</label>
                <select id="designation-lang-select" class="swal2-input" style="width:100%;padding:8px;font-size:14px">
                  ${DESIGNATION_LANG_OPTIONS.map((opt) => `<option value="${opt.value}">${opt.label}</option>`).join('')}
                </select>
              </div>
              <div style="margin-top:6px;display:flex;align-items:center;gap:8px">
                <input type="checkbox" id="use-promo-checkbox" />
                <label for="use-promo-checkbox" style="cursor:pointer">Utiliser promo (afficher prix original et %)</label>
              </div>
            </div>
          `,
          input: 'textarea',
          inputValue: initialMessage,
          inputAttributes: { 'aria-label': 'Message WhatsApp' },
          showCancelButton: true,
          confirmButtonText: 'Envoyer WhatsApp',
          cancelButtonText: 'Annuler',
          heightAuto: false,
          customClass: { popup: 'swal2-show' },
          preConfirm: (val) => {
            const companySelect = document.getElementById('company-select') as HTMLSelectElement;
            const usePromoCheckbox = document.getElementById('use-promo-checkbox') as HTMLInputElement;
            const langSelect = document.getElementById('designation-lang-select') as HTMLSelectElement;
            return {
              message: typeof val === 'string' ? val : initialMessage,
              company: (companySelect?.value || 'DIAMOND') as 'DIAMOND' | 'MPC',
              usePromo: !!usePromoCheckbox?.checked,
              designationLang: (langSelect?.value || 'fr') as DesignationLang
            };
          }
        });
        if (!result.isConfirmed) return; // annulé
        editedMessage = (result.value as any)?.message || initialMessage;
        selectedCompany = (result.value as any)?.company || 'DIAMOND';
        selectedUsePromo = (result.value as any)?.usePromo === true;
        selectedDesignationLang = ((result.value as any)?.designationLang || 'fr') as DesignationLang;
      }

      // 2) Générer le PDF et envoyer
      const type = bon?.type || currentTab;
      let resolvedClient: any;
      let resolvedSupplier: any;
      if (['Sortie', 'Comptant', 'Charge', 'AvoirCharge', 'Avoir', 'AvoirComptant', 'Devis'].includes(type)) {
        const clientId = bon?.client_id ?? bon?.contact_id;
        if (clientId && clients.length > 0) {
          resolvedClient = clients.find((c: any) => String(c.id) === String(clientId));
        }
      }
      if (['Commande', 'AvoirFournisseur'].includes(type)) {
        const fournisseurId = bon?.fournisseur_id ?? bon?.contact_id;
        if (fournisseurId && suppliers.length > 0) {
          resolvedSupplier = suppliers.find((s: any) => String(s.id) === String(fournisseurId));
        }
      }
      const printPaymentHistory = await fetchComptantPaymentHistoryForPrint(bon);

      const pdfElement = (
        <BonPrintTemplate
          bon={bon}
          client={resolvedClient}
          fournisseur={resolvedSupplier}
          products={products as any}
          size="A4"
          companyType={selectedCompany}
          usePromo={selectedUsePromo}
          paymentHistory={printPaymentHistory}
          designationLang={selectedDesignationLang}
          showDesignationLangSelect={false}
        />
      );

      const pdfBlob = await generatePDFBlobFromElement(pdfElement);
      const numero = getDisplayNumero(bon) || `bon-${bon?.id || 'document'}`;
      const safeNumero = numero.replace(/[^a-zA-Z0-9_-]/g, '_') || `bon_${Date.now()}`;
      const fileName = `${safeNumero}.pdf`;

      const uploadResult = await uploadBonPdf(pdfBlob, fileName, {
        token: token || undefined,
        bonId: bon?.id,
        bonType: type,
      });

      const baseForUrl = apiBaseUrl || window.location.origin;
      const mediaUrl = uploadResult.absoluteUrl || `${baseForUrl.replace(/\/$/, '')}${uploadResult.url.startsWith('/') ? '' : '/'}${uploadResult.url}`;
      // Store for error visibility
      debugMediaUrl = mediaUrl;
      console.debug('[WhatsApp] Media URL prepared:', debugMediaUrl, uploadResult);

      // Utiliser la route /whatsapp/bon pour tous les types (envoie le PDF en pièce jointe)
      const numeroDisplay = getDisplayNumero(bon) || 'N/A';
      const montantDisplay = formatNumber2(computeMontantTotal(bon));
      
      try {
        const resp = await fetch('/api/notifications/whatsapp/bon', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {})
          },
          body: JSON.stringify({
            to: toPhone,
            pdfUrl: debugMediaUrl, // URL absolue générée et uploadée
            numero: numeroDisplay,
            total: montantDisplay,
            devise: 'DH'
          })
        });
        const data = await resp.json().catch(() => ({}));
        if (resp.ok && data.ok) {
          if (!skipConfirmation) {
            const Swal = (await import('sweetalert2')).default;
            const sentMessage = `${editedMessage}\nPDF: ${debugMediaUrl}`;
            await Swal.fire({
              title: 'WhatsApp (PDF) envoyé',
              html: `<div style="text-align:left;font-size:13px;margin-bottom:12px">Message envoyé à: <b>${toPhone}</b></div>
                     <textarea readonly style="width:100%;min-height:200px;padding:8px;border:1px solid #ddd;border-radius:4px;font-size:12px;font-family:monospace;resize:vertical">${sentMessage}</textarea>`,
              icon: 'success',
              confirmButtonText: 'OK',
              heightAuto: false,
              customClass: { popup: 'swal2-show' }
            });
          }
        } else {
          const msg = data?.message || data?.error || `Échec WhatsApp (${resp.status})`;
          if (!skipConfirmation) showError(msg);
          console.warn('[WhatsApp] Envoi PDF échoué', { toPhone, debugMediaUrl, data });
        }
      } catch (e: any) {
        if (!skipConfirmation) showError(e?.message || 'Erreur envoi PDF WhatsApp');
        console.error('[WhatsApp] Exception envoi PDF', e);
      }
    } catch (err: any) {
      const msg = err?.data?.message || err?.message || 'Erreur lors de l\'envoi WhatsApp';
      // Surface the media URL if available
      if (!skipConfirmation) {
        showError(`${msg}\nLien média: ${typeof debugMediaUrl === 'string' && debugMediaUrl ? debugMediaUrl : 'N/A'}`);
      }
      console.error('[WhatsApp] Exception lors de l\'envoi. URL:', debugMediaUrl, err);
    } finally {
      setSendingWhatsAppId(null);
    }
  };
  useEffect(() => {
    if (!showAuditCols) {
      setAuditMeta({});
      return;
    }

    const table = tableForType(effectiveCurrentTab);
    if (!table || !paginatedBonsIdsKey) {
      setAuditMeta({});
      return;
    }

    setAuditMeta({});
    const controller = new AbortController();
    const params = new URLSearchParams({
      table,
      ids: paginatedBonsIdsKey,
    });
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;

    fetch(`/api/audit/meta?${params.toString()}`, {
      signal: controller.signal,
      headers,
    })
      .then(async (response) => {
        if (response.ok) return response.json();
        const message = await response.text();
        throw new Error(message || `Erreur audit (${response.status})`);
      })
      .then((data) => setAuditMeta(data || {}))
      .catch((error) => {
        if (error?.name === 'AbortError') return;
        console.error('Erreur lors du chargement des créateurs des bons:', error);
        setAuditMeta({});
      });

    return () => controller.abort();
  }, [effectiveCurrentTab, paginatedBonsIdsKey, token, showAuditCols]);

  // Handle click outside to close menu
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (!openMenuBonId) return;
      const target = event.target as Node;
      if (menuAnchorEl && menuAnchorEl.contains(target)) return;
      if (menuRef.current && menuRef.current.contains(target)) return;
        setOpenMenuBonId(null);
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [openMenuBonId, menuAnchorEl]);

  // Keep dropdown position synced (scroll/resize)
  useEffect(() => {
    if (!openMenuBonId || !menuAnchorEl) return;

    const update = () => {
      const rect = menuAnchorEl.getBoundingClientRect();
      // Position to the bottom-right of the anchor; the menu itself will translateX(-100%)
      setMenuPosition({ top: rect.bottom + 6, left: rect.right });
    };

    update();
    const onMove = () => update();
    window.addEventListener('resize', onMove);
    // capture=true so it reacts to scroll on any container
    window.addEventListener('scroll', onMove, true);
    return () => {
      window.removeEventListener('resize', onMove);
      window.removeEventListener('scroll', onMove, true);
    };
  }, [openMenuBonId, menuAnchorEl]);

  // Add table mouse events for column resizing
  useEffect(() => {
    const table = document.querySelector('.responsive-table') as HTMLTableElement;
    if (table) {
      table.addEventListener('mousemove', onMouseMove);
      table.addEventListener('mousedown', onMouseDown);
      return () => {
        table.removeEventListener('mousemove', onMouseMove);
        table.removeEventListener('mousedown', onMouseDown);
      };
    }
  }, [onMouseMove, onMouseDown]);

  // Réinitialiser la page quand on change d'onglet ou de recherche
  useEffect(() => {
    if (!didRunFilterResetRef.current) {
      didRunFilterResetRef.current = true;
      return;
    }
    setCurrentPage(1);
  }, [currentTab, searchTerm, statusFilter, sortField, sortDirection]);

  useEffect(() => {
    if (!selectedComptantForPayments?.id) return;
    const refreshed = (bons as any[]).find((bon: any) => Number(bon.id) === Number(selectedComptantForPayments.id));
    if (refreshed) {
      setSelectedComptantForPayments(refreshed);
    }
  }, [bons, selectedComptantForPayments?.id]);

  // Tabs configuration
  const tabs = useMemo(() => {
    // Compte commercial : uniquement ses bons commerciaux, ses avoirs et ses charges.
    if (isCommercialUser) return COMMERCIAL_TABS;
    const commercialTabs = Object.entries(COMMERCIAL_DOCUMENT_TABS).map(([key, value]) => ({ key, label: value.label }));
    const base = [
      { key: 'Commande', label: 'Bon de Commande' },
      { key: 'Sortie', label: 'Bon de Sortie' },
      ...(isPdg ? [{ key: 'Commercial', label: 'Bon commercial' }] : []),
      { key: 'VendreFournisseur', label: 'Vendre fournisseur' },
      { key: 'Comptant', label: 'Bon Comptant' },
      { key: 'ComptantNonPaye', label: 'Bon Comptant non payé' },
      ...commercialTabs.filter(tab => tab.key.startsWith('Comptant')),
      { key: 'Charge', label: 'Bon Charge' },
      { key: 'ChargeNonPaye', label: 'Charges non payées' },
      { key: 'AvoirCharge', label: 'Avoir Charge' },
      ...commercialTabs.filter(tab => tab.key.startsWith('Charge') || tab.key === 'AvoirChargeCommercial'),
      { key: 'Vehicule', label: 'Bon Véhicule' },
      { key: 'Avoir', label: 'Avoir Client' },
      { key: 'AvoirVendreFournisseur', label: 'Avoir vendre fournisseur' },
      { key: 'AvoirComptant', label: 'Avoir Comptant' },
      ...commercialTabs.filter(tab => tab.key === 'AvoirCommercial' || tab.key === 'AvoirComptantCommercial'),
      { key: 'AvoirFournisseur', label: 'Avoir Fournisseur' },
      { key: 'AvoirEcommerce', label: 'Avoir Ecommerce' },
      { key: 'Ecommerce', label: 'Bon Ecommerce' },
      { key: 'Devis', label: 'Devis' }
    ];

    // ChefChauffeur: allow ecommerce tabs, but no Devis, and hide Commande
    if (isChefChauffeur) {
      return base.filter((t) => t.key !== 'Devis' && t.key !== 'Commande');
    }

    // Non-PDG or hidden setting: hide ecommerce tabs
    if (!canSeeEcommerce) {
      return base.filter((t) => t.key !== 'Ecommerce' && t.key !== 'AvoirEcommerce');
    }

    return base;
  }, [canSeeEcommerce, isChefChauffeur, isPdg, isCommercialUser]);

  const tabWords = normalizeHumanName(tabSearch).split(/[\s-]+/).filter(Boolean);
  const visibleTabs = tabs.filter(({ label }) =>
    tabWords.every(word => normalizeHumanName(label).includes(word))
  );
  const selectBonTab = (key: BonTabKey) => {
    setTabSearch('');
    changeCurrentTab(key);
  };

  useEffect(() => {
    const nav = tabsNavRef.current;
    if (!nav) return;
    if (tabSearch) {
      nav.scrollLeft = 0;
      return;
    }
    const active = nav.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (active) {
      const offset = active.getBoundingClientRect().left - nav.getBoundingClientRect().left;
      if (offset < 0 || offset + active.offsetWidth > nav.clientWidth) {
        nav.scrollLeft += offset - (nav.clientWidth - active.offsetWidth) / 2;
      }
    }
  }, [tabSearch, currentTab]);

  const toMySQLDateTime = (d: Date = new Date()) => d.toISOString().slice(0, 19).replace('T', ' ');

  const openComptantPaymentsModal = (bon: any) => {
    setSelectedComptantForPayments(bon);
    setNewComptantPaymentAmount('');
    setNewComptantPaymentDate(getCurrentDateTimeInput());
    setNewComptantPaymentNote('');
    setNewComptantPaymentMode('');
    setIsComptantPaymentsModalOpen(true);
  };

  const closeComptantPaymentsModal = () => {
    setIsComptantPaymentsModalOpen(false);
    setSelectedComptantForPayments(null);
    setNewComptantPaymentAmount('');
    setNewComptantPaymentDate('');
    setNewComptantPaymentNote('');
    setNewComptantPaymentMode('');
  };

  const applyUpdatedComptantBonPaymentState = useCallback((bonPatch: any) => {
    if (!bonPatch?.id) return;
    const patch = {
      montant_paye: Number(bonPatch.montant_paye || 0),
      reste: Number(bonPatch.reste || 0),
      non_paye: Number(bonPatch.non_paye || 0),
    };

    setSelectedComptantForPayments((prev: any) =>
      prev && Number(prev.id) === Number(bonPatch.id) ? { ...prev, ...patch } : prev
    );
    setSelectedBonForPrint((prev: any) =>
      prev && Number(prev.id) === Number(bonPatch.id) && String(prev.type || effectiveCurrentTab) === 'Comptant'
        ? { ...prev, ...patch }
        : prev
    );
    setSelectedBonForPDFPrint((prev: any) =>
      prev && Number(prev.id) === Number(bonPatch.id) && String(prev.type || effectiveCurrentTab) === 'Comptant'
        ? { ...prev, ...patch }
        : prev
    );
    dispatch(
      bonsApi.util.updateQueryData(
        'getBonsByTypePaged',
        {
          type: currentTab,
          page: currentPage,
          limit: itemsPerPage,
          search: searchTerm || undefined,
          status: backendStatus,
          sortBy: backendSortBy,
          sortDir: sortDirection,
          paymentState: backendPaymentState,
          bonOrigin: backendBonOrigin,
        },
        (draft: any) => {
          const row = draft?.data?.find((bon: any) => Number(bon.id) === Number(bonPatch.id));
          if (row) Object.assign(row, patch);
        }
      )
    );
  }, [
    backendPaymentState,
    backendBonOrigin,
    backendSortBy,
    backendStatus,
    currentPage,
    currentTab,
    dispatch,
    effectiveCurrentTab,
    itemsPerPage,
    searchTerm,
    sortDirection,
  ]);

  const handleCreateComptantPayment = async () => {
    try {
      if (!selectedComptantForPayments?.id) return;
      const montant = Number(String(newComptantPaymentAmount || '').replace(',', '.'));
      if (!(montant > 0)) {
        showError('Montant de paiement invalide.');
        return;
      }
      const paymentRows = getComptantPaymentRows(comptantPayments as any[]);
      const montantTotal = computeMontantTotal(selectedComptantForPayments);
      const dejaPaye = getComptantPaidAmount(selectedComptantForPayments, paymentRows);
      const resteDisponible = Math.max(0, Number((montantTotal - dejaPaye).toFixed(2)));
      if (montant > resteDisponible + 0.000001) {
        showError(`Le paiement depasse le reste (${formatNumber4(resteDisponible)} DH).`);
        return;
      }
      if (montant < resteDisponible - 0.000001) {
        showError(`Le paiement doit etre egal au reste (${formatNumber4(resteDisponible)} DH).`);
        return;
      }
      if (!newComptantPaymentMode) {
        showError('Veuillez choisir un mode de paiement.');
        return;
      }
      if (!newComptantPaymentDate) {
        showError('Date de paiement requise.');
        return;
      }

      const result = await createComptantPayment({
        id: selectedComptantForPayments.id,
        montant,
        date_paiement: formatDateInputToMySQL(newComptantPaymentDate),
        note: newComptantPaymentNote || null,
        mode_paiement: newComptantPaymentMode,
        created_by: currentUser?.id,
      }).unwrap();
      applyUpdatedComptantBonPaymentState((result as any)?.bon);
      void refetchBons();

      setNewComptantPaymentAmount('');
      setNewComptantPaymentNote('');
      setNewComptantPaymentMode('');
      setNewComptantPaymentDate(getCurrentDateTimeInput());
      const updatedBon = (result as any)?.bon;
      if (updatedBon && Number(updatedBon.non_paye) === 0 && Number(updatedBon.reste) === 0) {
        togglePrintSelection(selectedComptantForPayments, false);
        closeComptantPaymentsModal();
        showSuccess('Paiement enregistré. Le bon est dans Comptant payé.');
      } else if (updatedBon && Number(updatedBon.reste) === 0) {
        showSuccess('Paiement enregistré. Le bon attend la vérification du règlement.');
      } else {
        showSuccess('Paiement partiel enregistré.');
      }
    } catch (error: any) {
      showError(error?.data?.message || error?.message || 'Erreur lors de l\'ajout du paiement.');
    }
  };

  const handleVerifyComptantPayment = async (bon = selectedComptantForPayments) => {
    if (!bon || !canVerifyComptantPayment || !isComptantPaymentPending(bon) || isVerifyingComptantPayment || comptantVerificationLock.current) return;
    comptantVerificationLock.current = true;
    setIsPreparingComptantVerification(true);
    try {
      const completion = await loadComptantCompletion(Number(bon.id), false).unwrap();
      const author = completion.employee_name || (completion.employee_id ? `Employé n° ${completion.employee_id}` : null);
      const note = author
        ? `Note : paiement complété par ${author}${completion.completed_at ? ` le ${formatDateTimeWithHour(completion.completed_at)}` : ''}.`
        : 'Note : l’auteur du règlement complet n’a pas été enregistré pour ce bon ancien.';
      const confirmation = await showConfirmation(
        `${note}\n\nConfirmer le règlement intégral du bon ${getDisplayNumero(bon)} et le déplacer dans Comptant payé ?`,
        'Vérifier le règlement',
        'Confirmer le règlement',
      );
      if (!confirmation.isConfirmed) return;
      const result = await verifyComptantPayment(Number(bon.id)).unwrap();
      applyUpdatedComptantBonPaymentState(result.bon);
      togglePrintSelection(bon, false);
      closeComptantPaymentsModal();
      showSuccess('Règlement vérifié. Le bon est dans Comptant payé.');
    } catch (error) {
      showError((error as { data?: { message?: string } })?.data?.message || 'Impossible de vérifier ce règlement.');
    } finally {
      comptantVerificationLock.current = false;
      setIsPreparingComptantVerification(false);
    }
  };

  const handleDeleteComptantPayment = async (paymentId: number) => {
    if (!selectedComptantForPayments?.id) return;
    const result = await showConfirmation(
      'Supprimer ce paiement de ce bon comptant non payé ?',
      'Supprimer paiement',
      'Supprimer',
      'Annuler'
    );
    if (!result.isConfirmed) return;

    try {
      const result = await deleteComptantPayment({
        id: selectedComptantForPayments.id,
        paymentId,
      }).unwrap();
      applyUpdatedComptantBonPaymentState((result as any)?.bon);
      void refetchBons();
      showSuccess('Paiement supprimé.');
    } catch (error: any) {
      showError(error?.data?.message || error?.message || 'Erreur lors de la suppression du paiement.');
    }
  };

  const openBlankAvoirEcommerceModal = useCallback(() => {
    if (!isPdg) {
      showError('Permission refusée: seul le PDG peut créer un avoir e-commerce.');
      return;
    }

    const initialValues = {
      type: 'AvoirEcommerce',
      ecommerce_order_id: '',
      order_number: '',
      client_nom: '',
      customer_email: '',
      phone: '',
      adresse_livraison: '',
      date_creation: toMySQLDateTime(new Date()),
      statut: 'En attente',
      items: [],
    };
    navigate('/bons/create/AvoirEcommerce', { state: { initialValues } });
  }, [isPdg, toMySQLDateTime, navigate]);

  const openAvoirEcommerceModalFromOrder = useCallback((bon: any) => {
    if (!bon?.id) {
      showError('Commande e-commerce invalide');
      return;
    }

    const items = Array.isArray(bon?.items) ? bon.items : [];
    if (items.length === 0) {
      showError('Cette commande ne contient aucun article');
      return;
    }

    const normalizedItems = items.map((it: any) => {
      const productId = it?.product_id ?? it?.produit_id ?? it?.produit?.id;
      const quantite = Number(it?.quantite ?? it?.quantity ?? 0);
      const prixUnitaire = Number(it?.prix_unitaire ?? it?.unit_price ?? it?.unitPrice ?? 0);
      const total = Number(it?.total ?? it?.montant_ligne ?? it?.subtotal ?? (quantite * prixUnitaire));
      const designation = it?.designation ?? it?.designation_custom ?? it?.produit?.designation ?? it?.produit?.name ?? '';
      const kg = Number(it?.kg ?? it?.kg_value ?? it?.produit?.kg ?? 0);
      return {
        product_id: productId != null ? String(productId) : '',
        product_reference: String(it?.product_reference ?? it?.reference ?? ''),
        designation,
        quantite,
        prix_unitaire: prixUnitaire,
        prix_achat: Number(it?.prix_achat ?? it?.pa ?? 0) || 0,
        cout_revient: Number(it?.cout_revient ?? it?.cr ?? it?.cout ?? 0) || 0,
        kg,
        total,
      };
    });

    const initialValues = {
      type: 'AvoirEcommerce',
      ecommerce_order_id: bon.id,
      order_number: bon.numero || bon.order_number || null,
      client_nom: bon.client_nom || bon.customer_name || '',
      customer_email: bon.customer_email || bon.email || '',
      phone: bon.phone || bon.customer_phone || '',
      adresse_livraison: bon.adresse_livraison || '',
      date_creation: toMySQLDateTime(new Date()),
      statut: 'En attente',
      items: normalizedItems,
    };
    // Création sur la page dédiée (hors du tableau) — on passe les valeurs pré-remplies via le state.
    navigate('/bons/create/AvoirEcommerce', { state: { initialValues } });
  }, [toMySQLDateTime, navigate]);

  const handleCreateEcommerceAvoir = async (bon: any) => {
    try {
      if (!currentUser?.id) {
        showError('Utilisateur non authentifié');
        return;
      }
      if (!bon?.id) {
        showError('Commande e-commerce invalide');
        return;
      }

      const result = await showConfirmation(
        'Créer un avoir e-commerce',
        `Créer un avoir pour la commande ${bon?.numero || bon?.order_number || bon?.id} ?`,
        'Créer',
        'Annuler'
      );
      if (!result.isConfirmed) return;

      // Open the same popup as other avoirs to let user select/edit products & quantities.
      openAvoirEcommerceModalFromOrder(bon);
    } catch (error: any) {
      console.error('Erreur création avoir ecommerce:', error);
      showError(`Erreur: ${error?.data?.message || error?.message || 'Erreur inconnue'}`);
    }
  };

  // Ajouter un avoir e-commerce à partir d'une commande e-commerce visible (sélection via popup)
  // (déclaré après handleCreateEcommerceAvoir pour éviter TDZ)
  const handleAddAvoirEcommerce = useCallback(async () => {
    try {
      if (!canManageEcommerce) {
        showError('Permission refusée: autorisation « Bons Ecommerce » requise pour créer un avoir e-commerce.');
        return;
      }
      if (effectiveCurrentTab !== 'Ecommerce') {
        showError('Cette action est disponible uniquement dans l\'onglet Bon Ecommerce.');
        return;
      }
      if (!paginatedBons.length) {
        showError('Aucune commande e-commerce visible pour créer un avoir.');
        return;
      }

      const Swal = (await import('sweetalert2')).default;
      const inputOptions: Record<string, string> = {};

      for (const o of paginatedBons) {
        const id = o?.id;
        if (id == null) continue;
        const bAny = o as any;
        const numero = bAny?.numero || bAny?.order_number || id;
        const name = bAny?.client_nom || bAny?.customer_name || getContactName(o);
        const total = computeMontantTotal(o);
        inputOptions[String(id)] = `${numero} • ${name} • ${formatNumber4(total || 0)} DH`;
      }

      const result = await Swal.fire({
        title: 'Créer un avoir e-commerce',
        text: 'Choisissez une commande e-commerce (liste actuelle) :',
        input: 'select',
        inputOptions,
        inputPlaceholder: 'Sélectionner une commande',
        showCancelButton: true,
        confirmButtonText: 'Créer',
        cancelButtonText: 'Annuler',
        heightAuto: false,
        customClass: { popup: 'swal2-show' },
      });
      if (!result.isConfirmed) return;

      const selectedId = String(result.value ?? '');
      const selectedOrder = paginatedBons.find((x) => String(x?.id) === selectedId);
      if (!selectedOrder) {
        showError('Commande e-commerce introuvable.');
        return;
      }

      openAvoirEcommerceModalFromOrder(selectedOrder);
    } catch (e: any) {
      console.error('Erreur création avoir e-commerce (bouton):', e);
      showError(e?.message || 'Erreur lors de la création de l\'avoir e-commerce');
    }
  }, [canManageEcommerce, effectiveCurrentTab, paginatedBons, getContactName, computeMontantTotal, openAvoirEcommerceModalFromOrder]);

  // If user clicks the button from AvoirEcommerce tab, we switch to Ecommerce then open the picker.
  useEffect(() => {
    if (!pendingOpenAvoirEcommercePicker) return;
    if (!canManageEcommerce) { setPendingOpenAvoirEcommercePicker(false); return; }
    if (effectiveCurrentTab !== 'Ecommerce') return;

    setPendingOpenAvoirEcommercePicker(false);
    // Fire and forget; errors are handled inside.
    void handleAddAvoirEcommerce();
  }, [pendingOpenAvoirEcommercePicker, effectiveCurrentTab, canManageEcommerce, handleAddAvoirEcommerce]);

  // Fonction pour ouvrir le modal de création d'un nouveau bon
  const handleAddNew = () => {
    // Bon e-commerce au magasin : formulaire dédié, avec le choix du client inscrit sur le site.
    if (effectiveCurrentTab === 'Ecommerce') { if (canManageEcommerce) setEcommerceCreateOpen(true); return; }
    if (!canPerformOperation(currentUser, ['Charge', 'AvoirCharge'].includes(effectiveCurrentTab) ? 'charge_creer' : 'bon_creer')) { showError('Création non autorisée.'); return; }
    if (isChefChauffeur) {
      showError("Permission refusée: Chef Chauffeur ne peut pas ajouter de bon/avoir/devis.");
      return;
    }
    // La création se fait désormais sur une page dédiée (hors du tableau) pour éviter le lag.
    navigate(`/bons/create/${currentTab}`);
  };

  const openEditPage = (bon: any) => {
    if (!canEditOwnCommercialBon(currentUser, bon) && !canPerformOperation(currentUser, ['Charge', 'AvoirCharge'].includes(String(bon.type || effectiveCurrentTab)) ? 'charge_modifier' : 'bon_modifier')) { showError('Modification non autorisée.'); return; }
    navigate(`/bons/edit/${isCommercialDocumentTab ? effectiveCurrentTab : currentTab}/${bon.id}`, {
      state: {
        initialValues: bon,
        returnTab: currentTab,
        returnListState: getCurrentListState(),
      },
    });
  };

  const handleDelete = async (bonToDelete: any) => {
      if (isEmployee && !isEmployee26CommandeOverride) {
        showError("Permission refusée: l'employé ne peut pas supprimer un bon.");
        return;
      }
      const result = await showConfirmation(
        'Cette action est irréversible.',
        'Êtes-vous sûr de vouloir supprimer ce bon ?',
        'Oui, supprimer',
        'Annuler'
      );
      
      if (result.isConfirmed) {
        try {
      await deleteBonMutation({ id: bonToDelete.id, type: bonToDelete.type || effectiveCurrentTab }).unwrap();
          showSuccess('Bon supprimé avec succès');
          // Rafraîchir les produits pour mettre à jour les quantités immédiatement
          safeRefetchProducts()
        } catch (error: any) {
          console.error('Erreur lors de la suppression:', error);
          showError(`Erreur lors de la suppression: ${error.message || 'Erreur inconnue'}`);
        }
      }
    };
  
  // Marquer un bon comme Avoir: Sortie/Comptant -> Avoir Client, Commande -> Avoir Fournisseur
  // (Fonction mark-as-avoir retirée si non utilisée)
    

  // (cancel avoir handled via handleChangeStatus and permissions)
    // Remettre un avoir en attente depuis validé
    const handleAvoirBackToWaiting = async (bon: any) => {
      try {
        if (!currentUser?.id) {
          showError('Utilisateur non authentifié');
          return;
        }
        await updateBonStatus({ id: bon.id, statut: 'En attente', type: bon.type }).unwrap();
        showSuccess('Avoir remis en attente');
      } catch (error: any) {
        console.error('Erreur lors de la mise à jour:', error);
        showError(`Erreur: ${error.message || 'Erreur inconnue'}`);
      }
    };
    
    // Fonction pour gérer la duplication AWATEF
    const handleDuplicateAwatef = async () => {
      if (!selectedBonForDuplicate) return;
      
      try {
        // Helper pour convertir les dates au format MySQL
        const formatDateForMySQL = (dateString: string | null | undefined): string => {
          if (!dateString) {
            return new Date().toISOString().slice(0, 19).replace('T', ' ');
          }
          try {
            const date = new Date(dateString);
            return date.toISOString().slice(0, 19).replace('T', ' ');
          } catch {
            return new Date().toISOString().slice(0, 19).replace('T', ' ');
          }
        };

        // Créer le nouveau bon selon le type sélectionné
        let newBonData: any = {
          date_creation: formatDateForMySQL(selectedBonForDuplicate.date_creation),
          created_at: formatDateForMySQL(selectedBonForDuplicate.created_at),
          vehicule_id: selectedBonForDuplicate.vehicule_id || undefined,
          lieu_chargement: selectedBonForDuplicate.lieu_chargement || selectedBonForDuplicate.lieu_charge || '',
          adresse_livraison: selectedBonForDuplicate.adresse_livraison || '',
          statut: 'En attente',
          allocate_stock_snapshots: true,
          duplicate_source_type: selectedBonForDuplicate.type || currentTab,
          montant_total: selectedBonForDuplicate.montant_total || 0,
          created_by: currentUser?.id || 1,
          items: selectedBonForDuplicate.items || []
        };

        const shouldMarkNotCalculated = (() => {
          if (duplicateType === 'comptant' || duplicateType === 'avoirComptant') {
            return isKhezinAwatifName(comptantClientName);
          }
          // client/fournisseur selection by id
          if (selectedContactForDuplicate) {
            const list = duplicateType === 'fournisseur' || duplicateType === 'avoirFournisseur' ? suppliers : clients;
            const match = (list as any[]).find((c: any) => String(c?.id) === String(selectedContactForDuplicate));
            const name = match?.nom_complet || match?.nom || match?.name;
            return isKhezinAwatifName(name);
          }
          return false;
        })();

        if (duplicateType === 'client') {
          const selectedClient = (clients as any[]).find((c: any) => String(c?.id) === String(selectedContactForDuplicate));
          if (selectedClient && isContactBlocked(selectedClient)) {
            showError(`Client bloque: ${selectedClient.nom_complet || selectedContactForDuplicate}. Vous ne pouvez pas creer un bon ou un avoir pour ce client.`);
            return;
          }
        }

        // Traiter les articles selon le type de duplication
        const sourceItems = parseItemsSafe(selectedBonForDuplicate.items);
        let itemsToDuplicate = sourceItems;
        
        if (!isDuplicationComplete && selectedArticlesForDuplicate.length > 0) {
          // Duplication par articles sélectionnés
          itemsToDuplicate = sourceItems.filter((_, index) => selectedArticlesForDuplicate.includes(index));
        }
        
        if (duplicateType === 'fournisseur') {
          // Dupliquer vers Commande en utilisant le PRIX D'ACHAT (cout_revient/prix_achat) comme prix_unitaire
          newBonData.type = 'Commande';
          newBonData.fournisseur_id = parseInt(selectedContactForDuplicate);

          const mapped = itemsToDuplicate.map((it: any) => {
            // Prix d'achat / coût de revient depuis l'item ou le produit
            const purchaseUnit = resolveCostWithVariantUnit(it);
            return toCommandeDuplicateItem(it, purchaseUnit, newBonData.duplicate_source_type);
          }).filter((it: any) => it.product_id && Number(it.quantite) !== 0);

          const newTotal = mapped.reduce((sum: number, it: any) => sum + (Number(it.total) || 0), 0);
          newBonData.items = mapped;
          newBonData.montant_total = newTotal;
        } else if (duplicateType === 'client') {
          newBonData.type = 'Sortie';
          newBonData.client_id = parseInt(selectedContactForDuplicate);
          newBonData.items = itemsToDuplicate;
          
          // Recalculer le montant total si duplication partielle
          if (!isDuplicationComplete) {
            const newTotal = itemsToDuplicate.reduce((sum: number, it: any) => {
              const q = Number(it.quantite ?? it.qty ?? 0) || 0;
              const price = Number(it.prix_unitaire ?? 0) || 0;
              return sum + (q * price);
            }, 0);
            newBonData.montant_total = newTotal;
          }
        } else if (duplicateType === 'comptant') {
          newBonData.type = 'Comptant';
          newBonData.mode_paiement = duplicatePaymentMode;
          newBonData.client_nom = comptantClientName;
          newBonData.items = itemsToDuplicate;
          
          // Recalculer le montant total si duplication partielle
          if (!isDuplicationComplete) {
            const newTotal = itemsToDuplicate.reduce((sum: number, it: any) => {
              const q = Number(it.quantite ?? it.qty ?? 0) || 0;
              const price = Number(it.prix_unitaire ?? 0) || 0;
              return sum + (q * price);
            }, 0);
            newBonData.montant_total = newTotal;
          }
        } else if (duplicateType === 'avoirClient') {
          newBonData.type = 'Avoir';
          newBonData.client_id = parseInt(selectedContactForDuplicate);
          newBonData.items = itemsToDuplicate;
          
          // Recalculer le montant total si duplication partielle
          if (!isDuplicationComplete) {
            const newTotal = itemsToDuplicate.reduce((sum: number, it: any) => {
              const q = Number(it.quantite ?? it.qty ?? 0) || 0;
              const price = Number(it.prix_unitaire ?? 0) || 0;
              return sum + (q * price);
            }, 0);
            newBonData.montant_total = newTotal;
          }
        } else if (duplicateType === 'avoirFournisseur') {
          newBonData.type = 'AvoirFournisseur';
          newBonData.fournisseur_id = parseInt(selectedContactForDuplicate);
          newBonData.items = itemsToDuplicate;
          
          // Recalculer le montant total si duplication partielle
          if (!isDuplicationComplete) {
            const newTotal = itemsToDuplicate.reduce((sum: number, it: any) => {
              const q = Number(it.quantite ?? it.qty ?? 0) || 0;
              const price = Number(it.prix_unitaire ?? 0) || 0;
              return sum + (q * price);
            }, 0);
            newBonData.montant_total = newTotal;
          }
        } else if (duplicateType === 'avoirComptant') {
          newBonData.type = 'AvoirComptant';
          newBonData.client_nom = comptantClientName;
          newBonData.items = itemsToDuplicate;
          
          // Recalculer le montant total si duplication partielle
          if (!isDuplicationComplete) {
            const newTotal = itemsToDuplicate.reduce((sum: number, it: any) => {
              const q = Number(it.quantite ?? it.qty ?? 0) || 0;
              const price = Number(it.prix_unitaire ?? 0) || 0;
              return sum + (q * price);
            }, 0);
            newBonData.montant_total = newTotal;
          }
        }

        if (shouldMarkNotCalculated) {
          newBonData.isNotCalculated = true;
        }
        
        // Créer le bon directement via l'API
        const creation = await confirmBonExceptionAuthorization((confirmed, priceConfirmed) => createBon({
          type: newBonData.type, ...newBonData, use_exception_authorization: confirmed, use_price_authorization: priceConfirmed,
        }).unwrap());
        if (!creation.saved) return;
        const created = creation.result;
        try {
          // Try to record duplication link (best-effort)
          const sourceType = selectedBonForDuplicate.type || currentTab;
          const targetType = newBonData.type;
          const sourceId = Number(selectedBonForDuplicate.id);
          const targetId = Number(created?.id || created?.data?.id);
          if (sourceId && targetId && sourceType && targetType) {
            if (createBonLink) {
              await createBonLink({
                relation_type: 'duplication',
                source_bon_type: sourceType,
                source_bon_id: sourceId,
                target_bon_type: targetType,
                target_bon_id: targetId,
              }).unwrap?.();
            }
          }
        } catch {
          // non-blocking
        }
        
        const dupTypeText = isDuplicationComplete ? 'complète' : 'partielle';
        showSuccess(`${newBonData.type} dupliqué avec succès (duplication ${dupTypeText}) !`);
        
        // Fermer la modal de duplication et réinitialiser les états
        setIsDuplicateModalOpen(false);
        setSelectedBonForDuplicate(null);
        setSelectedContactForDuplicate('');
        setComptantClientName('');
        setIsDuplicationComplete(true);
        setSelectedArticlesForDuplicate([]);
        
        // Changer l'onglet vers le bon type créé si nécessaire
        if (newBonData.type !== currentTab) {
          setCurrentTab(newBonData.type);
        }
        refreshFirstBonsPageAfterCreate();
        
      } catch (error: any) {
        console.error('Erreur lors de la duplication:', error);
        showError(`Erreur lors de la duplication: ${error?.data?.message || error.message || 'Erreur inconnue'}`);
      }
    };
    
    

  return (
      <div className="p-6">
        {/* Loading indicator */}
        {(bonsLoading || contactsLoading || productsLoading) && (
          <div className="flex justify-center items-center py-8">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-500"></div>
            <span className="ml-2 text-gray-600">Chargement des données...</span>
          </div>
        )}
        {/* Header */}
        <div className="flex justify-between items-center mb-6">
          <div className="flex items-center gap-4">
            <h1 className="text-2xl font-bold text-gray-900">Gestion des Bons</h1>
            {/* Badge de rôle pour débogage */}
            <div className="flex flex-col gap-1">
              {(() => {
                let roleCls = 'bg-blue-100 text-blue-800';
                if (currentUser?.role === 'PDG') roleCls = 'bg-red-100 text-red-800';
                else if (currentUser?.role === 'ManagerPlus') roleCls = 'bg-purple-100 text-purple-800';
                else if (currentUser?.role === 'Manager') roleCls = 'bg-orange-100 text-orange-800';
                return (
                  <span className={`px-3 py-1 text-sm font-medium rounded-full ${roleCls}`}>
                    Rôle: {currentUser?.role || 'Non défini'}
                  </span>
                );
              })()}
              <span className={`text-xs px-2 py-1 rounded ${
                canModifyBons(currentUser, effectiveCurrentTab) || isChefChauffeur || isEmployee26CommandeOverride ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-600'
              }`}>
                {canModifyBons(currentUser, effectiveCurrentTab) || isEmployee26CommandeOverride
                  ? '✅ Peut modifier les bons'
                  : isChefChauffeur
                    ? '📝 Quantité/Statut seulement'
                    : '❌ Lecture seule'}
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {/* Scanner : la webcam lit le code-barres du ticket et ouvre le bon en modification */}
            <button
              type="button"
              onClick={() => setIsScannerOpen(true)}
              className="ap-btn ap-btn-tinted ap-btn-lg group relative"
              title="Scanner le code-barres d'un ticket pour modifier le bon"
              aria-label="Scanner un bon"
            >
              <ScanBarcode size={20} />
              <span className="hidden sm:inline">Scanner</span>
              <span className="absolute -right-1.5 -top-1.5 h-3 w-3 rounded-full bg-emerald-400 ring-2 ring-white group-hover:animate-ping" aria-hidden="true" />
            </button>
            {!isChefChauffeur && !isCommercialDocumentTab && (effectiveCurrentTab !== 'Ecommerce' || canManageEcommerce) && (
              <button
                disabled={effectiveCurrentTab !== 'Ecommerce' && !canPerformOperation(currentUser, ['Charge', 'AvoirCharge'].includes(effectiveCurrentTab) ? 'charge_creer' : 'bon_creer')}
                onClick={handleAddNew}
                className="ap-btn ap-btn-primary ap-btn-lg"
              >
                <Plus size={20} />
                Nouveau {isCommercialUser ? (COMMERCIAL_TABS.find(tab => tab.key === currentTab)?.label ?? effectiveCurrentTabLabel) : effectiveCurrentTabLabel}
              </button>
            )}
          </div>
        </div>

        {/* Tabs Slider */}
        <div className="border-b border-gray-200 mb-6 relative flex flex-wrap items-center">
          <label className="relative my-1 w-full sm:mr-2 sm:w-52">
            <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              type="search"
              aria-label="Rechercher un type de bon"
              placeholder="Rechercher un type…"
              className="w-full rounded-lg border border-gray-300 bg-white py-2 pl-9 pr-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
              value={tabSearch}
              onChange={e => setTabSearch(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Escape') setTabSearch('');
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  if (visibleTabs.length) selectBonTab(visibleTabs[0].key as BonTabKey);
                }
              }}
            />
          </label>
          {/* Left Arrow */}
          <button
            type="button"
            onClick={() => {
              const el = tabsNavRef.current;
              if (el) el.scrollBy({ left: -150, behavior: 'smooth' });
            }}
            className="flex-shrink-0 p-1 rounded-full hover:bg-gray-100 text-gray-400 hover:text-gray-700 transition-colors z-10"
            aria-label="Scroll tabs left"
          >
            <ChevronLeft size={20} />
          </button>

          {/* Scrollable tabs container */}
          <nav
            ref={tabsNavRef}
            aria-label="Types de bons"
            className="-mb-px flex min-w-0 space-x-2 overflow-x-auto scrollbar-hide scroll-smooth flex-1 px-1"
            style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
            onWheel={(e) => {
              // Convert vertical mouse wheel to horizontal scroll
              if (tabsNavRef.current && e.deltaY !== 0) {
                e.preventDefault();
                tabsNavRef.current.scrollBy({ left: e.deltaY, behavior: 'smooth' });
              }
            }}
          >
            {!visibleTabs.length && <span role="status" className="py-2 text-sm text-gray-500">Aucun type trouvé</span>}
            {visibleTabs.map((tab) => {
              const tabKey = tab.key as BonTabKey;
              const tabColor = BON_TAB_COLORS[tabKey];
              const isActive = currentTab === tabKey;

              return (
                <button
                  key={tabKey}
                  onClick={() => selectBonTab(tabKey)}
                  aria-pressed={isActive}
                  className={`ap-tab my-1 px-3 py-2 font-medium text-sm whitespace-nowrap flex-shrink-0 ${
                    isActive ? `ap-tab-active ${tabColor.active}` : tabColor.inactive
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </nav>

          {/* Right Arrow */}
          <button
            type="button"
            onClick={() => {
              const el = tabsNavRef.current;
              if (el) el.scrollBy({ left: 150, behavior: 'smooth' });
            }}
            className="flex-shrink-0 p-1 rounded-full hover:bg-gray-100 text-gray-400 hover:text-gray-700 transition-colors z-10"
            aria-label="Scroll tabs right"
          >
            <ChevronRight size={20} />
          </button>
        </div>
        
  {/* Contenu standard */}
        {effectiveCurrentTab === 'Vehicule' && <Suspense fallback={<div role="status" className="mb-4 rounded-lg bg-white p-4 text-sm text-gray-500">Chargement des graphiques…</div>}>
          <VehicleConsumptionCharts />
        </Suspense>}
        {/* Barre de filtres et actions au-dessus du tableau */}
        <div className="bg-white rounded-lg shadow mb-4 p-4">
          <div className="flex flex-wrap items-center gap-3">
            {(effectiveCurrentTab === 'Ecommerce' || effectiveCurrentTab === 'AvoirEcommerce') && canManageEcommerce && (
              <button
                onClick={() => {
                  openBlankAvoirEcommerceModal();
                }}
                className="inline-flex items-center px-4 py-2 bg-purple-600 text-white rounded-md hover:bg-purple-700 transition-colors font-medium"
                title="Créer un avoir e-commerce"
              >
                <RotateCcw size={18} className="mr-2" />
                Ajouter Avoir Ecommerce
              </button>
            )}

            {/* Recherche */}
            <div className="relative flex-1 min-w-[300px]" {...bonsTable.filterAttr('recherche')}>
              <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400" size={18} />
              <input
                type="text"
                placeholder="Rechercher par numéro, ref client, statut, client, téléphone ou montant..."
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    setCurrentPage(1);
                    setSearchTerm(searchInput.trim());
                  }
                }}
                className="w-full pl-10 pr-4 py-2 border border-gray-300 rounded-md focus:ring-2 focus:ring-blue-500 focus:border-blue-500 text-sm"
              />
            </div>
            <button
              type="button"
              {...bonsTable.filterAttr('recherche')}
              onClick={() => {
                setCurrentPage(1);
                setSearchTerm(searchInput.trim());
              }}
              className="ap-btn ap-btn-primary"
            >
              <Search size={18} />
              Rechercher
            </button>

            {/* Filtre Statut : badges cliquables (plusieurs choix possibles) */}
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filtrer par statut" {...bonsTable.filterAttr('statut')}>
              <span className="mr-0.5 text-sm text-gray-600 whitespace-nowrap">Statut</span>
              <button
                type="button"
                aria-pressed={statusFilter.length === 0}
                onClick={() => { setStatusFilter([]); setCurrentPage(1); }}
                className={`ap-status-chip ${statusFilter.length === 0 ? 'is-on ap-status-all' : ''}`}
              >
                Tous
              </button>
              {STATUS_FILTER_OPTIONS.map(({ value, Icon, tone }) => {
                const on = statusFilter.includes(value);
                return (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={on}
                    onClick={() => {
                      setStatusFilter((prev) => (prev.includes(value) ? prev.filter((x) => x !== value) : [...prev, value]));
                      setCurrentPage(1);
                    }}
                    className={`ap-status-chip ap-status-${tone} ${on ? 'is-on' : ''}`}
                  >
                    <Icon size={13} />
                    {value}
                  </button>
                );
              })}
            </div>

            {effectiveCurrentTab === 'Vehicule' && (
              <label className="flex items-center gap-2 text-sm text-gray-600" {...bonsTable.filterAttr('affectation')}>
                Affectation
                <select
                  value={unassignedVehicleOnly ? 'unassigned' : 'all'}
                  onChange={(event) => {
                    setCurrentPage(1);
                    setUnassignedVehicleOnly(event.target.value === 'unassigned');
                  }}
                  className="rounded-md border border-gray-300 px-2 py-2 text-sm"
                >
                  <option value="all">Tous les bons</option>
                  <option value="unassigned">Non affecté</option>
                </select>
              </label>
            )}

            {isUnpaidComptantTab && (
              <div className="flex items-center gap-2 px-3 py-2 border border-yellow-200 rounded-md bg-yellow-50 text-sm font-medium text-yellow-800">
                Non payé uniquement
              </div>
            )}

            {/* Checkbox WhatsApp automatique */}
            {SHOW_WHATSAPP_BUTTON && (
              <div className="flex items-center gap-2 px-3 py-2 border border-gray-300 rounded-md bg-green-50" {...bonsTable.filterAttr('whatsapp')}>
                <input
                  type="checkbox"
                  id="autoSendWhatsApp"
                  checked={autoSendWhatsApp}
                  onChange={(e) => setAutoSendWhatsApp(e.target.checked)}
                  className="w-4 h-4 text-green-600 border-gray-300 rounded focus:ring-green-500"
                />
                <label htmlFor="autoSendWhatsApp" className="text-xs text-gray-700 cursor-pointer whitespace-nowrap">
                  📱 WhatsApp auto
                </label>
              </div>
            )}

            {/* Filtres avancés + affichage du tableau (colonnes, filtres, largeurs) */}
            <div className="ml-auto flex items-center gap-2">
              <BonsAdvancedFilters
                state={filterState}
                onApply={applyFilterState}
                storageKey={`bonsViews:${currentUser?.id ?? 'anon'}:${currentTab}`}
                tableSnapshot={() => bonsTable.prefs}
                onRestoreTable={(table) => bonsTable.setPrefs(table as TablePrefs)}
                amountSupported={effectiveCurrentTab !== 'Ecommerce'}
                statusOptions={effectiveCurrentTab === 'Ecommerce' ? Object.keys(ecommerceNextStatuses) : undefined}
              />
              {bonsTable.menuButton}
            </div>

            {/* Pagination compacte */}
            <div className="flex items-center gap-2" {...bonsTable.filterAttr('pagination')}>
              <span className="text-xs text-gray-600 whitespace-nowrap">
                {startIndex + 1}-{Math.min(endIndex, totalItems)} / {totalItems}
              </span>
              <select
                value={itemsPerPage}
                onChange={(e) => {
                  setItemsPerPage(Number(e.target.value));
                  setCurrentPage(1);
                }}
                className="border border-gray-300 rounded px-2 py-1 text-xs"
              >
                <option value={10}>10</option>
                <option value={20}>20</option>
                <option value={30}>30</option>
                <option value={50}>50</option>
                <option value={100}>100</option>
              </select>
            </div>
          </div>
          <ActiveFilterChips state={filterState} onApply={applyFilterState} />
        </div>

  {/* Table */}
        <div className="bg-white rounded-lg shadow">
          {isUnpaidComptantTab && (
            <div className="p-3 border-b flex flex-wrap items-center gap-3">
              <span className="text-sm text-gray-700" role="status">{batchPrintBons.size} bon(s) sélectionné(s)</span>
              <button type="button" disabled={!batchPrintBons.size || bonsLoading} onClick={() => setBatchPrintMode('thermal')}
                className="flex items-center gap-2 px-3 py-2 rounded bg-purple-600 text-white hover:bg-purple-700 disabled:opacity-50 disabled:cursor-not-allowed">
                <Printer size={18} />Impression thermique
              </button>
              <button type="button" disabled={!batchPrintBons.size || bonsLoading} onClick={() => setBatchPrintMode('pdf')}
                className="flex items-center gap-2 px-3 py-2 rounded bg-green-600 text-white hover:bg-green-700 disabled:opacity-50 disabled:cursor-not-allowed">
                <Printer size={18} />Impression PDF
              </button>
              {batchPrintBons.size > 0 && <button type="button" onClick={() => setBatchPrintBons(new Map())} className="text-sm text-gray-600 underline">Effacer la sélection</button>}
            </div>
          )}
          <div {...bonsTable.containerProps} className={`responsive-table-container ${bonsTable.containerProps.className}`}>
            {bonsTable.overlay}
            <table
              className="responsive-table divide-y divide-gray-200 table-mobile-compact"
              style={{ width: bonsTable.tableWidth || undefined, minWidth: '100%', tableLayout: 'fixed' }}
            >
              {/* Largeurs pilotées par l'outil d'affichage (colonnes réellement visibles) */}
              {bonsTable.colgroup}
              <thead className="bg-gray-50">
                <tr>
                  {isUnpaidComptantTab && <>
                    <th className="px-3 py-3 text-center">
                      <input type="checkbox" aria-label="Sélectionner tous les bons de cette page" title="Sélectionner tous les bons de cette page"
                        checked={allVisibleBonsSelected} disabled={!paginatedBons.length || bonsLoading}
                        ref={element => { if (element) element.indeterminate = someVisibleBonsSelected && !allVisibleBonsSelected; }}
                        onChange={event => {
                          const checked = event.target.checked;
                          setBatchPrintBons(previous => {
                            const next = new Map(previous);
                            paginatedBons.forEach(bon => { if (checked) next.set(Number(bon.id), bon); else next.delete(Number(bon.id)); });
                            return next;
                          });
                        }} />
                    </th>
                    <th className="px-2 py-3 text-center text-xs font-medium text-gray-500 uppercase">Imprimé</th>
                  </>}
                  <th 
                    className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-100 relative"
                    onClick={() => handleSort('numero')}
                  >
                    <div className="flex items-center gap-1">
                      Numéro
                      {sortField === 'numero' && (
                        sortDirection === 'asc' ? <ChevronUp size={14} /> : <ChevronDown size={14} />
                      )}
                    </div>
                    <span 
                      className="absolute top-0 right-0 w-2 h-full cursor-col-resize hover:bg-blue-400 bg-blue-200 opacity-30 hover:opacity-80 transition-opacity"
                      onMouseDown={(e) => startResize(e, 0)}
                      title="Glisser pour redimensionner"
                    />
                  </th>
                  <th 
                    className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-100 relative"
                    onClick={() => handleSort('date')}
                  >
                    <div className="flex items-center gap-1">
                      Date création
                      {sortField === 'date' && (
                        sortDirection === 'asc' ? <ChevronUp size={14} /> : <ChevronDown size={14} />
                      )}
                    </div>
                    <span 
                      className="absolute top-0 right-0 w-2 h-full cursor-col-resize hover:bg-blue-400 bg-blue-200 opacity-30 hover:opacity-80 transition-opacity"
                      onMouseDown={(e) => startResize(e, 1)}
                      title="Glisser pour redimensionner"
                    />
                  </th>
                  {showContactRefCol && (
                    <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider relative">
                      Ref
                      <span
                        className="absolute top-0 right-0 w-2 h-full cursor-col-resize hover:bg-blue-400 bg-blue-200 opacity-30 hover:opacity-80 transition-opacity"
                        onMouseDown={(e) => startResize(e, 2)}
                        title="Glisser pour redimensionner"
                      />
                    </th>
                  )}
                  <th 
                    className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-100 relative"
                    onClick={() => handleSort('contact')}
                  >
                    <div className="flex items-center gap-1">
                      {(() => {
                        if (effectiveCurrentTab === 'Vehicule') return 'Véhicule';
                        if (effectiveCurrentTab === 'AvoirFournisseur' || effectiveCurrentTab === 'Commande' || currentTab === 'AvoirVendreFournisseur') return 'Fournisseur';
                        return 'Client';
                      })()}
                      {sortField === 'contact' && (
                        sortDirection === 'asc' ? <ChevronUp size={14} /> : <ChevronDown size={14} />
                      )}
                    </div>
                    <span 
                      className="absolute top-0 right-0 w-2 h-full cursor-col-resize hover:bg-blue-400 bg-blue-200 opacity-30 hover:opacity-80 transition-opacity"
                      onMouseDown={(e) => startResize(e, 2 + contactRefColOffset)}
                      title="Glisser pour redimensionner"
                    />
                  </th>
                  {/* Téléphone (nouvelle colonne) */}
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider relative">
                    Téléphone
                    <span 
                      className="absolute top-0 right-0 w-2 h-full cursor-col-resize hover:bg-blue-400 bg-blue-200 opacity-30 hover:opacity-80 transition-opacity"
                      onMouseDown={(e) => startResize(e, 3 + contactRefColOffset)}
                      title="Glisser pour redimensionner"
                    />
                  </th>
                  {/* Adresse livraison index décalé */}
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider relative">
                    Adresse livraison
                    <span 
                      className="absolute top-0 right-0 w-2 h-full cursor-col-resize hover:bg-blue-400 bg-blue-200 opacity-30 hover:opacity-80 transition-opacity"
                      onMouseDown={(e) => startResize(e, 4 + contactRefColOffset)}
                      title="Glisser pour redimensionner"
                    />
                  </th>
                  <th 
                    className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-100 relative"
                    onClick={() => handleSort('montant')}
                  >
                    <div className="flex items-center gap-1">
                      Montant
                      {sortField === 'montant' && (
                        sortDirection === 'asc' ? <ChevronUp size={14} /> : <ChevronDown size={14} />
                      )}
                    </div>
                    <span 
                      className="absolute top-0 right-0 w-2 h-full cursor-col-resize hover:bg-blue-400 bg-blue-200 opacity-30 hover:opacity-80 transition-opacity"
                      onMouseDown={(e) => startResize(e, 5 + contactRefColOffset)}
                      title="Glisser pour redimensionner"
                    />
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider relative">
                    Poids (kg)
                    <span 
                      className="absolute top-0 right-0 w-2 h-full cursor-col-resize hover:bg-blue-400 bg-blue-200 opacity-30 hover:opacity-80 transition-opacity"
                      onMouseDown={(e) => startResize(e, 6 + contactRefColOffset)}
                      title="Glisser pour redimensionner"
                    />
                  </th>
                  {effectiveCurrentTab === 'Charge' && (
                    <>
                      <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider relative">
                        Inclus en caisse
                      </th>
                      {showInternalPrices && (<th className="px-6 py-3 text-left text-xs font-medium text-green-600 uppercase tracking-wider relative">
                        Profit
                      </th>)}
                    </>
                  )}
                  {effectiveCurrentTab === 'Commande' && (
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider relative">
                      Inclus en caisse
                    </th>
                  )}
                  {['Avoir', 'AvoirFournisseur', 'AvoirComptant', 'AvoirEcommerce', 'AvoirCharge'].includes(effectiveCurrentTab) && (
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider relative">
                      Inclus en caisse
                    </th>
                  )}
                  {showInternalPrices && effectiveCurrentTab !== 'Charge' && (
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider relative">
                      Mouvement
                      <span
                        className="absolute top-0 right-0 w-2 h-full cursor-col-resize hover:bg-blue-400 bg-blue-200 opacity-30 hover:opacity-80 transition-opacity"
                        onMouseDown={(e) => startResize(e, 7 + contactRefColOffset)}
                        title="Glisser pour redimensionner"
                      />
                    </th>
                  )}
                  {showAuditCols && (
                    <>
                      <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider relative">
                        Créé par
                        <span 
                          className="absolute top-0 right-0 w-2 h-full cursor-col-resize hover:bg-blue-400 bg-blue-200 opacity-30 hover:opacity-80 transition-opacity"
                          onMouseDown={(e) => startResize(e, 8 + contactRefColOffset)}
                          title="Glisser pour redimensionner"
                        />
                      </th>
                      <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider relative">
                        Dernier modifié par
                        <span 
                          className="absolute top-0 right-0 w-2 h-full cursor-col-resize hover:bg-blue-400 bg-blue-200 opacity-30 hover:opacity-80 transition-opacity"
                          onMouseDown={(e) => startResize(e, 9 + contactRefColOffset)}
                          title="Glisser pour redimensionner"
                        />
                      </th>
                    </>
                  )}
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider relative">
                    Duplication
                    <span 
                      className="absolute top-0 right-0 w-2 h-full cursor-col-resize hover:bg-blue-400 bg-blue-200 opacity-30 hover:opacity-80 transition-opacity"
                      onMouseDown={(e) => startResize(e, (showAuditCols ? 10 : 8) + contactRefColOffset)}
                      title="Glisser pour redimensionner"
                    />
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider relative">
                    Livré
                    <span
                      className="absolute top-0 right-0 w-2 h-full cursor-col-resize hover:bg-blue-400 bg-blue-200 opacity-30 hover:opacity-80 transition-opacity"
                      onMouseDown={(e) => startResize(e, (showAuditCols ? 11 : 9) + contactRefColOffset)}
                      title="Glisser pour redimensionner"
                    />
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider relative">
                    Statut
                    <span 
                      className="absolute top-0 right-0 w-2 h-full cursor-col-resize hover:bg-blue-400 bg-blue-200 opacity-30 hover:opacity-80 transition-opacity"
                      onMouseDown={(e) => startResize(e, (showAuditCols ? 12 : 10) + contactRefColOffset)}
                      title="Glisser pour redimensionner"
                    />
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider relative">
                    Statut de paiement
                    <span 
                      className="absolute top-0 right-0 w-2 h-full cursor-col-resize hover:bg-blue-400 bg-blue-200 opacity-30 hover:opacity-80 transition-opacity"
                      onMouseDown={(e) => startResize(e, (showAuditCols ? 13 : 11) + contactRefColOffset)}
                      title="Glisser pour redimensionner"
                    />
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider relative">
                    Actions
                    <span 
                      className="absolute top-0 right-0 w-2 h-full cursor-col-resize hover:bg-blue-400 bg-blue-200 opacity-30 hover:opacity-80 transition-opacity"
                      onMouseDown={(e) => startResize(e, (showAuditCols ? 14 : 12) + contactRefColOffset)}
                      title="Glisser pour redimensionner"
                    />
                  </th>
                </tr>
              </thead>
              <tbody className="bg-white divide-y divide-gray-200">
                {paginatedBons.length === 0 ? (
                  <tr>
                    <td colSpan={(showAuditCols ? 15 : 13) + contactRefColOffset - (showInternalPrices ? 0 : 1) + (isUnpaidComptantTab ? 2 : 0)} className="px-6 py-4 text-center text-sm text-gray-500">
                      Aucun bon trouvé pour {currentTabLabel}
                    </td>
                  </tr>
                ) : (
                  paginatedBons.map((bon) => (
                    <tr
                      key={bon.id}
                      className={`transition-colors ${String(bon.statut || '').trim().toLowerCase().startsWith('annul') ? 'bg-red-100 hover:bg-red-200 border-l-4 border-red-500/70' : bon.statut === 'Validé' ? 'hover:bg-gray-50 bg-green-100 border-l-4 border-green-500/70 shadow-[inset_0_0_0_9999px_rgba(34,197,94,0.08)]' : 'hover:bg-gray-50'}`}
                    >
                      {isUnpaidComptantTab && <>
                        <td className="px-3 py-2 text-center"><input type="checkbox"
                          aria-label={`Sélectionner le bon ${getDisplayNumero(bon)} pour impression`}
                          checked={batchPrintBons.has(Number(bon.id))} onChange={event => togglePrintSelection(bon, event.target.checked)} /></td>
                        <td className="px-2 py-2 text-center">{(() => {
                          const imprime = printOverrides[Number(bon.id)] ?? (bon.imprime === true || Number(bon.imprime) === 1);
                          const label = imprime ? 'Déjà imprimé — décocher' : 'Marquer comme déjà imprimé';
                          return <button type="button" role="checkbox" aria-checked={imprime} aria-label={`${getDisplayNumero(bon)} : ${label}`} title={label}
                            disabled={updatingPrintIds.has(Number(bon.id))} onClick={() => toggleComptantImprime(bon)}
                            className={`rounded p-1 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50 ${imprime ? 'text-orange-600 bg-orange-50 hover:bg-orange-100' : 'text-gray-400 hover:text-gray-600 hover:bg-gray-100'}`}>
                            {imprime ? <FileCheck2 size={ACTION_ICON_SIZE} /> : <File size={ACTION_ICON_SIZE} />}
                          </button>;
                        })()}</td>
                      </>}
                      <td className="px-4 py-2 text-sm">
                        <div>{getDisplayNumero(bon)}</div>
                        {Number((bon as any).ecommerce_raw?.created_in_store) === 1 && <span className="mt-1 inline-block rounded bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800" title="Hors chiffre d’affaires en ligne">Créé au magasin</span>}
                        {getCommercialBonLabel(bon) && <span className="mt-1 inline-block rounded bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-800">{getCommercialBonLabel(bon)}</span>}
                        {effectiveCurrentTab === 'Charge' && (Number((bon as any).non_paye) === 1 || Number((bon as any).montant_paye) > 0) && (
                          <button type="button" onClick={() => setChargeForPayments(bon)} className="mt-1 block rounded bg-rose-50 px-2 py-1 text-xs font-medium text-rose-700 hover:bg-rose-100">
                            Paiements · Reste : {formatNumber4(Number((bon as any).reste || 0))} DH
                          </button>
                        )}
                        {isUnpaidComptantTab && isComptantPaymentPending(bon) && (
                          <button
                            type="button"
                            onClick={() => openComptantPaymentsModal(bon)}
                            className="my-1 inline-flex rounded-full bg-purple-100 px-2 py-1 text-left text-xs font-semibold text-purple-800 hover:bg-purple-200"
                            title="Voir le règlement de ce bon"
                          >
                            Réglé · À vérifier
                          </button>
                        )}
                        <DocumentSaisieCheckbox document={bon} type={bon.type || effectiveCurrentTab} />
                      </td>
                      <td className="px-4 py-2 text-sm">
                        <div className="text-sm text-gray-700">{formatDateTimeWithHour(bon.created_at || bon.date_creation)}</div>
                      </td>
                      {showContactRefCol && (
                        <td className="px-4 py-2 text-sm font-medium text-gray-700">
                          {getContactRef(bon)}
                        </td>
                      )}
                      <td className="px-4 py-2 text-sm">
                        {effectiveCurrentTab === 'Vehicule' ? (
                          (bon?.livraisons && Array.isArray(bon.livraisons) && bon.livraisons.length > 0) ? (
                            <div className="space-y-1">
                              {(bon.livraisons || []).map((l: any, idx: number) => {
                                const li = l as any;
                                const bAny = bon as any;
                                const vehName = li.vehicule_nom || li.vehicule || li.vehicle || bAny.vehicule_nom || '-';
                                const immat = li.immatriculation || li.immatric || bAny.immatriculation || '';
                                const chauffeur = li.user_nom || li.chauffeur || li.driver_name || '';
                                return (
                                  <div key={idx} className="flex flex-col">
                                    <div className="text-sm font-medium text-gray-800">{vehName}{immat ? ` • ${immat}` : ''}</div>
                                    {chauffeur ? <div className="text-xs text-gray-500">Chauffeur: {chauffeur}</div> : null}
                                  </div>
                                );
                              })}
                            </div>
                          ) : (
                            <>{bon.vehicule_nom || '-'}</>
                          )
                        ) : (
                          effectiveCurrentTab === 'Ecommerce' || effectiveCurrentTab === 'AvoirEcommerce' || bon?.type === 'Ecommerce' || bon?.type === 'AvoirEcommerce' ? (
                            <div className="flex flex-col">
                              <span className="text-sm text-gray-800">{getContactName(bon)}</span>
                              {(() => {
                                const bAny = bon as any;
                                const email = bAny?.customer_email || bAny?.email || bAny?.customerEmail;
                                return email ? (
                                  <span className="text-xs text-gray-500">{safeText(email)}</span>
                                ) : (
                                  <span className="text-xs text-gray-400">-</span>
                                );
                              })()}
                            </div>
                          ) : (
                            getContactName(bon)
                          )
                        )}
                      </td>
                      {/* Téléphone cell */}
                      <td className="px-4 py-2 text-sm">
                        {(() => {
                          // Use resolved phone based on type (same logic as resolveBonPhone)
                          const phone = resolveBonPhone(bon);
                          return phone ? (
                            <span className="inline-flex items-center gap-1">
                              <span>{phone}</span>
                              {SHOW_WHATSAPP_BUTTON ? (
                                <button
                                  onClick={() => handleSendWhatsAppFromRow(bon)}
                                  className="text-emerald-600 hover:text-emerald-800"
                                  title="Envoyer WhatsApp"
                                >
                                  <Send size={14} />
                                </button>
                              ) : null}
                            </span>
                          ) : <span className="text-gray-400">-</span>;
                        })()}
                      </td>
                      <td className="px-4 py-2 text-sm">
                        {(() => {
                          const bAny = bon as any;
                          const addr = bAny?.adresse_livraison ?? bAny?.adresseLivraison ?? '-';
                          const isEcom = effectiveCurrentTab === 'Ecommerce' || bon?.type === 'Ecommerce';
                          const deliveryMethod = bAny?.delivery_method ?? bAny?.deliveryMethod;
                          const pickupId = bAny?.pickup_location_id ?? bAny?.pickupLocationId ?? bAny?.pickup_location?.id;
                          return (
                            <div className="flex flex-col">
                              <span className="text-sm text-gray-700">{safeText(addr)}</span>
                              {isEcom ? (
                                <span className="text-xs text-gray-500">
                                  {formatDeliveryMethod(deliveryMethod)}
                                  {pickupId ? ` • Pickup #${safeText(pickupId)}` : ''}
                                </span>
                              ) : null}
                            </div>
                          );
                        })()}
                      </td>
                      <td className="px-4 py-2">
                        <div className="text-sm font-semibold text-gray-900">{formatNumber4(computeMontantTotal(bon))} DH</div>
                        <div className="text-xs text-gray-500">{bon.items?.length || 0} articles</div>
                        {(() => {
                          const bonReste = parseMontantNumber((bon as any)?.reste);
                          const bonPaye = getComptantPaidAmount(bon);
                          if (!isUnpaidComptantTab || bonReste <= 0) return null;
                          return (
                            <div className="mt-1 space-y-0.5 text-xs">
                              <div className="font-semibold text-emerald-700">
                                Montant payé: {formatNumber4(bonPaye)} DH
                              </div>
                              <div className="font-semibold text-orange-600 flex items-center gap-1">
                                <span className="w-2 h-2 rounded-full bg-orange-500"></span>
                                Reste: {formatNumber4(bonReste)} DH
                              </div>
                            </div>
                          );
                        })()}
                        {(() => {
                          const isEcom = effectiveCurrentTab === 'Ecommerce' || bon?.type === 'Ecommerce';
                          if (!isEcom) return null;
                          const bAny = bon as any;
                          const pm = bAny?.payment_method ?? bAny?.paymentMethod;
                          const ps = bAny?.payment_status ?? bAny?.paymentStatus;
                          return (
                            <div className="text-xs text-gray-500">
                              <span className="font-medium">Paiement:</span> {formatPaymentMethod(pm)}
                              {ps ? ` • ${ecommercePaymentLabel(ps)}` : ''}
                            </div>
                          );
                        })()}
                      </td>
                      <td className="px-4 py-2 text-sm">{formatNumber4(computeTotalPoids(bon))}</td>
                      {effectiveCurrentTab === 'Charge' && (
                        <td className="px-4 py-2 text-sm">
                          {(() => {
                            const bAny = bon as any;
                            const checked = Number(bAny?.inclus_en_caisse) === 1;
                            return (
                              <input
                                type="checkbox"
                                className="h-4 w-4 cursor-pointer"
                                checked={checked}
                                onChange={async (e) => {
                                  try {
                                    await updateChargeInclusEnCaisse({ id: Number(bon.id), inclus_en_caisse: e.target.checked ? 1 : 0 }).unwrap();
                                  } catch (err: any) {
                                    showError(err?.data?.message || 'Erreur lors de la mise à jour');
                                  }
                                }}
                                title="Inclus en caisse"
                              />
                            );
                          })()}
                        </td>
                      )}
                      {effectiveCurrentTab === 'Commande' && (
                        <td className="px-4 py-2 text-sm">
                          {(() => {
                            const bAny = bon as any;
                            const checked = Number(bAny?.inclus_en_caisse) === 1;
                            return (
                              <input
                                type="checkbox"
                                className="h-4 w-4 cursor-pointer"
                                checked={checked}
                                onChange={async (e) => {
                                  try {
                                    await updateCommandeInclusEnCaisse({ id: Number(bon.id), inclus_en_caisse: e.target.checked ? 1 : 0 }).unwrap();
                                  } catch (err: any) {
                                    showError(err?.data?.message || 'Erreur lors de la mise à jour');
                                  }
                                }}
                                title="Inclus en caisse"
                              />
                            );
                          })()}
                        </td>
                      )}
                      {['Avoir', 'AvoirFournisseur', 'AvoirComptant', 'AvoirEcommerce', 'AvoirCharge'].includes(effectiveCurrentTab) && (
                        <td className="px-4 py-2 text-sm">
                          {(() => {
                            const bAny = bon as any;
                            const checked = Number(bAny?.inclus_en_caisse) === 1;
                            return (
                              <input
                                type="checkbox"
                                className="h-4 w-4 cursor-pointer"
                                checked={checked}
                                onChange={async (e) => {
                                  try {
                                    await updateAvoirInclusEnCaisse({
                                      id: Number(bon.id),
                                      type: effectiveCurrentTab as 'Avoir' | 'AvoirFournisseur' | 'AvoirComptant' | 'AvoirEcommerce' | 'AvoirCharge',
                                      inclus_en_caisse: e.target.checked ? 1 : 0,
                                    }).unwrap();
                                  } catch (err: any) {
                                    showError(err?.data?.message || 'Erreur lors de la mise à jour');
                                  }
                                }}
                                title="Inclus en caisse"
                              />
                            );
                          })()}
                        </td>
                      )}
                      {showInternalPrices && effectiveCurrentTab === 'Charge' && (
                        <td className="px-4 py-2 text-sm">
                          {(() => {
                            const productItems = parseItemsSafe(bon?.items).filter((item: any) => item?.product_id);
                            const profit = productItems.reduce((sum: number, item: any) => {
                              if (isProductNonCalcule(item, products as any[], bon?.type || effectiveCurrentTab)) return sum;
                              const q = Number(item?.quantite ?? item?.qty ?? 0) || 0;
                              const pv = Number(item?.prix_unitaire ?? 0) || 0;
                              return sum + (pv - resolveCostWithVariantUnit(item)) * q;
                            }, 0);
                            const cls = profit > 0 ? 'text-green-600' : profit < 0 ? 'text-red-600' : 'text-gray-500';
                            return <span className={`font-semibold ${cls}`}>{formatNumber4(profit)} DH</span>;
                          })()}
                        </td>
                      )}
                      {showInternalPrices && effectiveCurrentTab !== 'Charge' && (
                      <td className="px-4 py-2 text-sm">
                        {(() => {
                          // Show mouvement only for sales/stock out types (Sortie, Comptant, Avoir, AvoirComptant)
                          const type = bon.type || effectiveCurrentTab;
                          if (!['Sortie','Comptant','Avoir','AvoirComptant'].includes(type)) return <span className="text-gray-400">-</span>;
                          // If bon is marked as non-calculated, do not compute mouvement
                          const bAny = bon as any;
                          const nonCalculated = bAny?.isNotCalculated === true || bAny?.isNotCalculated === 1 || bAny?.is_not_calculated === true || bAny?.is_not_calculated === 1;
                          if (nonCalculated) {
                            return <span className="text-gray-400">-</span>;
                          }
                          // Always use frontend snapshot-aware computation (backend mouvement_calc doesn't use snapshots)
                          const { profit, marginPct } = computeMouvementDetail(bon);
                          // Build debug tooltip showing per-item cost resolution
                          const debugItems = parseItemsSafe(bon?.items);
                          const debugLines = debugItems.map((it: any, idx: number) => {
                            const snapId = it.product_snapshot_id;
                            const cost = resolveCostWithVariantUnit(it);
                            const pv = Number(it.prix_unitaire ?? 0) || 0;
                            const q = Number(it.quantite ?? 0) || 0;
                            return `#${idx} ${(it.designation || '').slice(0,20)} | snap:${snapId||'-'} var:${it.variant_id||'-'} u:${it.unit_id||'-'} | PA/CR=${formatNumber4(cost)} PV=${formatNumber4(pv)} Q=${formatNumber4(q)} => ${formatNumber4((pv-cost)*q)}`;
                          });
                          const debugTitle = debugLines.join('\n');
                          let cls = 'text-gray-600';
                          if (profit > 0) cls = 'text-green-600';
                          else if (profit < 0) cls = 'text-red-600';
                          return (
                            <span className={`font-semibold ${cls} cursor-help`} title={debugTitle}> 
                              {formatNumber4(profit)} DH{marginPct !== null && (
                                <span className="text-xs font-normal ml-1">({formatNumber4(marginPct)}%)</span>
                              )}
                            </span>
                          );
                        })()}
                      </td>
                      )}
                      {showAuditCols && (
                        <>
                          <td className="px-4 py-2 text-sm">
                            {(() => {
                              const meta = auditMeta[String(bon.id)];
                              return safeText(meta?.created_by_name);
                            })()}
                          </td>
                          <td className="px-4 py-2 text-sm">
                            {(() => {
                              const meta = auditMeta[String(bon.id)];
                              return safeText(meta?.updated_by_name);
                            })()}
                          </td>
                        </>
                      )}
                      {/* Linked info (placed after audit cols, before Statut) */}
                      <td className="px-4 py-2 text-xs text-gray-700">
                        {(() => {
                          const bAny = bon as any;
                          const extraIncoming: Array<{ from_type: string; from_id: any; relation_type?: string }> = [];
                          const type = bon?.type || effectiveCurrentTab;
                          if (type === 'AvoirEcommerce') {
                            const orderId = bAny?.ecommerce_order_id ?? bAny?.order_id;
                            if (orderId != null && orderId !== '') {
                              extraIncoming.push({ from_type: 'Ecommerce', from_id: orderId, relation_type: 'origine' });
                            }
                          }

                          const lk = bonLinksMap[String(bon.id)] || { outgoing: [], incoming: [] };
                          const incoming = [...extraIncoming, ...(lk.incoming || [])].filter((r, idx, arr) => {
                            const key = `${r.relation_type || 'duplication'}:${r.from_type}:${r.from_id}`;
                            return arr.findIndex((x) => `${x.relation_type || 'duplication'}:${x.from_type}:${x.from_id}` === key) === idx;
                          });
                          const outgoing = (lk.outgoing || []).filter((r, idx, arr) => {
                            const key = `${r.relation_type || 'duplication'}:${r.to_type}:${r.to_id}`;
                            return arr.findIndex((x) => `${x.relation_type || 'duplication'}:${x.to_type}:${x.to_id}` === key) === idx;
                          });
                          if (
                            incoming.length === 0 &&
                            outgoing.length === 0
                          ) {
                            return <span className="text-gray-400">-</span>;
                          }
                          const showChain = incoming.length > 0 && outgoing.length > 0;
                          return (
                            <div className="space-y-1">
                              {showChain ? (
                                <div className="rounded border border-slate-200 bg-slate-50 px-2 py-1">
                                  <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Chaîne</div>
                                  <div className="text-[11px] font-medium text-slate-700">
                                    {incoming.map((r) => formatLinkedBonDisplay(r.from_type, r.from_id)).join(', ')}
                                    {' -> '}
                                    {formatLinkedBonDisplay(type, bon.id)}
                                    {' -> '}
                                    {outgoing.map((r) => formatLinkedBonDisplay(r.to_type, r.to_id)).join(', ')}
                                  </div>
                                </div>
                              ) : null}
                              {incoming.map((r, idx) => (
                                <div key={`in-${idx}`} className="flex flex-col gap-0.5">
                                  <div className="flex items-center gap-1">
                                    <span className="inline-block px-1.5 py-0.5 text-[10px] bg-indigo-100 text-indigo-700 rounded">Ancien</span>
                                    <span className="text-gray-500">{formatLinkedBonDisplay(r.from_type, r.from_id)}</span>
                                  </div>
                                  <span className="text-[10px] text-gray-400">Duplique depuis ce bon</span>
                                </div>
                              ))}
                              {outgoing.map((r, idx) => (
                                <div key={`out-${idx}`} className="flex flex-col gap-0.5">
                                  <div className="flex items-center gap-1">
                                    <span className="inline-block px-1.5 py-0.5 text-[10px] bg-amber-100 text-amber-700 rounded">Nouveau</span>
                                    <span className="text-gray-500">{formatLinkedBonDisplay(r.to_type, r.to_id)}</span>
                                  </div>
                                  <span className="text-[10px] text-gray-400">Duplique vers ce bon</span>
                                </div>
                              ))}
                            </div>
                          );
                        })()}
                      </td>
                      <td className="px-4 py-2">
                        {bon?.livre === true || Number(bon?.livre) === 1 ? (
                          <span className="inline-flex items-center gap-1.5 rounded-full bg-green-100 px-2 py-1 text-xs font-semibold text-green-800">
                            <CheckCircle2 size={14} aria-hidden="true" />
                            true
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 rounded-full bg-gray-100 px-2 py-1 text-xs font-semibold text-gray-700">
                            <Package size={14} aria-hidden="true" />
                            false
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2">
                        <span className={`inline-flex items-center gap-2 px-2 py-1 text-xs font-semibold rounded-full ${getStatusClasses(bon.statut)}`}>
                          {getStatusIcon(bon.statut)}
                          {(bon.type === 'Ecommerce' || effectiveCurrentTab === 'Ecommerce') ? ecommerceStatusLabel(bon.statut) : bon.statut || '-'}
                        </span>
                      </td>
                      <td className="px-4 py-2">
                        {(() => {
                          const isEcom = effectiveCurrentTab === 'Ecommerce' || bon?.type === 'Ecommerce';
                          if (!isEcom) return <span className="text-gray-400">-</span>;
                          const bAny = bon as any;
                          const currentPs = String(bAny?.payment_status ?? bAny?.paymentStatus ?? '').trim().toLowerCase() as any;
                          const value: 'pending' | 'paid' | 'failed' | 'refunded' =
                            (['pending', 'paid', 'failed', 'refunded'].includes(currentPs) ? currentPs : 'pending');
                          return (
                            <select
                              value={value}
                              onChange={(e) => handleChangeEcommercePaymentStatus(bon, e.target.value as any)}
                              disabled={!canChangeEcommerceStatus}
                              className="w-full max-w-[160px] text-xs border border-gray-300 rounded px-2 py-1 bg-white disabled:opacity-60"
                              title={!canChangeEcommerceStatus ? 'Permission refusée' : 'Changer le statut de paiement'}
                            >
                              <option value="pending">En attente</option>
                              <option value="paid">Payé</option>
                              <option value="failed">Échoué</option>
                              <option value="refunded">Remboursé</option>
                            </select>
                          );
                        })()}
                      </td>
                      <td className="px-4 py-2 text-right">
                        <div className="bons-actions relative">
                          {deliveryAccess?.allowed && (() => {
                            const type = effectiveCurrentTab;
                            const queued = deliveryQueue.some(q => q.bon_type === type && Number(q.bon_id) === Number(bon.id));
                            return <button type="button" disabled={addingDelivery}
                              className={`rounded p-1 ${queued ? 'text-blue-700 bg-blue-50' : 'text-slate-600 hover:bg-blue-50'} disabled:opacity-50`}
                              title={queued ? 'Voir dans les livraisons' : 'Ajouter à la livraison'}
                              aria-label={queued ? 'Voir dans les livraisons' : 'Ajouter à la livraison'}
                              onClick={async () => {
                                if (queued) { navigate('/livraisons'); return; }
                                try {
                                  await addDeliveryQueue({ bons: [{ bon_type: type, bon_id: Number(bon.id) }] }).unwrap();
                                  showSuccess('Bon ajouté à la liste des bons à livrer.');
                                } catch (error: any) { showError(error?.data?.message || 'Impossible d’ajouter ce bon.'); }
                              }}><Truck size={ACTION_ICON_SIZE} /></button>;
                          })()}
                          {isUnpaidComptantTab && canVerifyComptantPayment && isComptantPaymentPending(bon) && (
                            <button
                              type="button"
                              onClick={() => handleVerifyComptantPayment(bon)}
                              disabled={isVerifyingComptantPayment || isPreparingComptantVerification}
                              className="rounded p-1 text-purple-700 hover:bg-purple-50 hover:text-purple-900 disabled:opacity-50"
                              title="Payer le bon"
                              aria-label="Payer le bon"
                            >
                              <CheckCircle2 size={ACTION_ICON_SIZE} />
                            </button>
                          )}
                          {canMarkLivre && (() => {
                            const isLivre = bon?.livre === true || Number(bon?.livre) === 1;
                            const isUpdatingLivre = updatingLivreKeys.has(getLivreUpdateKey(bon));
                            const label = isLivre ? 'Marquer comme non livré' : 'Marquer comme livré';
                            return (
                              <button
                                type="button"
                                onClick={() => handleToggleLivre(bon)}
                                disabled={isUpdatingLivre}
                                className={`rounded p-1 transition-colors focus:outline-none focus:ring-2 focus:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50 ${
                                  isLivre
                                    ? 'text-green-600 hover:bg-green-50 hover:text-green-800 focus:ring-green-500'
                                    : 'text-amber-600 hover:bg-amber-50 hover:text-amber-800 focus:ring-amber-500'
                                }`}
                                title={isUpdatingLivre ? 'Mise à jour de la livraison…' : label}
                                aria-label={isUpdatingLivre ? 'Mise à jour de la livraison en cours' : label}
                                aria-busy={isUpdatingLivre}
                              >
                                <PackageCheck size={ACTION_ICON_SIZE} />
                              </button>
                            );
                          })()}
                          {/* Always visible: Print thermal */}
                          <button
                            onClick={() => { 
                              setSelectedBonForPrint(bon); 
                              setIsThermalPrintModalOpen(true); 
                            }}
                            className="text-purple-600 hover:text-purple-800"
                            data-badge="5cm"
                            title="Imprimer (Thermique 5cm)"
                          >
                            <Printer size={ACTION_ICON_SIZE} />
                          </button>
                          
                          {/* Always visible: Print PDF */}
                          <button
                            onClick={() => {
                              setSelectedBonForPDFPrint(bon);
                              setIsPrintModalOpen(true);
                            }}
                            className="text-green-600 hover:text-green-800"
                            data-badge="PDF"
                            title="Imprimer PDF"
                          >
                            <Printer size={ACTION_ICON_SIZE} />
                          </button>

                          {/* WhatsApp: bouton visible dans la colonne Actions */}
                          {SHOW_WHATSAPP_BUTTON && (() => {
                            const toPhone = resolveBonPhone(bon);
                            const bonKey = bon?.id != null ? String(bon.id) : '__unknown__';
                            const isSending = sendingWhatsAppId === bonKey;
                            return (
                              <button
                                onClick={() => toPhone ? handleSendWhatsAppFromRow(bon) : undefined}
                                className={`inline-flex items-center text-emerald-600 hover:text-emerald-800 ${isSending ? 'opacity-60 cursor-not-allowed' : ''} ${!toPhone ? 'opacity-40 cursor-not-allowed' : ''}`}
                                title={!toPhone ? 'Numéro introuvable' : (isSending ? 'Envoi en cours...' : 'Envoyer WhatsApp')}
                                disabled={isSending || !toPhone}
                                aria-busy={isSending}
                              >
                                <Send size={ACTION_ICON_SIZE} />
                              </button>
                            );
                          })()}

                          {((effectiveCurrentTab === 'Ecommerce' || bon?.type === 'Ecommerce') && canManageEcommerce) && <button type="button" onClick={() => openEcommerceRemiseEditor(bon)} className="text-purple-600 hover:text-purple-800" title="Modifier les remises" aria-label="Modifier les remises"><Percent size={ACTION_ICON_SIZE} /></button>}
                          {/* Ecommerce: always visible confirm icon (others in 3-dot menu) */}
                          {(() => {
                            const isEcom = effectiveCurrentTab === 'Ecommerce' || bon?.type === 'Ecommerce';
                            if (!isEcom || !canChangeEcommerceStatus) return null;
                            const s = getEcommerceStatusValue(bon);
                            if (s !== 'pending') return null;
                            return (
                              <button
                                onClick={() => handleChangeEcommerceStatus(bon, 'confirmed')}
                                className="text-emerald-600 hover:text-emerald-800"
                                title="Confirmer (E-commerce)"
                              >
                                <CheckCircle2 size={ACTION_ICON_SIZE} />
                              </button>
                            );
                          })()}

                          {/* Avoir e-commerce: always visible validate + back-to-pending */}
                          {(() => {
                            const isAvoirEcom = effectiveCurrentTab === 'AvoirEcommerce' || bon?.type === 'AvoirEcommerce';
                            if (!isAvoirEcom) return null;
                            // UI restriction already hides this tab for non-PDG, but keep it safe.
                            if (currentUser?.role !== 'PDG') return null;
                            if (bon.statut === 'Annulé') return null;
                            const isUpdatingStatus = updatingStatusKeys.has(getStatusUpdateKey(bon));

                            return (
                              <>
                                {bon.statut !== 'Validé' && (
                                  <button
                                    onClick={() => handleChangeStatus(bon, 'Validé')}
                                    disabled={isUpdatingStatus}
                                    className="text-emerald-600 hover:text-emerald-800 disabled:opacity-50 disabled:cursor-not-allowed"
                                    title="Valider (Avoir e-commerce)"
                                  >
                                    <CheckCircle2 size={ACTION_ICON_SIZE} />
                                  </button>
                                )}
                                {bon.statut === 'Validé' && (
                                  <button
                                    onClick={() => handleChangeStatus(bon, 'En attente')}
                                    disabled={isUpdatingStatus}
                                    className="text-yellow-600 hover:text-yellow-800 disabled:opacity-50 disabled:cursor-not-allowed"
                                    title="Revenir en attente (Avoir e-commerce)"
                                  >
                                    <Clock size={ACTION_ICON_SIZE} />
                                  </button>
                                )}
                              </>
                            );
                          })()}

                          {/* Bon Charge: direct back-to-pending action for validated bons */}
                          {(() => {
                            const isCharge = effectiveCurrentTab === 'Charge' || bon?.type === 'Charge';
                            const canChangeChargeStatus = currentUser?.role === 'PDG' || currentUser?.role === 'ManagerPlus';
                            const isValidated = String(bon?.statut || '').toLowerCase().includes('valid');
                            if (!isCharge || !canChangeChargeStatus || !isValidated) return null;

                            const isUpdatingStatus = updatingStatusKeys.has(getStatusUpdateKey(bon));

                            return (
                              <button
                                onClick={() => handleChangeStatus(bon, 'En attente')}
                                disabled={isUpdatingStatus}
                                className="text-yellow-600 hover:text-yellow-800 disabled:opacity-50 disabled:cursor-not-allowed"
                                title="Mettre en attente (Bon Charge)"
                              >
                                <Clock size={ACTION_ICON_SIZE} />
                              </button>
                            );
                          })()}
                          
                          {/* Validation icon - visible for authorized users and non-validated bons */}
                          {(() => {
                            // Don't show validation icon if already validated/accepted
                            if (bon.statut === 'Validé' || bon.statut === 'Accepté') return null;
                            
                            // Show validation icon for:
                            // - PDG and ManagerPlus on all relevant tabs
                            // - Manager on Commande & AvoirFournisseur only
                            const canValidate = currentUser?.role === 'PDG' || currentUser?.role === 'ManagerPlus' ||
                              (currentUser?.role === 'Manager' && (bon.type === 'Commande' || effectiveCurrentTab === 'Commande' || bon.type === 'AvoirFournisseur' || effectiveCurrentTab === 'AvoirFournisseur'));
                            
                            if (!canValidate) return null;
                            if ((effectiveCurrentTab === 'Charge' || bon?.type === 'Charge') && currentUser?.role !== 'PDG') return null;
                            
                            // Show validation for different tab types
                            const showForCommande = (effectiveCurrentTab === 'Commande' || (currentUser?.role === 'PDG' || currentUser?.role === 'ManagerPlus') && (effectiveCurrentTab === 'Sortie' || effectiveCurrentTab === 'Comptant' || effectiveCurrentTab === 'Charge' || effectiveCurrentTab === 'AvoirCharge'));
                            const showForAvoir = ((effectiveCurrentTab === 'AvoirFournisseur' && (isFullAccessManager || currentUser?.role === 'Manager')) || 
                              ((currentUser?.role === 'PDG' || currentUser?.role === 'ManagerPlus') && (effectiveCurrentTab === 'Avoir' || effectiveCurrentTab === 'AvoirCharge' || effectiveCurrentTab === 'AvoirFournisseur' || effectiveCurrentTab === 'AvoirComptant')));
                            const showForDevis = effectiveCurrentTab === 'Devis' && (currentUser?.role === 'PDG' || currentUser?.role === 'ManagerPlus');
                            
                            if (!showForCommande && !showForAvoir && !showForDevis) return null;
                            
                            const actionText = showForDevis ? 'Accepter' : 'Valider';
                            const statusToSet = showForDevis ? 'Accepté' : 'Validé';
                            const isUpdatingStatus = updatingStatusKeys.has(getStatusUpdateKey(bon));
                            
                            return (
                              <button
                                onClick={() => handleChangeStatus(bon, statusToSet)}
                                disabled={isUpdatingStatus}
                                className="text-emerald-600 hover:text-emerald-800 disabled:opacity-50 disabled:cursor-not-allowed"
                                title={actionText}
                              >
                                <CheckCircle2 size={ACTION_ICON_SIZE} />
                              </button>
                            );
                          })()}
                          
                          {/* Edit icon - visible for authorized users and editable bons */}
                          {(() => {
                            // Block editing for validated bons (all users)
                            if (bon.statut === 'Validé') return null;
                            
                            // Don't show edit for cancelled bons
                            if (bon.statut === 'Annulé') return null;
                            
                            const isEcom = effectiveCurrentTab === 'Ecommerce' || bon?.type === 'Ecommerce';
                            if (isEcom && !['pending', 'confirmed', 'processing'].includes(getEcommerceStatusValue(bon))) return null;
                            const canOpenEditModal = isEcom ? canManageEcommerce : (canEditOwnCommercialBon(currentUser, bon) || canModifyBons(currentUser, effectiveCurrentTab) || isEmployee26CommandeOverride || isChefChauffeur);
                            return canOpenEditModal ? (
                              <button
                                onClick={() => {
                                  // Double-check validation status before opening modal
                                  if (bon.statut === 'Validé') {
                                    showError('Impossible de modifier un bon validé.');
                                    return;
                                  }
                                  if (isEcom) {
                                    setEcommerceEditId(Number(bon.id));
                                    return;
                                  }
                                  openEditPage(bon);
                                }}
                                className="text-blue-600 hover:text-blue-800"
                                title={isChefChauffeur ? 'Modifier (quantité seulement)' : 'Modifier'}
                              >
                                <Edit size={ACTION_ICON_SIZE} />
                              </button>
                            ) : null;
                          })()}
                          
                          {/* Eye icon - visible directly for non-PDG/non-ManagerPlus roles */}
                          {currentUser?.role !== 'PDG' && currentUser?.role !== 'ManagerPlus' && (
                            <button
                              onClick={() => { setSelectedBon(bon); setIsViewModalOpen(true); }}
                              className="text-gray-600 hover:text-gray-800"
                              title="Voir"
                            >
                              <Eye size={ACTION_ICON_SIZE} />
                            </button>
                          )}

                          {/* Duplication directe pour les managers */}
                          {(isManager || currentUser?.role === 'ManagerPlus') && canDuplicateBon(bon) && (
                            <button
                              type="button"
                              onClick={() => openDuplicateModal(bon)}
                              className="text-pink-600 hover:text-pink-800"
                              title="Dupliquer le bon"
                              aria-label="Dupliquer le bon"
                            >
                              <Copy size={ACTION_ICON_SIZE} />
                            </button>
                          )}

                          {/* 3-dot menu for other actions */}
                          <div className="relative" ref={openMenuBonId === String(bon.id) ? menuRef : null}>
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                const next = openMenuBonId === String(bon.id) ? null : String(bon.id);
                                setOpenMenuBonId(next);
                                if (next) {
                                  setMenuAnchorEl(e.currentTarget as HTMLElement);
                                } else {
                                  setMenuAnchorEl(null);
                                  setMenuPosition(null);
                                }
                              }}
                              className="text-gray-600 hover:text-gray-800 p-1 rounded hover:bg-gray-100"
                              title="Plus d'actions"
                            >
                              <MoreHorizontal size={ACTION_ICON_SIZE} />
                            </button>
                            
                            {/* Popup menu */}
                            {openMenuBonId === String(bon.id) && menuPosition && createPortal(
                              <>
                                {/* Backdrop to guarantee click-outside works even inside scroll containers */}
                                <div
                                  className="fixed inset-0 z-[10040]"
                                  onClick={() => { setOpenMenuBonId(null); setMenuAnchorEl(null); setMenuPosition(null); }}
                                />
                                {/* Fullscreen layer for absolute positioning */}
                                <div className="fixed inset-0 z-[10050] pointer-events-none">
                                  <div
                                    ref={(element) => {
                                      (menuRef as React.MutableRefObject<HTMLDivElement | null>).current = element;
                                      // Focus sur la première action à l'ouverture (navigation au clavier).
                                      if (element && !element.contains(document.activeElement)) {
                                        element.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true });
                                      }
                                    }}
                                    role="menu"
                                    aria-label="Plus d'actions"
                                    className="bons-more-menu absolute pointer-events-auto"
                                    style={{ top: menuPosition.top, left: menuPosition.left, transform: 'translateX(-100%)' }}
                                    onKeyDown={(event) => {
                                      const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
                                      const index = items.indexOf(document.activeElement as HTMLButtonElement);
                                      if (event.key === 'Escape') {
                                        event.preventDefault();
                                        setOpenMenuBonId(null); setMenuAnchorEl(null); setMenuPosition(null);
                                      } else if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
                                        event.preventDefault();
                                        items[(index + 1) % items.length]?.focus();
                                      } else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
                                        event.preventDefault();
                                        items[(index - 1 + items.length) % items.length]?.focus();
                                      } else if (event.key === 'Home') {
                                        event.preventDefault(); items[0]?.focus();
                                      } else if (event.key === 'End') {
                                        event.preventDefault(); items[items.length - 1]?.focus();
                                      }
                                    }}
                                  >
                                    <div className="flex flex-col gap-1">
                                  {/* Status-change actions */}
                                  {(() => {
                                    const isEcom = effectiveCurrentTab === 'Ecommerce' || bon?.type === 'Ecommerce';
                                    if (!isEcom || !canChangeEcommerceStatus) return null;
                                    const current = getEcommerceStatusValue(bon);
                                    const actions: Array<{ status: any; title: string; cls: string; Icon: any }> = [
                                      { status: 'pending', title: ecommerceStatusLabel('pending'), cls: 'text-yellow-600 hover:bg-yellow-50 hover:text-yellow-800', Icon: Clock },
                                      { status: 'confirmed', title: ecommerceStatusLabel('confirmed'), cls: 'text-emerald-600 hover:bg-emerald-50 hover:text-emerald-800', Icon: CheckCircle2 },
                                      { status: 'processing', title: ecommerceStatusLabel('processing'), cls: 'text-blue-600 hover:bg-blue-50 hover:text-blue-800', Icon: Package },
                                      { status: 'shipped', title: ecommerceStatusLabel('shipped'), cls: 'text-indigo-600 hover:bg-indigo-50 hover:text-indigo-800', Icon: Truck },
                                      { status: 'delivered', title: ecommerceStatusLabel('delivered'), cls: 'text-green-600 hover:bg-green-50 hover:text-green-800', Icon: CheckCircle2 },
                                      { status: 'cancelled', title: ecommerceStatusLabel('cancelled'), cls: 'text-red-600 hover:bg-red-50 hover:text-red-800', Icon: XCircle },
                                      { status: 'refunded', title: ecommerceStatusLabel('refunded'), cls: 'text-purple-600 hover:bg-purple-50 hover:text-purple-800', Icon: RotateCcw },
                                    ];
                                    return (
                                      <div className="flex gap-1">
                                        {actions.map(({ status, title, cls, Icon }) => {
                                          if (!ecommerceNextStatuses[current]?.includes(String(status)) || (status === 'cancelled' && !canCancelBon)) return null;
                                          return (
                                            <button
                                              key={String(status)}
                                              onClick={() => {
                                                handleChangeEcommerceStatus(bon, status);
                                                setOpenMenuBonId(null);
                                              }}
                                              className={`p-2 rounded ${cls}`}
                                              title={`Changer statut: ${title}`}
                                            >
                                              <Icon size={16} />
                                            </button>
                                          );
                                        })}
                                      </div>
                                    );
                                  })()}

                                  {/* Status-change actions - Secondary actions only (En attente/Annuler) */}
                                  {(() => {
                                    if (isCommercialUser) {
                                      const own = effectiveCurrentTab === 'Sortie' ? Number(bon.is_commercial) === 1 && Number(bon.commercial_id) === Number(currentUser.id) : Number(bon.created_by) === Number(currentUser.id);
                                      if (!own || !['Brouillon', 'En attente'].includes(bon.statut)) return null;
                                      return <button onClick={() => { handleChangeStatus(bon, 'Annulé'); setOpenMenuBonId(null); }} className="p-2 text-red-600 hover:bg-red-50" title="Annuler mon bon"><XCircle size={ACTION_ICON_SIZE} /></button>;
                                    }
                                    // Full privileged actions for:
                                    //  - PDG and ManagerPlus on all relevant tabs
                                    //  - Manager on Commande & AvoirFournisseur (align backend)
                                    if (currentUser?.role === 'PDG' || currentUser?.role === 'ManagerPlus' || (currentUser?.role === 'Manager' && (bon.type === 'Commande' || effectiveCurrentTab === 'Commande' || bon.type === 'AvoirFournisseur' || effectiveCurrentTab === 'AvoirFournisseur'))) {
                                      return (
                                        <>
                                          {(effectiveCurrentTab === 'Commande' || (currentUser?.role === 'PDG' || currentUser?.role === 'ManagerPlus') && (effectiveCurrentTab === 'Sortie' || effectiveCurrentTab === 'Comptant' || effectiveCurrentTab === 'Charge')) && (
                                            <div className="flex gap-1">
                                              {/* Show "En attente" only if not already "En attente" */}
                                              {bon.statut !== 'En attente' && (
                                                <button 
                                                  onClick={() => { handleChangeStatus(bon, 'En attente'); setOpenMenuBonId(null); }}
                                                  className="p-2 text-yellow-600 hover:bg-yellow-50 hover:text-yellow-800 rounded"
                                                  title="Mettre En attente"
                                                >
                                                  <Clock size={16} />
                                                </button>
                                              )}
                                              {/* Show "Annuler" only if not already "Annulé" or "Validé" */}
                                              {bon.statut !== 'Annulé' && bon.statut !== 'Validé' && (
                                                <button 
                                                  onClick={() => { handleChangeStatus(bon, 'Annulé'); setOpenMenuBonId(null); }}
                                                  className="p-2 text-red-600 hover:bg-red-50 hover:text-red-800 rounded"
                                                  title="Annuler"
                                                >
                                                  <XCircle size={16} />
                                                </button>
                                              )}
                                            </div>
                                          )}
                                          {(
                                            (effectiveCurrentTab === 'AvoirFournisseur' && (isFullAccessManager || currentUser?.role === 'Manager')) ||
                                            ((currentUser?.role === 'PDG' || currentUser?.role === 'ManagerPlus') && (effectiveCurrentTab === 'Avoir' || effectiveCurrentTab === 'AvoirCharge' || effectiveCurrentTab === 'AvoirFournisseur' || effectiveCurrentTab === 'AvoirComptant')) ||
                                            (canManageEcommerce && effectiveCurrentTab === 'AvoirEcommerce')
                                          ) && (
                                            <div className="flex gap-1">
                                              {/* Show "En attente" only if not already "En attente" */}
                                              {bon.statut !== 'En attente' && (
                                                <button 
                                                  onClick={() => { handleChangeStatus(bon, 'En attente'); setOpenMenuBonId(null); }}
                                                  className="p-2 text-yellow-600 hover:bg-yellow-50 hover:text-yellow-800 rounded"
                                                  title="Mettre en attente"
                                                >
                                                  <Clock size={16} />
                                                </button>
                                              )}
                                              {/* Show "Annuler" only if not already "Annulé" or "Validé" */}
                                              {bon.statut !== 'Annulé' && bon.statut !== 'Validé' && (
                                                <button 
                                                  onClick={() => { handleChangeStatus(bon, 'Annulé'); setOpenMenuBonId(null); }}
                                                  className="p-2 text-red-600 hover:bg-red-50 hover:text-red-800 rounded"
                                                  title="Annuler l'avoir"
                                                >
                                                  <XCircle size={16} />
                                                </button>
                                              )}
                                            </div>
                                          )}
                                          {effectiveCurrentTab === 'Devis' && currentUser?.role === 'PDG' && (
                                            <div className="flex gap-1">
                                              {/* Show "En attente" only if not already "En attente" */}
                                              {bon.statut !== 'En attente' && (
                                                <button 
                                                  onClick={() => { handleChangeStatus(bon, 'En attente'); setOpenMenuBonId(null); }}
                                                  className="p-2 text-yellow-600 hover:bg-yellow-50 hover:text-yellow-800 rounded"
                                                  title="Mettre En attente"
                                                >
                                                  <Clock size={16} />
                                                </button>
                                              )}
                                              {/* Show "Annuler" only if not already "Annulé" or "Validé" */}
                                              {bon.statut !== 'Annulé' && bon.statut !== 'Validé' && (
                                                <button 
                                                  onClick={() => { handleChangeStatus(bon, 'Annulé'); setOpenMenuBonId(null); }}
                                                  className="p-2 text-red-600 hover:bg-red-50 hover:text-red-800 rounded"
                                                  title="Annuler le devis"
                                                >
                                                  <XCircle size={16} />
                                                </button>
                                              )}
                                            </div>
                                          )}
                                        </>
                                      );
                                    }
                                    if (isEmployee && !isEmployee26CommandeOverride) {
                                      if (canReopenValidated && !canCancelBon) {
                                        const type = String(bon.type || effectiveCurrentTab);
                                        if (['Devis', 'Ecommerce'].includes(type) || bon.statut === 'En attente' || bon.statut === 'Annulé') return null;
                                        return <button
                                          type="button"
                                          onClick={() => { handleChangeStatus(bon, 'En attente'); setOpenMenuBonId(null); }}
                                          className="p-2 text-yellow-600 hover:bg-yellow-50 hover:text-yellow-800 rounded"
                                          title="Remettre en attente"
                                        ><Clock size={16} /></button>;
                                      }
                                      return (
                                        <>
                                          {(effectiveCurrentTab === 'Commande' || effectiveCurrentTab === 'Sortie' || effectiveCurrentTab === 'Comptant' || effectiveCurrentTab === 'Devis') && bon.statut !== 'Validé' && (
                                            <div className="flex gap-1">
                                              <button 
                                                onClick={() => { handleChangeStatus(bon, 'En attente'); setOpenMenuBonId(null); }}
                                                className="p-2 text-yellow-600 hover:bg-yellow-50 hover:text-yellow-800 rounded"
                                                title="Mettre En attente"
                                              >
                                                <Clock size={16} />
                                              </button>
                                              <button 
                                                onClick={() => { handleChangeStatus(bon, 'Annulé'); setOpenMenuBonId(null); }}
                                                className="p-2 text-red-600 hover:bg-red-50 hover:text-red-800 rounded"
                                                title="Annuler"
                                              >
                                                <XCircle size={16} />
                                              </button>
                                            </div>
                                          )}
                                          {(effectiveCurrentTab === 'Avoir' || effectiveCurrentTab === 'AvoirCharge' || effectiveCurrentTab === 'AvoirFournisseur' || effectiveCurrentTab === 'AvoirComptant' || effectiveCurrentTab === 'AvoirEcommerce') && bon.statut !== 'Validé' && (
                                            <div className="flex gap-1">
                                              <button 
                                                onClick={() => { handleChangeStatus(bon, 'En attente'); setOpenMenuBonId(null); }}
                                                className="p-2 text-yellow-600 hover:bg-yellow-50 hover:text-yellow-800 rounded"
                                                title="Remettre En attente"
                                              >
                                                <Clock size={16} />
                                              </button>
                                              <button 
                                                onClick={() => { handleChangeStatus(bon, 'Annulé'); setOpenMenuBonId(null); }}
                                                className="p-2 text-red-600 hover:bg-red-50 hover:text-red-800 rounded"
                                                title="Annuler l'avoir"
                                              >
                                                <XCircle size={16} />
                                              </button>
                                            </div>
                                          )}
                                        </>
                                      );
                                    }

                                    // ChefChauffeur: secondary actions only (En attente / Annuler) on non-validé bons
                                    if (isChefChauffeur && bon.statut !== 'Validé') {
                                      const isDocTab = (
                                        effectiveCurrentTab === 'Commande' ||
                                        effectiveCurrentTab === 'Sortie' ||
                                        effectiveCurrentTab === 'Comptant' ||
                                        effectiveCurrentTab === 'Devis' ||
                                        effectiveCurrentTab === 'Avoir' ||
                                        effectiveCurrentTab === 'AvoirCharge' ||
                                        effectiveCurrentTab === 'AvoirFournisseur' ||
                                        effectiveCurrentTab === 'AvoirComptant' ||
                                        effectiveCurrentTab === 'AvoirEcommerce' ||
                                        effectiveCurrentTab === 'Vehicule'
                                      );
                                      if (!isDocTab) return null;
                                      return (
                                        <div className="flex gap-1">
                                          <button
                                            onClick={() => { handleChangeStatus(bon, 'En attente'); setOpenMenuBonId(null); }}
                                            className="p-2 text-yellow-600 hover:bg-yellow-50 hover:text-yellow-800 rounded"
                                            title="Mettre En attente"
                                          >
                                            <Clock size={16} />
                                          </button>
                                          {bon.statut !== 'Annulé' && (
                                            <button
                                              onClick={() => { handleChangeStatus(bon, 'Annulé'); setOpenMenuBonId(null); }}
                                              className="p-2 text-red-600 hover:bg-red-50 hover:text-red-800 rounded"
                                              title="Annuler"
                                            >
                                              <XCircle size={16} />
                                            </button>
                                          )}
                                        </div>
                                      );
                                    }

                                    // Managers (other tabs) limited: can only Annuler if not already cancelled or validated
                                    if (isManager && bon.statut !== 'Annulé' && bon.statut !== 'Validé') {
                                      return (
                                        <button 
                                          onClick={() => { handleChangeStatus(bon, 'Annulé'); setOpenMenuBonId(null); }}
                                          className="p-2 text-red-600 hover:bg-red-50 hover:text-red-800 rounded"
                                          title="Annuler"
                                        >
                                          <XCircle size={16} />
                                        </button>
                                      );
                                    }
                                    return null;
                                  })()}

                                  {/* Other actions */}
                                  <div className="flex gap-1">
                                    {effectiveCurrentTab === 'Comptant' && Number((bon as any)?.reste ?? 0) > 0 && (
                                      <button
                                        onClick={() => {
                                          openComptantPaymentsModal(bon);
                                          setOpenMenuBonId(null);
                                        }}
                                        className="p-2 text-emerald-600 hover:bg-emerald-50 hover:text-emerald-800 rounded"
                                        title="Paiements du bon"
                                      >
                                        <Plus size={16} />
                                      </button>
                                    )}
                                    {/* Audit history */}
                                    {(currentUser?.role === 'PDG' || currentUser?.role === 'ManagerPlus' || (currentUser?.role === 'Manager' && (bon.type === 'Commande' || effectiveCurrentTab === 'Commande' || bon.type === 'AvoirFournisseur' || effectiveCurrentTab === 'AvoirFournisseur'))) && (
                                      <button
                                        onClick={() => {
                                          const t = tableForType(bon.type || effectiveCurrentTab);
                                          if (t) navigate(`/audit?mode=group&t=${encodeURIComponent(t)}&id=${encodeURIComponent(String(bon.id))}&details=1`);
                                          setOpenMenuBonId(null);
                                        }}
                                        className="p-2 text-indigo-600 hover:bg-indigo-50 hover:text-indigo-800 rounded"
                                        title="Voir l'historique d'audit"
                                      >
                                        <Clock size={16} />
                                      </button>
                                    )}

                                    {/* Ecommerce: create credit note */}
                                    {(effectiveCurrentTab === 'Ecommerce' || bon?.type === 'Ecommerce') && canManageEcommerce && (
                                      <button
                                        onClick={() => {
                                          handleCreateEcommerceAvoir(bon);
                                          setOpenMenuBonId(null);
                                        }}
                                        className="p-2 text-purple-600 hover:bg-purple-50 hover:text-purple-800 rounded"
                                        title="Créer un avoir e-commerce"
                                      >
                                        <RotateCcw size={16} />
                                      </button>
                                    )}
                                    
                                    {/* View - only in menu for PDG/ManagerPlus (others have it directly visible) */}
                                    {(currentUser?.role === 'PDG' || currentUser?.role === 'ManagerPlus') && (
                                      <button
                                        onClick={() => { setSelectedBon(bon); setIsViewModalOpen(true); setOpenMenuBonId(null); }}
                                        className="p-2 text-gray-600 hover:bg-gray-50 hover:text-gray-800 rounded"
                                        title="Voir"
                                      >
                                        <Eye size={16} />
                                      </button>
                                    )}
                                    
                                    {/* Duplicate - Only for non-cancelled bons */}
                                    {currentUser?.role === 'PDG' && canDuplicateBon(bon) && (
                                      <button
                                        onClick={() => {
                                          openDuplicateModal(bon);
                                          setOpenMenuBonId(null);
                                        }}
                                        className="p-2 text-pink-600 hover:bg-pink-50 hover:text-pink-800 rounded"
                                        title="Dupliquer le bon"
                                      >
                                        <Copy size={16} />
                                      </button>
                                    )}
                                    
                                    {/* Delete - Only PDG and only for non-validated bons */}
                                    {currentUser?.role === 'PDG' && bon.statut !== 'Validé' && bon.statut !== 'Accepté' && (
                                      <button
                                        onClick={() => { handleDelete(bon); setOpenMenuBonId(null); }}
                                        className="p-2 text-red-600 hover:bg-red-50 hover:text-red-800 rounded"
                                        title="Supprimer"
                                      >
                                        <Trash2 size={16} />
                                      </button>
                                    )}
                                  </div>
                                </div>
                              </div>
                              </div>
                          </>,
                          document.body
                        )}
                          </div>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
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
                    className={`px-3 py-2 border rounded-md ${
                      currentPage === pageNum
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

        {chargeForPayments && <ChargePaymentsModal bon={chargeForPayments} onClose={() => setChargeForPayments(null)} onUpdated={() => { void refetchBons(); }} />}
        {isComptantPaymentsModalOpen && selectedComptantForPayments && (
          <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
            <div className="bg-white rounded-lg w-full max-w-3xl max-h-[90vh] overflow-y-auto p-6">
              <div className="flex justify-between items-center mb-4">
                <div>
                  <h2 className="text-lg font-semibold">Paiements bon comptant non payé</h2>
                  <div className="text-sm text-gray-500">{getDisplayNumero(selectedComptantForPayments)} • {getContactName(selectedComptantForPayments)}</div>
                </div>
                <button onClick={closeComptantPaymentsModal} className="text-gray-500 hover:text-gray-700">
                  <XCircle size={20} />
                </button>
              </div>

              {(() => {
                const paymentRows = getComptantPaymentRows(comptantPayments as any[]);
                const paidTotal = getComptantPaidAmount(selectedComptantForPayments, paymentRows);
                return (
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-5">
                    <div className="rounded-lg border border-gray-200 p-3">
                      <div className="text-xs text-gray-500">Montant total</div>
                      <div className="text-lg font-semibold text-gray-900">{formatNumber4(computeMontantTotal(selectedComptantForPayments))} DH</div>
                    </div>
                    <div className="rounded-lg border border-gray-200 p-3">
                      <div className="text-xs text-gray-500">Montant payé</div>
                      <div className="text-lg font-semibold text-emerald-700">{formatNumber4(paidTotal)} DH</div>
                      {paymentRows.length > 1 && (
                        <div className="mt-2 space-y-1 border-t border-emerald-100 pt-2">
                          {paymentRows.map((payment: any) => (
                            <div key={payment.id} className="flex items-center justify-between gap-2 text-xs text-gray-600">
                              <span className="truncate">{formatDateTimeWithHour(payment.date_paiement)}</span>
                              <span className="font-semibold text-emerald-700 whitespace-nowrap">{formatNumber4(payment.montant)} DH</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="rounded-lg border border-gray-200 p-3">
                      <div className="text-xs text-gray-500">Reste</div>
                      <div className="text-lg font-semibold text-orange-700">{formatNumber4(Number(selectedComptantForPayments?.reste || 0))} DH</div>
                    </div>
                  </div>
                );
              })()}

              {isComptantPaymentPending(selectedComptantForPayments) ? (
                <p className="mb-5 rounded-lg bg-purple-100 p-3 text-sm font-medium text-purple-800">
                  Le montant est réglé en totalité. Le bon attend la vérification du règlement.
                </p>
              ) : <div className="rounded-lg border border-blue-100 bg-blue-50/40 p-4 mb-5">
                <div className="text-sm font-medium text-gray-800 mb-3">Ajouter un paiement</div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <input
                    type="number"
                    min="0"
                    max={Math.max(0, Number((computeMontantTotal(selectedComptantForPayments) - getComptantPaidAmount(selectedComptantForPayments, comptantPayments as any[])).toFixed(2)))}
                    step="0.01"
                    value={newComptantPaymentAmount}
                    onChange={(e) => setNewComptantPaymentAmount(e.target.value)}
                    className="w-full px-3 py-2 border border-gray-300 rounded-md"
                    placeholder="Montant"
                  />
                  <input
                    type="datetime-local"
                    value={newComptantPaymentDate}
                    onChange={(e) => setNewComptantPaymentDate(e.target.value)}
                    className="w-full px-3 py-2 border border-gray-300 rounded-md"
                  />
                  <select
                    value={newComptantPaymentMode}
                    onChange={event => setNewComptantPaymentMode(event.target.value)}
                    required
                    aria-label="Mode de paiement"
                    className="w-full px-3 py-2 border border-gray-300 rounded-md"
                  >
                    <option value="" disabled>Choisir un mode de paiement</option>
                    <option value="Espèces">Espèces</option>
                    <option value="Virement">Virement</option>
                    <option value="TPE">TPE</option>
                  </select>
                  <input
                    type="text"
                    value={newComptantPaymentNote}
                    onChange={(e) => setNewComptantPaymentNote(e.target.value)}
                    className="w-full px-3 py-2 border border-gray-300 rounded-md"
                    placeholder="Note"
                  />
                </div>
                <div className="mt-3 flex justify-end">
                  <button
                    onClick={handleCreateComptantPayment}
                    disabled={isCreatingComptantPayment}
                    className="px-4 py-2 bg-emerald-600 text-white rounded-md hover:bg-emerald-700 disabled:opacity-60"
                  >
                    Ajouter paiement
                  </button>
                </div>
              </div>}

              <div className="border border-gray-200 rounded-lg overflow-hidden">
                <table className="min-w-full divide-y divide-gray-200">
                  <thead className="bg-gray-50">
                    <tr>
                      <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase">Date</th>
                      <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase">Montant</th>
                      <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase">Mode de paiement</th>
                      <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase">Note</th>
                      <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-200 bg-white">
                    {(comptantPayments as any[]).length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-4 py-4 text-sm text-gray-500">Aucun paiement enregistré pour ce bon.</td>
                      </tr>
                    ) : (
                      (comptantPayments as any[]).map((payment: any) => (
                        <tr key={payment.id}>
                          <td className="px-4 py-3 text-sm text-gray-700">{formatDateTimeWithHour(payment.date_paiement)}</td>
                          <td className="px-4 py-3 text-sm font-semibold text-emerald-700">{formatNumber4(Number(payment.montant || 0))} DH</td>
                          <td className="px-4 py-3 text-sm text-gray-700">{payment.mode_paiement || 'Mode non renseigné'}</td>
                          <td className="px-4 py-3 text-sm text-gray-700">{payment.note || '-'}</td>
                          <td className="px-4 py-3 text-right">
                            {currentUser?.role === 'PDG' && (
                              <button
                                onClick={() => handleDeleteComptantPayment(Number(payment.id))}
                                className="text-red-600 hover:text-red-800"
                                title="Supprimer paiement"
                              >
                                <Trash2 size={16} />
                              </button>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
              {canVerifyComptantPayment && isComptantPaymentPending(selectedComptantForPayments) && (
                <div className="mt-5 flex justify-end">
                  <button
                    type="button"
                  onClick={() => handleVerifyComptantPayment()}
                    disabled={isFetchingComptantPayments || !getComptantPaymentRows(comptantPayments).length || isVerifyingComptantPayment || isPreparingComptantVerification}
                    className="rounded-md bg-purple-700 px-4 py-2 text-sm font-semibold text-white hover:bg-purple-800 disabled:opacity-60"
                  >
                    Vérifier le règlement
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Modal de création/édition */}
        {isCreateModalOpen && selectedBon && String(selectedBon?.type || effectiveCurrentTab) === 'Charge' ? (
          <ChargeEditFormModal
            key={`charge-${bonFormKey}`}
            isOpen={isCreateModalOpen}
            onClose={() => setIsCreateModalOpen(false)}
            initialValues={selectedBon}
            onBonAdded={(newBon) => {
              const labelTab = String(newBon?.type || effectiveCurrentTab);
              showSuccess(`${labelTab} ${getDisplayNumero(newBon)} mis Ã  jour avec succÃ¨s!`);
              setIsCreateModalOpen(false);
              setSelectedBon(null);
              refreshBonsPageKeepingPosition();
            }}
          />
        ) : isCreateModalOpen && (
          <BonFormModal
            key={bonFormKey}
            isOpen={isCreateModalOpen}
            onClose={() => setIsCreateModalOpen(false)}
            commercialMode={currentTab === 'Commercial'}
            currentTab={effectiveCurrentTab as any}
            comptantPartialPaymentMode={isUnpaidComptantTab ? 'required' : 'hidden'}
            defaultVendreAuFournisseur={currentTab === 'VendreFournisseur' || currentTab === 'AvoirVendreFournisseur'}
            initialValues={selectedBon || undefined}
            onBonAdded={(newBon) => {
              // Le bon est automatiquement ajouté au store Redux
              const labelTab = String(newBon?.type || effectiveCurrentTab);
              showSuccess(`${labelTab} ${getDisplayNumero(newBon)} ${selectedBon ? 'mis à jour' : 'créé'} avec succès!`);
              setIsCreateModalOpen(false);
              setSelectedBon(null);
              if (newBon?.type && newBon.type !== effectiveCurrentTab) {
                setCurrentTab(newBon.type);
              }
              if (selectedBon) {
                refreshBonsPageKeepingPosition();
              } else {
                refreshFirstBonsPageAfterCreate();
              }
            }}
          />
        )}

        {/* Scanner de codes-barres (reste ouvert entre deux bons) */}
        {isScannerOpen && (
          <Suspense fallback={null}>
            <BonBarcodeScanner onClose={() => setIsScannerOpen(false)} onSaved={refreshBonsPageKeepingPosition} />
          </Suspense>
        )}

        {/* Modal de visualisation */}
        {isViewModalOpen && selectedBon && (
          <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
            <div className="bg-white rounded-lg p-6 w-full max-w-4xl max-h-[90vh] overflow-y-auto">
              <div className="flex justify-between items-center mb-4">
                <h2 className="text-lg font-semibold">Détails du Bon {getDisplayNumero(selectedBon)}</h2>
                <button
                  onClick={() => setIsViewModalOpen(false)}
                  className="text-gray-400 hover:text-gray-600"
                >
                  ✕
                </button>
              </div>
              <BonModificationNote id={Number(selectedBon.id)} type={selectedBon.type || effectiveCurrentTab} />
              {currentUser?.role === 'PDG' && (
                <div className="mb-3">
                  <button
                    onClick={() => {
                      const t = tableForType(selectedBon.type || effectiveCurrentTab);
                      if (t) navigate(`/audit?mode=group&t=${encodeURIComponent(t)}&id=${encodeURIComponent(String(selectedBon.id))}&details=1`);
                    }}
                    className="inline-flex items-center gap-2 px-3 py-1 rounded bg-indigo-600 text-white hover:bg-indigo-700"
                  >
                    <Clock size={16} /> Voir l'historique d'audit
                  </button>
                </div>
              )}
              
              {selectedBon && (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <p className="text-sm font-semibold text-gray-600">Numéro:</p>
                      <p className="text-lg">{getDisplayNumero(selectedBon)}</p>
                    </div>
                    <div>
                      <p className="text-sm font-semibold text-gray-600">Type:</p>
                      <p className="text-lg">{getBonTypeLabel(selectedBon)}</p>
                    </div>
                    <div>
                      <p className="text-sm font-semibold text-gray-600">Date de création:</p>
                      <p className="text-lg">{formatDateTimeWithHour(selectedBon.created_at || selectedBon.date_creation)}</p>
                    </div>
                    <div>
                      <p className="text-sm font-semibold text-gray-600">Statut:</p>
                        <span className={`inline-flex items-center gap-2 px-3 py-1 text-sm font-semibold rounded-full ${getStatusClasses(selectedBon.statut)}`}>
                        {getStatusIcon(selectedBon.statut)}
                        {selectedBon.type === 'Ecommerce' ? ecommerceStatusLabel(selectedBon.statut) : selectedBon.statut}
                      </span>
                    </div>
                    <div>
                      <p className="text-sm font-semibold text-gray-600">Contact:</p>
                      <p className="text-lg">{getContactName(selectedBon)}</p>
                    </div>
                    <div>
                      <p className="text-sm font-semibold text-gray-600">Montant total:</p>
                      <p className="text-lg font-bold text-blue-600">{formatNumber4(computeMontantTotal(selectedBon))} DH</p>
                    </div>
                    <div>
                      <p className="text-sm font-semibold text-gray-600">Poids total:</p>
                      <p className="text-lg font-bold text-amber-600">{formatNumber4(computeTotalPoids(selectedBon))} kg</p>
                    </div>
                  </div>

                  {(selectedBon?.type === 'Ecommerce' || effectiveCurrentTab === 'Ecommerce') && (() => {
                    const raw = (selectedBon as any)?.ecommerce_raw ?? selectedBon;
                    const uid = raw?.user_id != null && raw?.user_id !== '' ? Number(raw.user_id) : null;
                    const contactFromUserId =
                      uid != null && Number.isFinite(uid)
                        ? (clients || []).find((c: any) => Number(c?.id) === uid)
                        : null;
                    return (
                      <div className="space-y-4">
                        {/* Numéro commande & Client */}
                        <div className="bg-gradient-to-r from-blue-50 to-indigo-50 border border-blue-100 rounded-xl p-4">
                          <h3 className="text-sm font-bold text-blue-800 uppercase tracking-wide mb-3 flex items-center gap-2">
                            <span className="w-2 h-2 bg-blue-500 rounded-full"></span>
                            Client & Commande
                          </h3>
                          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
                            <div>
                              <span className="text-gray-500">order_number</span>
                              <p className="font-semibold text-gray-900">{raw?.order_number || '-'}</p>
                            </div>
                            <div>
                              <span className="text-gray-500">user_id</span>
                              <p className="font-semibold text-gray-900">{raw?.user_id ?? '-'}</p>
                            </div>
                            <div className="md:col-span-2">
                              <span className="text-gray-500">Client (table contacts)</span>
                              <p className="font-semibold text-gray-900">
                                {contactFromUserId?.nom_complet
                                  ? String(contactFromUserId.nom_complet)
                                  : (uid != null ? 'Contact introuvable' : '-')}
                              </p>
                              {(contactFromUserId?.telephone || contactFromUserId?.email || contactFromUserId?.reference) && (
                                <p className="text-xs text-gray-600 mt-1">
                                  {[
                                    contactFromUserId?.reference ? `Ref: ${String(contactFromUserId.reference)}` : null,
                                    contactFromUserId?.telephone ? `Tel: ${String(contactFromUserId.telephone)}` : null,
                                    contactFromUserId?.email ? `Email: ${String(contactFromUserId.email)}` : null,
                                  ].filter(Boolean).join(' • ')}
                                </p>
                              )}
                              {contactFromUserId?.solde_cumule != null && (
                                <p className="text-xs text-gray-600 mt-1">
                                  Solde cumulé: {formatNumber4(contactFromUserId.solde_cumule)} DH
                                </p>
                              )}
                            </div>
                            <div>
                              <span className="text-gray-500">contact_nom_complet</span>
                              <p className="font-semibold text-gray-900">{raw?.contact_nom_complet || '-'}</p>
                            </div>
                            <div>
                              <span className="text-gray-500">customer_name</span>
                              <p className="font-semibold text-gray-900">{raw?.customer_name || '-'}</p>
                            </div>
                            <div>
                              <span className="text-gray-500">customer_email</span>
                              <p className="font-semibold text-gray-900 break-all">{raw?.customer_email || '-'}</p>
                            </div>
                            <div>
                              <span className="text-gray-500">customer_phone</span>
                              <p className="font-semibold text-gray-900">{raw?.customer_phone || '-'}</p>
                            </div>
                          </div>
                        </div>

                        {/* Adresse de livraison */}
                        <div className="bg-gradient-to-r from-green-50 to-emerald-50 border border-green-100 rounded-xl p-4">
                          <h3 className="text-sm font-bold text-green-800 uppercase tracking-wide mb-3 flex items-center gap-2">
                            <Truck size={14} />
                            Adresse de livraison
                          </h3>
                          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
                            <div className="col-span-2">
                              <span className="text-gray-500">shipping_address_line1</span>
                              <p className="font-semibold text-gray-900">{raw?.shipping_address_line1 || '-'}</p>
                            </div>
                            <div className="col-span-2">
                              <span className="text-gray-500">shipping_address_line2</span>
                              <p className="font-semibold text-gray-900">{raw?.shipping_address_line2 || '-'}</p>
                            </div>
                            <div>
                              <span className="text-gray-500">shipping_city</span>
                              <p className="font-semibold text-gray-900">{raw?.shipping_city || '-'}</p>
                            </div>
                            <div>
                              <span className="text-gray-500">shipping_state</span>
                              <p className="font-semibold text-gray-900">{raw?.shipping_state || '-'}</p>
                            </div>
                            <div>
                              <span className="text-gray-500">shipping_postal_code</span>
                              <p className="font-semibold text-gray-900">{raw?.shipping_postal_code || '-'}</p>
                            </div>
                            <div>
                              <span className="text-gray-500">shipping_country</span>
                              <p className="font-semibold text-gray-900">{raw?.shipping_country || '-'}</p>
                            </div>
                            <div>
                              <span className="text-gray-500">delivery_method</span>
                              <p className="font-semibold text-gray-900">{raw?.delivery_method || '-'}</p>
                            </div>
                            <div>
                              <span className="text-gray-500">pickup_location_id</span>
                              <p className="font-semibold text-gray-900">{raw?.pickup_location_id ?? '-'}</p>
                            </div>
                            {raw?.delivery_method !== 'pickup' && (
                              <div className="col-span-2 md:col-span-4">
                                <GoogleMapPreview
                                  lat={raw?.shipping_lat != null ? Number(raw.shipping_lat) : null}
                                  lng={raw?.shipping_lng != null ? Number(raw.shipping_lng) : null}
                                  address={[raw?.shipping_address_line1, raw?.shipping_city].filter(Boolean).join(', ')}
                                  label={raw?.shipping_lat != null && raw?.shipping_lng != null ? 'Localisation (point placé sur la carte)' : 'Rechercher l’adresse sur Maps'}
                                />
                              </div>
                            )}
                          </div>
                        </div>

                        {/* Montants */}
                        <div className="bg-gradient-to-r from-amber-50 to-yellow-50 border border-amber-100 rounded-xl p-4">
                          <h3 className="text-sm font-bold text-amber-800 uppercase tracking-wide mb-3 flex items-center gap-2">
                            <span className="w-2 h-2 bg-amber-500 rounded-full"></span>
                            Montants
                          </h3>
                          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
                            <div>
                              <span className="text-gray-500">subtotal</span>
                              <p className="font-semibold text-gray-900">{raw?.subtotal != null ? `${formatNumber4(raw.subtotal)} DH` : '-'}</p>
                            </div>
                            <div>
                              <span className="text-gray-500">tax_amount</span>
                              <p className="font-semibold text-gray-900">{raw?.tax_amount != null ? `${formatNumber4(raw.tax_amount)} DH` : '-'}</p>
                            </div>
                            <div>
                              <span className="text-gray-500">shipping_cost</span>
                              <p className="font-semibold text-gray-900">{raw?.shipping_cost != null ? `${formatNumber4(raw.shipping_cost)} DH` : '-'}</p>
                            </div>
                            <div>
                              <span className="text-gray-500">discount_amount</span>
                              <p className="font-semibold text-gray-900">{raw?.discount_amount != null ? `${formatNumber4(raw.discount_amount)} DH` : '-'}</p>
                            </div>
                            <div>
                              <span className="text-gray-500">promo_code</span>
                              <p className="font-semibold text-gray-900">{raw?.promo_code || '-'}</p>
                            </div>
                            <div>
                              <span className="text-gray-500">promo_discount_amount</span>
                              <p className="font-semibold text-gray-900">{raw?.promo_discount_amount != null ? `${formatNumber4(raw.promo_discount_amount)} DH` : '-'}</p>
                            </div>
                            <div className="col-span-2">
                              <span className="text-gray-500">total_amount</span>
                              <p className="font-bold text-blue-700 text-lg">{raw?.total_amount != null ? `${formatNumber4(raw.total_amount)} DH` : '-'}</p>
                            </div>
                          </div>
                        </div>

                        {/* Paiement & Solde */}
                        <div className="bg-gradient-to-r from-cyan-50 to-sky-50 border border-cyan-100 rounded-xl p-4">
                          <h3 className="text-sm font-bold text-cyan-800 uppercase tracking-wide mb-3 flex items-center gap-2">
                            <span className="w-2 h-2 bg-cyan-500 rounded-full"></span>
                            Paiement & Solde
                          </h3>
                          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
                            <div>
                              <span className="text-gray-500">payment_method</span>
                              <p className="font-semibold text-gray-900">{raw?.payment_method || '-'}</p>
                            </div>
                            <div>
                              <span className="text-gray-500">payment_status</span>
                              <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-semibold ${
                                raw?.payment_status === 'paid' ? 'bg-green-100 text-green-800' :
                                raw?.payment_status === 'pending' ? 'bg-yellow-100 text-yellow-800' :
                                'bg-gray-100 text-gray-800'
                              }`}>{ecommercePaymentLabel(raw?.payment_status)}</span>
                            </div>
                            <div>
                              <span className="text-gray-500">is_solde</span>
                              <p className="font-semibold text-gray-900">{raw?.is_solde != null ? (raw.is_solde ? 'Oui' : 'Non') : '-'}</p>
                            </div>
                            <div>
                              <span className="text-gray-500">solde_amount</span>
                              <p className="font-semibold text-gray-900">{raw?.solde_amount != null ? `${formatNumber4(raw.solde_amount)} DH` : '-'}</p>
                            </div>
                          </div>
                        </div>

                        {/* Remise (fidélité) */}
                        <div className="bg-gradient-to-r from-pink-50 to-rose-50 border border-pink-100 rounded-xl p-4">
                          <h3 className="text-sm font-bold text-pink-800 uppercase tracking-wide mb-3 flex items-center gap-2">
                            <span className="w-2 h-2 bg-pink-500 rounded-full"></span>
                            Remise (fidélité)
                          </h3>
                          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
                            <div>
                              <span className="text-gray-500">remise_used_amount</span>
                              <p className="font-semibold text-gray-900">{raw?.remise_used_amount != null ? `${formatNumber4(raw.remise_used_amount)} DH` : '-'}</p>
                            </div>
                            <div>
                              <span className="text-gray-500">remise_earned_amount</span>
                              <p className="font-semibold text-gray-900">{raw?.remise_earned_amount != null ? `${formatNumber4(raw.remise_earned_amount)} DH` : '-'}</p>
                            </div>
                            <div>
                              <span className="text-gray-500">remise_earned_at</span>
                              <p className="font-semibold text-gray-900">{raw?.remise_earned_at ? formatDateTimeWithHour(raw.remise_earned_at) : '-'}</p>
                            </div>
                            {isPdg && (
                              <div className="md:col-span-4 flex justify-end">
                                <button
                                  type="button"
                                  onClick={() => openEcommerceRemiseEditor(selectedBon)}
                                  className="inline-flex items-center gap-2 px-3 py-1.5 text-xs rounded-lg border border-pink-300 text-pink-700 hover:bg-pink-50"
                                  title="Modifier les remises par article"
                                >
                                  <Edit size={14} /> Modifier remises
                                </button>
                              </div>
                            )}
                          </div>
                        </div>

                        {/* Remises par article */}
                        <div className="bg-white border border-gray-200 rounded-xl p-4">
                          <h3 className="text-sm font-bold text-gray-700 uppercase tracking-wide mb-3">Remises par article</h3>
                          {(() => {
                            const items: any[] = Array.isArray(raw?.items) ? raw.items : [];
                            const totalRemise = items.reduce((acc: number, it: any) => acc + (Number(it?.remise_amount) || 0), 0);
                            return (
                              <div className="responsive-table-container">
                                <table className="responsive-table responsive-table-min divide-y divide-gray-200 table-mobile-compact" style={{ minWidth: 700 }}>
                                  <thead className="bg-gray-50">
                                    <tr>
                                      <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase">Article</th>
                                      <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase">Qté</th>
                                      <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase">PU</th>
                                      <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase">Sous-total</th>
                                      <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase">Remise %</th>
                                      <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase">Remise</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-gray-200">
                                    {items.length === 0 ? (
                                      <tr>
                                        <td colSpan={6} className="px-4 py-3 text-sm text-gray-500">Aucun article</td>
                                      </tr>
                                    ) : (
                                      items.map((it: any) => {
                                        const labelParts = [it.product_name, it.variant_name, it.unit_name].filter((v: any) => v != null && String(v).trim() !== '');
                                        const label = labelParts.length ? labelParts.join(' • ') : (it.product_name || 'Article');
                                        const q = Number(it.quantity || 0) || 0;
                                        const pu = Number(it.unit_price || 0) || 0;
                                        const sub = Number(it.subtotal || 0) || 0;
                                        const rp = Number(it.remise_percent_applied || 0) || 0;
                                        const ra = Number(it.remise_amount || 0) || 0;
                                        return (
                                          <tr key={String(it.id)} className="hover:bg-gray-50">
                                            <td className="px-4 py-2 text-sm text-gray-700">{label}</td>
                                            <td className="px-4 py-2 text-sm text-right">{formatNumber4(q)}</td>
                                            <td className="px-4 py-2 text-sm text-right">{formatNumber4(pu)} DH</td>
                                            <td className="px-4 py-2 text-sm text-right">{formatNumber4(sub)} DH</td>
                                            <td className="px-4 py-2 text-sm text-right">{formatNumber4(rp)}%</td>
                                            <td className="px-4 py-2 text-sm text-right font-semibold text-pink-700">{formatNumber4(ra)} DH</td>
                                          </tr>
                                        );
                                      })
                                    )}
                                  </tbody>
                                </table>
                                <div className="flex justify-end text-sm font-semibold mt-2 text-pink-800">
                                  Total remise (articles): {formatNumber4(totalRemise || 0)} DH
                                </div>
                              </div>
                            );
                          })()}
                        </div>

                        {/* Statut & Dates */}
                        <div className="bg-gradient-to-r from-purple-50 to-fuchsia-50 border border-purple-100 rounded-xl p-4">
                          <h3 className="text-sm font-bold text-purple-800 uppercase tracking-wide mb-3 flex items-center gap-2">
                            <Clock size={14} />
                            Statut & Dates
                          </h3>
                          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
                            <div>
                              <span className="text-gray-500">status</span>
                              <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-semibold ${
                                raw?.status === 'confirmed' ? 'bg-blue-100 text-blue-800' :
                                raw?.status === 'shipped' ? 'bg-indigo-100 text-indigo-800' :
                                raw?.status === 'delivered' ? 'bg-green-100 text-green-800' :
                                raw?.status === 'cancelled' ? 'bg-red-100 text-red-800' :
                                'bg-gray-100 text-gray-800'
                              }`}>{ecommerceStatusLabel(raw?.status)}</span>
                            </div>
                            <div>
                              <span className="text-gray-500">Confirmée le</span>
                              <p className="font-semibold text-gray-900">{raw?.confirmed_at ? formatDateTimeWithHour(raw.confirmed_at) : '-'}</p>
                            </div>
                            <div>
                              <span className="text-gray-500">Expédiée le</span>
                              <p className="font-semibold text-gray-900">{raw?.shipped_at ? formatDateTimeWithHour(raw.shipped_at) : '-'}</p>
                            </div>
                            <div>
                              <span className="text-gray-500">Livrée le</span>
                              <p className="font-semibold text-gray-900">{raw?.delivered_at ? formatDateTimeWithHour(raw.delivered_at) : '-'}</p>
                            </div>
                            <div>
                              <span className="text-gray-500">Annulée le</span>
                              <p className="font-semibold text-gray-900">{raw?.cancelled_at ? formatDateTimeWithHour(raw.cancelled_at) : '-'}</p>
                            </div>
                          </div>
                        </div>

                        {/* Notes */}
                        <div className="bg-gray-50 border border-gray-200 rounded-xl p-4">
                          <h3 className="text-sm font-bold text-gray-700 uppercase tracking-wide mb-3">Notes</h3>
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                            <div>
                              <span className="text-gray-500">customer_notes</span>
                              <p className="font-semibold text-gray-900">{raw?.customer_notes || '-'}</p>
                            </div>
                            <div>
                              <span className="text-gray-500">admin_notes</span>
                              <p className="font-semibold text-gray-900">{raw?.admin_notes || '-'}</p>
                            </div>
                          </div>
                        </div>

                        {/* Bouton copier JSON (discret) */}
                        <div className="flex justify-end">
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                const text = JSON.stringify(raw, null, 2);
                                await navigator.clipboard.writeText(text);
                                showSuccess('Données JSON copiées');
                              } catch (e) {
                                console.error('Copy ecommerce order failed', e);
                                showError('Impossible de copier');
                              }
                            }}
                            className="inline-flex items-center gap-2 px-3 py-1.5 text-xs rounded-lg border border-gray-300 text-gray-600 hover:bg-gray-100"
                            title="Copier JSON brut"
                          >
                            <Copy size={14} /> Copier JSON
                          </button>
                        </div>
                      </div>
                    );
                  })()}

                  <div className="border rounded-md p-4">
                    <h3 className="font-bold mb-3">Produits</h3>
                    <div className="responsive-table-container">
                      <table
                        className="responsive-table responsive-table-min divide-y divide-gray-200 table-mobile-compact"
                        style={{ minWidth: 600 }}
                      >
                        <thead className="bg-gray-50">
                          <tr>
                            <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase">Produit</th>
                            <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase">Qté</th>
                            <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase">Kg/U</th>
                            <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase">Poids</th>
                            <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase">PA/CR</th>
                            <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase">PU</th>
                            <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase">Total</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-200">
                          {parseItemsSafe(selectedBon.items).length === 0 ? (
                            <tr>
                              <td colSpan={7} className="px-4 py-3 text-sm text-gray-500">
                                Aucun produit
                              </td>
                            </tr>
                          ) : (
                          parseItemsSafe(selectedBon.items).map((item: any) => {
                            const pid = item.product_id ?? item.produit_id;
                            const product = products.find((p: any) => String(p.id) === String(pid));
                            const designation = item.designation || item.designation_custom || product?.designation || 'Produit';
                            const q = Number(item.quantite ?? item.qty ?? 0) || 0;
                            const rawKgCandidate = item.kg ?? item.kg_value;
                            let kgUnit: number;
                            if (rawKgCandidate === undefined || rawKgCandidate === null || rawKgCandidate === '') {
                              // fallback uniquement si totalement absent
                              const prodKg = product?.kg;
                              kgUnit = (prodKg === undefined || prodKg === null) ? 0 : Number(prodKg) || 0;
                            } else {
                              kgUnit = Number(rawKgCandidate) || 0; // si 0 => reste 0
                            }
                            const poids = kgUnit * q;
                            const resolvedCost = resolveCostWithVariantUnit(item);
                            const displayedUnitPrice = getDisplayedUnitPrice(item, selectedBon?.type || currentTab);
                            const displayedLineTotal = computeDisplayedLineTotal(item, selectedBon?.type || currentTab);
                            return (
                              <tr key={item.id} className="hover:bg-gray-50">
                                <td className="px-4 py-2 text-sm text-gray-700">
                                  {designation}
                                  {item.product_snapshot_id && (
                                    <span className="ml-1 text-[10px] text-blue-500">snap:{item.product_snapshot_id}</span>
                                  )}
                                  {item.variant_id && (
                                    <span className="ml-1 text-[10px] text-purple-500">v:{item.variant_id}</span>
                                  )}
                                </td>
                                <td className="px-4 py-2 text-sm text-right">{formatNumber4(q)}</td>
                                <td className="px-4 py-2 text-sm text-right">{formatNumber4(kgUnit)}</td>
                                <td className="px-4 py-2 text-sm text-right font-medium">{formatNumber4(poids)}</td>
                                <td className="px-4 py-2 text-sm text-right text-orange-600" title={`item.pa=${item.prix_achat} item.cr=${item.cout_revient} resolved=${resolvedCost}`}>{formatNumber4(resolvedCost)} DH</td>
                                <td className="px-4 py-2 text-sm text-right">{formatNumber4(displayedUnitPrice)} DH</td>
                                <td className="px-4 py-2 text-sm text-right font-semibold">{formatNumber4(displayedLineTotal)} DH</td>
                              </tr>
                            );
                          }))}
                        </tbody>
                      </table>
                    </div>
                    <div className="flex justify-end text-base font-semibold mt-2">
                      Total poids: {formatNumber4(computeTotalPoids(selectedBon))} kg | Total montant: {formatNumber4(computeMontantTotal(selectedBon))} DH
                    </div>
                  </div>

                  <div className="flex justify-end space-x-3 pt-4">
                    <button
                      onClick={() => setIsViewModalOpen(false)}
                      className="px-4 py-2 text-gray-700 bg-gray-100 border border-gray-300 rounded-md hover:bg-gray-50"
                    >
                      Fermer
                    </button>
                    {selectedBon.statut === 'Brouillon' && (
                      <>
                        {!(selectedBon.type === 'Charge' && currentUser?.role !== 'PDG') && (
                          <button
                            onClick={() => {
                              showSuccess('Bon validé');
                              setIsViewModalOpen(false);
                            }}
                            className="px-4 py-2 bg-green-600 hover:bg-green-700 text-white rounded-md"
                          >
                            Valider
                          </button>
                        )}
                        {canCancelBon && <button
                          onClick={() => {
                            void handleChangeStatus(selectedBon, 'Annulé');
                            setIsViewModalOpen(false);
                          }}
                          className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-md"
                        >
                          Annuler
                        </button>}
                      </>
                    )}
                    {selectedBon.statut === 'Validé' && (
                      <>
                        {canReopenValidated && <button
                          type="button"
                          onClick={() => { void handleChangeStatus(selectedBon, 'En attente'); setIsViewModalOpen(false); }}
                          className="px-4 py-2 bg-yellow-600 hover:bg-yellow-700 text-white rounded-md"
                        >Remettre en attente</button>}
                        {(selectedBon.type !== 'Avoir' && selectedBon.type !== 'AvoirFournisseur') && (!isEmployee || isEmployee26CommandeOverride) && (
                          <button
                            onClick={() => {
                              showSuccess('Bon marqué comme livré');
                              setIsViewModalOpen(false);
                            }}
                            className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-md"
                          >
                            Marquer comme livré
                          </button>
                        )}
                        {(selectedBon.type === 'Avoir' || selectedBon.type === 'AvoirFournisseur') && (!isEmployee || isEmployee26CommandeOverride) && (
                          <>
                            {/* Do not show cancel on validated bon; only allow putting back to waiting */}
                            <button
                              onClick={() => {
                                handleAvoirBackToWaiting(selectedBon);
                                setIsViewModalOpen(false);
                              }}
                              className="px-4 py-2 bg-yellow-600 hover:bg-yellow-700 text-white rounded-md"
                            >
                              Remettre en attente
                            </button>
                          </>
                        )}
                      </>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Modal: modifier remises e-commerce */}
        {ecommerceCreateOpen && <EcommerceBonCreateModal onClose={() => setEcommerceCreateOpen(false)} onSaved={number => { setEcommerceCreateOpen(false); showSuccess(`Bon e-commerce ${number} créé.`); }} />}
        {ecommerceEditId != null && <EcommerceBonEditModal key={ecommerceEditId} id={ecommerceEditId} onClose={() => setEcommerceEditId(null)} onSaved={() => { setEcommerceEditId(null); showSuccess('Bon e-commerce modifié.'); }} />}

        {isEcommerceRemiseModalOpen && selectedEcommerceForRemise && (
          <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
            <div className="bg-white rounded-lg p-6 w-full max-w-3xl max-h-[90vh] overflow-y-auto">
              <div className="flex justify-between items-center mb-4">
                <h2 className="text-lg font-semibold">Modifier remises (E-commerce) {getDisplayNumero(selectedEcommerceForRemise)}</h2>
                <button
                  onClick={() => setIsEcommerceRemiseModalOpen(false)}
                  className="text-gray-400 hover:text-gray-600"
                >
                  ✕
                </button>
              </div>

              <div className="border rounded-md p-4">
                <div className="responsive-table-container">
                  <table className="responsive-table responsive-table-min divide-y divide-gray-200 table-mobile-compact" style={{ minWidth: 760 }}>
                    <thead className="bg-gray-50">
                      <tr>
                        <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase">Article</th>
                        <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase">Sous-total</th>
                        <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase">Remise %</th>
                        <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase">Remise (DH)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-200">
                      {ecommerceRemiseDraftItems.length === 0 ? (
                        <tr>
                          <td colSpan={4} className="px-4 py-3 text-sm text-gray-500">Aucun article</td>
                        </tr>
                      ) : (
                        ecommerceRemiseDraftItems.map((it: any) => (
                          <tr key={String(it.order_item_id)} className="hover:bg-gray-50">
                            <td className="px-4 py-2 text-sm text-gray-700">{String(it.label || 'Article')}</td>
                            <td className="px-4 py-2 text-sm text-right">{formatNumber4(it.subtotal || 0)} DH</td>
                            <td className="px-4 py-2 text-sm text-right">
                              <input
                                type="number"
                                step="0.01"
                                min={0}
                                max={100}
                                value={String(it.remise_percent_applied ?? 0)}
                                onChange={(e) => {
                                  const v = Math.max(0, Math.min(100, Number(e.target.value) || 0));
                                  const sub = Number(it.subtotal || 0) || 0;
                                  const amt = round2((sub * v) / 100);
                                  setEcommerceRemiseDraftItems((prev) => prev.map((x: any) => x.order_item_id === it.order_item_id ? ({ ...x, remise_percent_applied: v, remise_amount: amt }) : x));
                                }}
                                className="w-24 text-right text-xs border border-gray-300 rounded px-2 py-1"
                              />
                              <span className="text-xs text-gray-500 ml-1">%</span>
                            </td>
                            <td className="px-4 py-2 text-sm text-right">
                              <input
                                type="number"
                                step="0.01"
                                min={0}
                                value={String(it.remise_amount ?? 0)}
                                onChange={(e) => {
                                  const amt = Math.max(0, round2(Number(e.target.value) || 0));
                                  const sub = Number(it.subtotal || 0) || 0;
                                  const pct = sub > 0 ? round2((amt / sub) * 100) : 0;
                                  setEcommerceRemiseDraftItems((prev) => prev.map((x: any) => x.order_item_id === it.order_item_id ? ({ ...x, remise_amount: amt, remise_percent_applied: Math.max(0, Math.min(100, pct)) }) : x));
                                }}
                                className="w-28 text-right text-xs border border-gray-300 rounded px-2 py-1"
                              />
                              <span className="text-xs text-gray-500 ml-1">DH</span>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="flex justify-end space-x-3 pt-4">
                <button
                  onClick={() => setIsEcommerceRemiseModalOpen(false)}
                  className="px-4 py-2 text-gray-700 bg-gray-100 border border-gray-300 rounded-md hover:bg-gray-50"
                  disabled={isSavingEcommerceRemises}
                >
                  Annuler
                </button>
                <button
                  onClick={async () => {
                    try {
                      const orderId = Number((selectedEcommerceForRemise as any)?.id);
                      if (!Number.isFinite(orderId)) {
                        showError('Commande invalide');
                        return;
                      }
                      const payloadItems = ecommerceRemiseDraftItems.map((it: any) => ({
                        order_item_id: Number(it.order_item_id),
                        remise_percent_applied: Number(it.remise_percent_applied) || 0,
                        remise_amount: Number(it.remise_amount) || 0,
                      }));
                      const res = await updateEcommerceOrderRemises({ id: orderId, items: payloadItems }).unwrap();
                      showSuccess('Remises e-commerce mises à jour');

                      if (res?.items) {
                        setSelectedBon((prev: any) => {
                          if (!prev || Number(prev?.id) !== orderId) return prev;
                          const rawPrev = (prev as any)?.ecommerce_raw ?? prev;
                          return { ...prev, ecommerce_raw: { ...rawPrev, items: res.items, remise_earned_amount: res.remise_earned_amount } };
                        });
                      }

                      setIsEcommerceRemiseModalOpen(false);
                    } catch (error: any) {
                      console.error('Erreur mise à jour remises e-commerce:', error);
                      const httpStatus = error?.status;
                      const msg = error?.data?.message || error?.message || 'Erreur inconnue';
                      if (httpStatus === 401) {
                        showError('Session expirée. Veuillez vous reconnecter.');
                        dispatch(logout());
                      } else {
                        showError(`Erreur lors de la mise à jour des remises: ${msg}`);
                      }
                    }
                  }}
                  className="px-4 py-2 bg-pink-600 hover:bg-pink-700 text-white rounded-md disabled:opacity-60"
                  disabled={isSavingEcommerceRemises}
                >
                  {isSavingEcommerceRemises ? 'Enregistrement…' : 'Enregistrer'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Modal pour nouveau client */}
        {isNewClientModalOpen && (
          <ContactFormModal
            isOpen={isNewClientModalOpen}
            onClose={() => setIsNewClientModalOpen(false)}
            contactType="Client"
            onContactAdded={() => {
              showSuccess('Client créé avec succès!');
            }}
          />
        )}

        {/* Modal pour nouveau fournisseur */}
        {isNewSupplierModalOpen && (
          <ContactFormModal
            isOpen={isNewSupplierModalOpen}
            onClose={() => setIsNewSupplierModalOpen(false)}
            contactType="Fournisseur"
            onContactAdded={() => {
              showSuccess('Fournisseur créé avec succès!');
            }}
          />
        )}

        {/* Modal pour nouveau véhicule */}
        {isNewVehicleModalOpen && (
          <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
            <div className="bg-white rounded-lg p-6 w-full max-w-md">
              <h3 className="text-lg font-medium text-gray-900 mb-4">Nouveau Véhicule</h3>
              <Formik
                initialValues={{
                  immatriculation: '',
                  marque: '',
                  modele: '',
                  type_vehicule: ''
                }}
                onSubmit={(values) => {
                  // Simulation de création de véhicule
                  console.log('Nouveau véhicule:', values);
                  showSuccess(`Véhicule ${values.immatriculation} créé avec succès!`);
                  setIsNewVehicleModalOpen(false);
                }}
              >
                <Form className="space-y-4">
                  <div>
                    <label htmlFor="veh-immatriculation" className="block text-sm font-medium text-gray-700 mb-1">Immatriculation</label>
                    <Field
                      id="veh-immatriculation"
                      name="immatriculation"
                      type="text"
                      placeholder="Ex: 12-A-3456"
                      className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                      required
                    />
                  </div>
                  <div>
                    <label htmlFor="veh-marque" className="block text-sm font-medium text-gray-700 mb-1">Marque</label>
                    <Field
                      id="veh-marque"
                      name="marque"
                      type="text"
                      placeholder="Ex: Mercedes, Renault, Peugeot"
                      className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                  <div>
                    <label htmlFor="veh-modele" className="block text-sm font-medium text-gray-700 mb-1">Modèle</label>
                    <Field
                      id="veh-modele"
                      name="modele"
                      type="text"
                      placeholder="Ex: Actros, Master, Boxer"
                      className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                  <div>
                    <label htmlFor="veh-type" className="block text-sm font-medium text-gray-700 mb-1">Type de véhicule</label>
                    <Field
                      id="veh-type"
                      name="type_vehicule"
                      as="select"
                      className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                    >
                      <option value="">Sélectionner un type</option>
                      <option value="Camion">Camion</option>
                      <option value="Fourgon">Fourgon</option>
                      <option value="Utilitaire">Utilitaire</option>
                      <option value="Tracteur">Tracteur</option>
                    </Field>
                  </div>
                  <div className="flex justify-end space-x-3 mt-6">
                    <button
                      type="button"
                      onClick={() => setIsNewVehicleModalOpen(false)}
                      className="px-4 py-2 text-gray-600 border border-gray-300 rounded-md hover:bg-gray-50"
                    >
                      Annuler
                    </button>
                    <button
                      type="submit"
                      className="px-4 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700"
                    >
                      Créer Véhicule
                    </button>
                  </div>
                </Form>
              </Formik>
            </div>
          </div>
        )}

        {/* Modal pour créer un avoir */}
        {isCreateAvoirModalOpen && (
          <AvoirFormModal
            isOpen={isCreateAvoirModalOpen}
            onClose={() => {
              setIsCreateAvoirModalOpen(false);
              setSelectedBonForAvoir(null);
            }}
            bonOrigine={selectedBonForAvoir}
            onAvoirCreated={() => {
              showSuccess('Avoir fournisseur créé avec succès');
              setIsCreateAvoirModalOpen(false);
              setSelectedBonForAvoir(null);
              setCurrentTab('AvoirFournisseur');
            }}
          />
        )}

        {/* Modal pour créer un avoir client */}
        {isCreateAvoirClientModalOpen && (
          <AvoirFormModal
            isOpen={isCreateAvoirClientModalOpen}
            onClose={() => {
              setIsCreateAvoirClientModalOpen(false);
              setSelectedBonForAvoirClient(null);
            }}
            bonOrigine={selectedBonForAvoirClient}
            onAvoirCreated={() => {
              showSuccess('Avoir client créé avec succès');
              setIsCreateAvoirClientModalOpen(false);
              setSelectedBonForAvoirClient(null);
              setCurrentTab('Avoir');
            }}
          />
        )}

        {/* Modal Impression Thermique */}
        {isUnpaidComptantTab && batchPrintMode && batchPrintBons.size > 0 && (
          <ComptantBatchPrintModal mode={batchPrintMode} bons={Array.from(batchPrintBons.values())} onClose={() => setBatchPrintMode(null)} />
        )}
        {isThermalPrintModalOpen && (
          <ThermalPrintModal
            isOpen={isThermalPrintModalOpen}
            onClose={() => {
              setIsThermalPrintModalOpen(false);
              setSelectedBonForPrint(null);
            }}
            bon={selectedBonForPrint}
            type={(() => {
              const b = selectedBonForPrint;
              if (effectiveCurrentTab === 'AvoirComptant') return 'AvoirClient';
              if (effectiveCurrentTab === 'Avoir') {
                const vendreFournisseur =
                  b?.vendre_au_fournisseur === 1 ||
                  b?.vendre_au_fournisseur === true ||
                  String(b?.vendre_au_fournisseur) === '1';
                return vendreFournisseur ? 'Avoir' : 'AvoirClient';
              }
              return effectiveCurrentTab;
            })() as any}
            products={products}
            contact={(() => {
              const b = selectedBonForPrint;
              if (!b) return null;
              // Devis: always a client; prefer client_id, fallback to contact_id, then client_nom
              if (effectiveCurrentTab === 'Devis') {
                const id = b.client_id ?? b.contact_id;
                const found = clients.find((c) => String(c.id) === String(id)) || null;
                if (!found && b.client_nom) {
                  // Build a minimal contact-like object for display with client_nom
                  return { nom_complet: b.client_nom } as any;
                }
                return found;
              }
              // Commande & AvoirFournisseur: suppliers; prefer fournisseur_id, fallback to contact_id
              if (
                effectiveCurrentTab === 'Commande' ||
                effectiveCurrentTab === 'AvoirFournisseur' ||
                ((effectiveCurrentTab === 'Sortie' || effectiveCurrentTab === 'Avoir') && b?.vendre_au_fournisseur)
              ) {
                const id = b.fournisseur_id ?? b.contact_id;
                const found = suppliers.find((s) => String(s.id) === String(id)) || null;
                return found || (b.fournisseur_nom ? ({ nom_complet: b.fournisseur_nom } as any) : null);
              }
              // Sortie / Comptant / Avoir (client): prefer client_id, fallback to contact_id
              const clientId = b.client_id ?? b.contact_id;
              const found = clients.find((c) => String(c.id) === String(clientId)) || null;
              if (!found && b.client_nom) {
                // Annuaire non chargé ou contact absent : informations renvoyées avec le bon.
                return { id: Number(clientId) || 0, nom_complet: b.client_nom, societe: b.client_societe, telephone: b.contact_telephone || b.phone } as any;
              }
              return found;
            })()}
            items={selectedBonForPrint?.items || []}
          />
        )}

        {/* Modal Transformation Devis */}
        {isDevisTransformModalOpen && (
          <DevisTransformModal
            isOpen={isDevisTransformModalOpen}
            onClose={() => {
              setIsDevisTransformModalOpen(false);
              setSelectedDevisToTransform(null);
            }}
            devis={selectedDevisToTransform}
            onTransformComplete={() => {
              // Rafraîchir les données ou effectuer d'autres actions après la transformation
            }}
            onTransformToCommande={(devis) => {
              setIsDevisTransformModalOpen(false);
              setSelectedDevisToTransform(null);
              openDuplicateModal({ ...devis, type: devis.type || 'Devis' });
              setDuplicateType('fournisseur');
              setSelectedContactForDuplicate('');
            }}
          />
        )}

        {/* Modal Nouveau Produit */}
        {isProductModalOpen && (
          <ProductFormModal
            isOpen={isProductModalOpen}
            onClose={() => setIsProductModalOpen(false)}
            onProductAdded={(newProduct) => {
              // Le produit est automatiquement ajouté au store Redux
              console.log('Nouveau produit ajouté:', newProduct);
              setIsProductModalOpen(false);
              showSuccess('Produit ajouté avec succès !');
            }}
          />
        )}

        {/* Modal Impression PDF */}
        {isPrintModalOpen && (
          <BonPrintModal
            isOpen={isPrintModalOpen}
            onClose={() => {
              setIsPrintModalOpen(false);
              setSelectedBonForPDFPrint(null);
            }}
            bon={selectedBonForPDFPrint}
            products={products}
            client={(() => {
              if (!selectedBonForPDFPrint) return undefined;
              const bon = selectedBonForPDFPrint;
              const found = clients.find(c => bon.client_id != null && String(c.id) === String(bon.client_id));
              if (!found && bon.client_nom) {
                // L'impression recharge la fiche complète par client_id (BonPrintModal) ;
                // en attendant, ou sans identifiant, on affiche ce que l'API renvoie avec le bon.
                return { id: 0, nom_complet: bon.client_nom, societe: (bon as any).client_societe, telephone: (bon as any).contact_telephone, type: 'Client', solde: 0, created_at: '', updated_at: '' } as any;
              }
              return found;
            })()}
            fournisseur={(() => {
              if (!selectedBonForPDFPrint) return undefined;
              const found = suppliers.find(s => s.id === selectedBonForPDFPrint.fournisseur_id || s.id === selectedBonForPDFPrint.contact_id);
              return found || (selectedBonForPDFPrint.fournisseur_nom ? ({ nom_complet: selectedBonForPDFPrint.fournisseur_nom } as any) : undefined);
            })()}
          />
        )}

        {/* Modal de duplication */}
        {isDuplicateModalOpen && selectedBonForDuplicate && (
          <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
            <div className="bg-white rounded-lg p-6 w-full max-w-md">
              <div className="flex justify-between items-center mb-4">
                <h2 className="text-lg font-semibold">Dupliquer le bon {getDisplayNumero(selectedBonForDuplicate)}</h2>
                <button
                  onClick={() => {
                    setIsDuplicateModalOpen(false);
                    setSelectedBonForDuplicate(null);
                    setSelectedContactForDuplicate('');
                    setComptantClientName('');
                    setIsDuplicationComplete(true);
                    setSelectedArticlesForDuplicate([]);
                  }}
                  className="text-gray-400 hover:text-gray-600"
                >
                  ✕
                </button>
              </div>

              <div className="space-y-4">
                <div>
                  <fieldset>
                    <legend className="block text-sm font-medium text-gray-700 mb-2">
                      Dupliquer vers quel type de bon ?
                    </legend>
                    <div className="space-y-2">
                      <label className="flex items-center">
                        <input
                          type="radio"
                          name="duplicateType"
                          value="client"
                          checked={duplicateType === 'client'}
                          onChange={(e) => setDuplicateType(e.target.value as 'client')}
                          className="mr-2"
                        />
                        <span>Bon de Sortie (Client)</span>
                      </label>
                      <label className="flex items-center">
                        <input
                          type="radio"
                          name="duplicateType"
                          value="fournisseur"
                          checked={duplicateType === 'fournisseur'}
                          onChange={(e) => setDuplicateType(e.target.value as 'fournisseur')}
                          className="mr-2"
                        />
                        <span>Bon de Commande (Fournisseur)</span>
                      </label>
                      <label className="flex items-center">
                        <input
                          type="radio"
                          name="duplicateType"
                          value="comptant"
                          checked={duplicateType === 'comptant'}
                          onChange={(e) => setDuplicateType(e.target.value as 'comptant')}
                          className="mr-2"
                        />
                        <span>Bon Comptant</span>
                      </label>
                      <label className="flex items-center">
                        <input
                          type="radio"
                          name="duplicateType"
                          value="avoirClient"
                          checked={duplicateType === 'avoirClient'}
                          onChange={(e) => setDuplicateType(e.target.value as 'avoirClient')}
                          className="mr-2"
                        />
                        <span>Avoir Client</span>
                      </label>
                      <label className="flex items-center">
                        <input
                          type="radio"
                          name="duplicateType"
                          value="avoirFournisseur"
                          checked={duplicateType === 'avoirFournisseur'}
                          onChange={(e) => setDuplicateType(e.target.value as 'avoirFournisseur')}
                          className="mr-2"
                        />
                        <span>Avoir Fournisseur</span>
                      </label>
                      <label className="flex items-center">
                        <input
                          type="radio"
                          name="duplicateType"
                          value="avoirComptant"
                          checked={duplicateType === 'avoirComptant'}
                          onChange={(e) => setDuplicateType(e.target.value as 'avoirComptant')}
                          className="mr-2"
                        />
                        <span>Avoir Comptant</span>
                      </label>
                    </div>
                  </fieldset>
                </div>

                <div>
                  <fieldset>
                    <legend className="block text-sm font-medium text-gray-700 mb-2">Mode de duplication :</legend>
                    <div className="space-y-2">
                      <label className="flex items-center">
                        <input
                          type="checkbox"
                          checked={isDuplicationComplete}
                          onChange={(e) => {
                            setIsDuplicationComplete(e.target.checked);
                            if (e.target.checked) {
                              setSelectedArticlesForDuplicate([]);
                            }
                          }}
                          className="mr-2"
                        />
                        <span>Duplication complète (tous les articles)</span>
                      </label>
                      {!isDuplicationComplete && (
                        <div className="mt-3 p-3 bg-gray-50 rounded border">
                          <p className="text-sm text-gray-700 mb-2">Sélectionner les articles à dupliquer :</p>
                          <div className="max-h-40 overflow-y-auto space-y-1">
                            {parseItemsSafe(selectedBonForDuplicate?.items || []).map((item: any, index: number) => {
                              const productName = products.find(p => String(p.id) === String(item.product_id || item.produit_id))?.designation || `Article ${index + 1}`;
                              return (
                                <label key={index} className="flex items-center text-sm">
                                  <input
                                    type="checkbox"
                                    checked={selectedArticlesForDuplicate.includes(index)}
                                    onChange={(e) => {
                                      if (e.target.checked) {
                                        setSelectedArticlesForDuplicate(prev => [...prev, index]);
                                      } else {
                                        setSelectedArticlesForDuplicate(prev => prev.filter(i => i !== index));
                                      }
                                    }}
                                    className="mr-2"
                                  />
                                  <span>
                                    {productName} - Qté: {formatNumber4(item.quantite || item.qty || 0)} - 
                                    Prix: {formatNumber4(item.prix_unitaire || 0)} €
                                  </span>
                                </label>
                              );
                            })}
                          </div>
                          {selectedArticlesForDuplicate.length === 0 && (
                            <p className="text-sm text-red-600 mt-2">Veuillez sélectionner au moins un article à dupliquer.</p>
                          )}
                        </div>
                      )}
                    </div>
                  </fieldset>
                </div>

                {(duplicateType === 'client' || duplicateType === 'avoirClient') && (
                  <div>
                    <label htmlFor="client-select" className="block text-sm font-medium text-gray-700 mb-2">
                      Sélectionner un client
                    </label>
                    <SearchableSelect
                      id="client-select"
                      options={duplicateClientOptions}
                      value={selectedContactForDuplicate}
                      onChange={(value) => {
                        const selectedClient = (clients as any[]).find((client: any) => String(client?.id) === String(value));
                        if (duplicateType !== 'avoirClient' && selectedClient && isContactBlocked(selectedClient)) {
                          showError(`Client bloque: ${selectedClient.nom_complet || value}. Vous ne pouvez pas creer un bon ou un avoir pour ce client.`);
                          return;
                        }
                        setSelectedContactForDuplicate(value);
                      }}
                      placeholder={contactsLoading ? "Chargement des contacts…" : "Rechercher un client…"}
                      className="w-full"
                    />
                    {contactsError && (
                      <p className="mt-2 text-xs text-red-700" role="status">
                        Annuaire indisponible. <button type="button" className="underline" onClick={() => refetchContacts()}>Réessayer</button>
                      </p>
                    )}
                    <ContactSoldeCumuleHint contactId={selectedContactForDuplicate} contactType="Client" />
                  </div>
                )}

                {(duplicateType === 'fournisseur' || duplicateType === 'avoirFournisseur') && (
                  <div>
                    <label htmlFor="fournisseur-select" className="block text-sm font-medium text-gray-700 mb-2">
                      Sélectionner un fournisseur
                    </label>
                    <SearchableSelect
                      id="fournisseur-select"
                      options={duplicateSupplierOptions}
                      value={selectedContactForDuplicate}
                      onChange={(value) => setSelectedContactForDuplicate(value)}
                      placeholder={contactsLoading ? "Chargement des contacts…" : "Rechercher un fournisseur…"}
                      className="w-full"
                    />
                    {contactsError && (
                      <p className="mt-2 text-xs text-red-700" role="status">
                        Annuaire indisponible. <button type="button" className="underline" onClick={() => refetchContacts()}>Réessayer</button>
                      </p>
                    )}
                    <ContactSoldeCumuleHint contactId={selectedContactForDuplicate} contactType="Fournisseur" />
                  </div>
                )}

                {(duplicateType === 'comptant' || duplicateType === 'avoirComptant') && (
                  <div>
                    <label htmlFor="client-name-input" className="block text-sm font-medium text-gray-700 mb-2">
                      Nom du client
                    </label>
                    <input
                      id="client-name-input"
                      type="text"
                      value={comptantClientName}
                      onChange={(e) => setComptantClientName(e.target.value)}
                      placeholder="Entrer le nom du client..."
                      className="w-full px-3 py-2 border border-gray-300 rounded-md focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                    />
                  </div>
                )}

                {duplicateType === 'comptant' && <div>
                  <label htmlFor="duplicate-payment-mode" className="mb-2 block text-sm font-medium text-gray-700">Mode de paiement</label>
                  <select id="duplicate-payment-mode" value={duplicatePaymentMode} onChange={event => setDuplicatePaymentMode(event.target.value)} className="w-full rounded-md border border-gray-300 px-3 py-2">
                    <option value="">Choisir un mode de paiement</option>
                    {['Espèces', 'Virement', 'TPE'].map(mode => <option key={mode} value={mode}>{mode}</option>)}
                  </select>
                </div>}
                <div className="flex justify-end space-x-3 pt-4">
                  <button
                    onClick={() => {
                      setIsDuplicateModalOpen(false);
                      setSelectedBonForDuplicate(null);
                      setSelectedContactForDuplicate('');
                      setComptantClientName('');
                      setIsDuplicationComplete(true);
                      setSelectedArticlesForDuplicate([]);
                    }}
                    className="px-4 py-2 text-gray-700 bg-gray-100 border border-gray-300 rounded-md hover:bg-gray-50"
                  >
                    Annuler
                  </button>
                  <button
                    onClick={handleDuplicateAwatef}
                    disabled={
                      !selectedBonForDuplicate ||
                      (duplicateType === 'comptant' && !duplicatePaymentMode) ||
                      ((duplicateType === 'client' || duplicateType === 'avoirClient') && !selectedContactForDuplicate) ||
                      ((duplicateType === 'fournisseur' || duplicateType === 'avoirFournisseur') && !selectedContactForDuplicate) ||
                      ((duplicateType === 'comptant' || duplicateType === 'avoirComptant') && !comptantClientName.trim()) ||
                      (!isDuplicationComplete && selectedArticlesForDuplicate.length === 0)
                    }
                    className="px-4 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    Dupliquer {!isDuplicationComplete ? `(${selectedArticlesForDuplicate.length} article${selectedArticlesForDuplicate.length > 1 ? 's' : ''})` : ''}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  };

  export default BonsPage;
  function getStatusClasses(statut?: string) {
    const raw = String(statut || '').trim();
    const s = raw.toLowerCase();
    // Pastilles pastel, texte contrasté ; l'icône et le libellé portent aussi le sens (pas la couleur seule).
    if (['pending'].includes(s) || s.includes('en attente') || s === 'attente') return 'bg-amber-50 text-amber-800';
    if (['confirmed', 'delivered'].includes(s) || s.includes('valid') || s.includes('accept') || s.includes('livr')) return 'bg-emerald-50 text-emerald-800';
    if (['processing', 'shipped'].includes(s) || s.includes('envoy')) return 'bg-indigo-50 text-indigo-800';
    if (s.includes('refus') || s.includes('expir')) return 'bg-rose-50 text-rose-800';
    if (['cancelled'].includes(s) || s.includes('annul')) return 'bg-slate-100 text-slate-700';
    if (['refunded'].includes(s)) return 'bg-purple-50 text-purple-800';
    switch (raw) {
      case 'Brouillon':
        return 'bg-slate-100 text-slate-700';
      case 'Avoir':
        return 'bg-purple-50 text-purple-800';
      default:
        return 'bg-gray-100 text-gray-700';
    }
  }
  function getStatusIcon(statut?: string) {
    const s = String(statut || '').toLowerCase();
    if (s === 'pending' || s.includes('en attente') || s === 'attente') return <Clock size={14} />;
    if (s === 'processing') return <Package size={14} />;
    if (s === 'shipped') return <Truck size={14} />;
    if (s === 'refunded') return <RotateCcw size={14} />;
    if (s === 'confirmed' || s === 'delivered' || s.includes('valid') || s.includes('accept') || s.includes('livr')) return <CheckCircle2 size={14} />;
    if (s.includes('refus') || s.includes('annul') || s === 'cancelled') return <XCircle size={14} />;
    return null;
  }

