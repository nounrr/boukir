import { apiSlice } from './apiSlice';

export type StatsFilterType = 'all' | 'day' | 'period' | 'month';

export interface ChiffreAffairesDayRow {
  date: string;
  chiffreAffaires: number;
  chiffreAffairesSansCharges: number;
  chiffreAffairesAchat: number;
  chiffreAffairesAchatBrut: number;
  profitSansCharges?: number;
  profitNetApresCharges?: number;
  chiffreAchats: number;
  totalVentesFournisseur?: number;
  profitVentesFournisseur?: number;
  totalRemises: number;
  totalCharges?: number;
  totalChargesBrut?: number;
  totalChargesFixes?: number;
  totalAvoirsCharge?: number;
  totalSalaires?: number;
  totalRetenuesAbsences?: number;
  totalBonsVehicule?: number;
}

export interface ChiffreAffairesStatsResponse {
  totalChiffreAffaires: number;
  totalChiffreAffairesSansCharges: number;
  totalChiffreAffairesAchat: number;
  totalChiffreAchats: number;
  totalVentesFournisseur?: number;
  totalProfitVentesFournisseur?: number;
  totalCharges?: number;
  totalChargesBrut?: number;
  totalChargesFixes?: number;
  totalSortiesRemise?: number;
  totalAvoirsCharge?: number;
  totalSalaires?: number;
  totalRetenuesAbsences?: number;
  totalBonsVehicule?: number;
  totalBons: number;
  dailyData: ChiffreAffairesDayRow[];
  totalRemisesNet: number;
  totalRemisesVente: number;
  totalRemisesAvoirClient: number;
  totalRemisesAvoirComptant: number;
  totalRemisesAvoirEcommerce?: number;
}

export interface ChiffreDetailCalculItem {
  product_id?: number;
  variant_id?: number | null;
  unit_id?: number | null;
  variant_name?: string | null;
  unit_name?: string | null;
  conversion_factor?: number;
  designation: string;
  quantite: number;
  prix_unitaire: number;
  cout_revient?: number;
  prix_achat?: number;
  montant_ligne: number;
  profit?: number;
  remise_unitaire?: number;
  remise_total?: number;
  profitBrut?: number;
}

export interface ChiffreDetailCalcul {
  bonId: number;
  bonNumero: string;
  bonType: string;
  items: ChiffreDetailCalculItem[];
  totalBon: number;
  profitBon?: number;
  totalRemiseBon?: number;
  netTotalBon?: number;
}

export interface ChiffreDetailSection {
  remiseWithdrawals?: { numero: string; montant: number; opened_at: string; contact_id: number | null; client_nom: string }[];
  type: 'CA_NET' | 'BENEFICIAIRE' | 'ACHATS' | 'CHARGES';
  title: string;
  total: number;
  totalSansCharges?: number;
  bons: Array<{ id: number }>;
  calculs: ChiffreDetailCalcul[];
}

/**
 * Droits sur la page Statistiques detaillees (/reports/details) :
 *  - consultation : ouvrir la page et lire les matrices produits / clients
 *  - gestion      : accorder l'acces aux employes (PDG uniquement)
 */
export interface StatsDetailsPermissions {
  consultation: boolean;
  gestion: boolean;
}

export interface StatsDetailsPermissionEmployee extends StatsDetailsPermissions {
  id: number;
  nom_complet: string | null;
  cin: string | null;
  role: string | null;
  verrouille: boolean;
}

export interface StatsDetailsQuery {
  mode: 'produits' | 'clients';
  page: number;
  pageSize: number;
  dateFrom?: string;
  dateTo?: string;
  includeVentes: boolean;
  includeCommandes: boolean;
  includeAvoirs: boolean;
  includeCharges?: boolean;
  useClientCondition: boolean;
  selectedProductId?: string;
  selectedClientId?: string;
}

export interface StatsDetailsResponse {
  rows: any[];
  pagination: { page: number; pageSize: number; total: number; totalPages: number };
  totals: { totalVentes: number; totalQuantite: number; totalMontant: number; totalProfit: number };
  options: {
    products: Array<{ value: string; label: string }>;
    clients: Array<{ value: string; label: string }>;
  };
  counts: {
    ventes: { total: number; filtered: number };
    commandes: { total: number; filtered: number };
    avoirs: { total: number; filtered: number };
    charges?: { total: number; filtered: number };
  };
}

export interface DashboardSummaryResponse {
  stats: {
    employees: number;
    products: number;
    orders: number;
    lowStock: number;
    pendingOrders: number;
    talonDueSoon: number;
    remindersToday: number;
    absencesThisMonth?: number;
    absencesToday?: number;
    absencesRetenueThisMonth?: number;
  };
  reminderClientsToday: Array<{
    id: number;
    nom_complet: string | null;
    societe: string | null;
    telephone: string | null;
    rappel_date: string;
    rappel_jours_restants: number;
  }>;
  recentActivity: Array<{
    type: string;
    message: string;
    time: string;
    color: string;
    priority: 'critical' | 'high' | 'medium' | string;
  }>;
}

export const statsApi = apiSlice.injectEndpoints({
  endpoints: (builder) => ({
    getDashboardSummary: builder.query<DashboardSummaryResponse, void>({
      query: () => '/stats/dashboard-summary',
      providesTags: ['Bon', 'Product', 'Dashboard'],
    }),

    getChiffreAffairesStats: builder.query<
      ChiffreAffairesStatsResponse,
      { filterType: StatsFilterType; date?: string; startDate?: string; endDate?: string; month?: string }
    >({
      query: (args) => {
        const params = new URLSearchParams();
        params.set('filterType', args.filterType);
        if (args.date) params.set('date', args.date);
        if (args.startDate) params.set('startDate', args.startDate);
        if (args.endDate) params.set('endDate', args.endDate);
        if (args.month) params.set('month', args.month);
        return `/stats/chiffre-affaires?${params.toString()}`;
      },
      providesTags: ['Bon', 'FixedCharge', 'FondCaisse'],
    }),

    getChiffreAffairesDetail: builder.query<ChiffreDetailSection[], { date: string }>({
      query: ({ date }) => `/stats/chiffre-affaires/detail/${encodeURIComponent(date)}`,
      providesTags: ['Bon', 'FixedCharge', 'FondCaisse'],
    }),

    getStatsDetails: builder.query<StatsDetailsResponse, StatsDetailsQuery>({
      query: (args) => {
        const params = new URLSearchParams();
        params.set('mode', args.mode);
        params.set('page', String(args.page));
        params.set('pageSize', String(args.pageSize));
        if (args.dateFrom) params.set('dateFrom', args.dateFrom);
        if (args.dateTo) params.set('dateTo', args.dateTo);
        params.set('includeVentes', String(args.includeVentes));
        params.set('includeCommandes', String(args.includeCommandes));
        params.set('includeAvoirs', String(args.includeAvoirs));
        if (args.includeCharges !== undefined) params.set('includeCharges', String(args.includeCharges));
        params.set('useClientCondition', String(args.useClientCondition));
        if (args.selectedProductId) params.set('selectedProductId', args.selectedProductId);
        if (args.selectedClientId) params.set('selectedClientId', args.selectedClientId);
        return `/stats/details?${params.toString()}`;
      },
      providesTags: ['Bon', 'Product', 'Contact'],
    }),

    getMyStatsDetailsPermissions: builder.query<StatsDetailsPermissions, void>({
      query: () => '/stats/details/permissions/me',
      providesTags: ['StatsDetailsPermissions'],
    }),
    getStatsDetailsPermissions: builder.query<StatsDetailsPermissionEmployee[], void>({
      query: () => '/stats/details/permissions',
      providesTags: ['StatsDetailsPermissions'],
    }),
    updateStatsDetailsPermissions: builder.mutation<
      StatsDetailsPermissionEmployee,
      { id: number; permissions: Pick<StatsDetailsPermissions, 'consultation'> }
    >({
      query: ({ id, permissions }) => ({
        url: `/stats/details/permissions/${id}`,
        method: 'PUT',
        body: permissions,
      }),
      invalidatesTags: ['StatsDetailsPermissions'],
    }),
  }),
});

export const {
  useGetDashboardSummaryQuery,
  useGetChiffreAffairesStatsQuery,
  useGetChiffreAffairesDetailQuery,
  useGetStatsDetailsQuery,
  useGetMyStatsDetailsPermissionsQuery,
  useGetStatsDetailsPermissionsQuery,
  useUpdateStatsDetailsPermissionsMutation,
} = statsApi;
