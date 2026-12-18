import { api } from './apiSlice';

export type InvoiceKind = 'achat' | 'vente' | 'avoir_achat' | 'avoir_vente' | 'livraison' | 'devis';
export type InvoiceStatus = 'brouillon' | 'valide' | 'annule';
export interface InvoiceCompany {
  id: number; raison_sociale: string; adresse: string; ville: string; ice: string; if_fiscal: string;
  taxe_professionnelle: string; rc: string; rc_ville: string; forme_juridique?: string; capital?: string;
  cnss?: string; telephone?: string; email?: string; rib?: string; site_web?: string; logo_data_url?: string;
}
export interface InvoiceContact {
  id: number; type: 'client' | 'fournisseur'; nom: string; adresse: string; ice?: string; if_fiscal?: string;
  telephone?: string; email?: string; taxe_professionnelle?: string; rc?: string; rc_ville?: string; professionnel: boolean | number;
}
export interface InvoiceProduct {
  id: number; designation: string; prix_achat: number; prix_vente: number; quantite: number;
  variants: { id: number; variant_name: string; reference?: string; prix_achat: number; prix_vente: number; stock_quantity: number }[];
  units: { id: number; unit_name: string; conversion_factor: number; is_default: boolean | number; prix_vente?: number | null; facteur_isNormal?: number | boolean }[];
}
export interface InvoiceItem {
  id?: number; product_id: number; variant_id: number | null; unit_id: number | null; unit_name?: string;
  reference_impression: string; designation: string; quantite: number; prix_unitaire: number; remise_pct: number;
  tva_pct: number; source_item_id: number | null; total_ht?: number; total_tva?: number; total_ttc?: number;
}
export interface ManagedInvoice {
  id: number; societe_id: number; type: InvoiceKind; statut: InvoiceStatus; numero: string; contact_id: number;
  contact_nom: string; date_document: string; date_echeance: string | null; mode_paiement: string;
  reference_externe: string; conditions: string; notes: string; motif_exoneration: string;
  source_document_id: number | null; source_numero?: string; total_ht: number; total_tva: number; total_ttc: number;
  societe: InvoiceCompany; contact: InvoiceContact; items: InvoiceItem[];
}
export type ManagedInvoiceInput = Pick<ManagedInvoice, 'type' | 'contact_id' | 'date_document' | 'date_echeance' | 'mode_paiement' | 'reference_externe' | 'conditions' | 'notes' | 'motif_exoneration' | 'source_document_id' | 'items'>;
export interface InvoiceStatistics {
  ventes_ht: number; ventes_ttc: number; achats_ht: number; achats_ttc: number; avoirs_vente_ttc: number;
  avoirs_achat_ttc: number; ventes_nettes_ttc: number; achats_nets_ttc: number; tva_collectee: number;
  tva_deductible: number; documents_valides: number; brouillons: number;
  par_mois: { mois: string; ventes_ttc: number; achats_ttc: number }[];
}
export const INVOICE_LABELS: Record<InvoiceKind, string> = { achat: 'Facture d’achat', vente: 'Facture de vente', avoir_achat: 'Avoir d’achat', avoir_vente: 'Avoir de vente', livraison: 'Bon de livraison', devis: 'Devis' };
const root = '/gestion-factures';
const companyRoot = (id: number) => `${root}/societes/${id}`;
export const gestionFacturesApi = api.enhanceEndpoints({ addTagTypes: ['GestionFactures'] }).injectEndpoints({
  endpoints: b => ({
    getGestionFacturesAccess: b.query<{ allowed: boolean }, void>({ query: () => '/facturation/access', providesTags: ['Auth'] }),
    getInvoiceCompanies: b.query<InvoiceCompany[], void>({ query: () => `${root}/societes`, providesTags: ['GestionFactures'] }),
    saveInvoiceCompany: b.mutation<{ id: number }, { id?: number; body: Omit<InvoiceCompany, 'id'> }>({ query: ({ id, body }) => ({ url: id ? `${root}/societes/${id}` : `${root}/societes`, method: id ? 'PUT' : 'POST', body }), invalidatesTags: ['GestionFactures'] }),
    getInvoiceContacts: b.query<InvoiceContact[], { companyId: number; type: string; q?: string }>({ query: ({ companyId, ...params }) => ({ url: `${companyRoot(companyId)}/contacts`, params }), providesTags: ['GestionFactures'] }),
    saveInvoiceContact: b.mutation<{ id: number }, { companyId: number; id?: number; body: Omit<InvoiceContact, 'id'> }>({ query: ({ companyId, id, body }) => ({ url: `${companyRoot(companyId)}/contacts${id ? `/${id}` : ''}`, method: id ? 'PUT' : 'POST', body }), invalidatesTags: ['GestionFactures'] }),
    searchInvoiceProducts: b.query<InvoiceProduct[], { companyId: number; q: string }>({ query: ({ companyId, q }) => ({ url: `${companyRoot(companyId)}/produits`, params: { q } }) }),
    getManagedInvoices: b.query<{ rows: ManagedInvoice[]; total: number }, { companyId: number; type?: string; statut?: string; q?: string; from?: string; to?: string; page?: number }>({ query: ({ companyId, ...params }) => ({ url: `${companyRoot(companyId)}/documents`, params }), providesTags: ['GestionFactures'] }),
    getManagedInvoice: b.query<ManagedInvoice, { companyId: number; id: number }>({ query: ({ companyId, id }) => `${companyRoot(companyId)}/documents/${id}`, providesTags: ['GestionFactures'] }),
    saveManagedInvoice: b.mutation<{ id: number }, { companyId: number; id?: number; body: ManagedInvoiceInput }>({ query: ({ companyId, id, body }) => ({ url: `${companyRoot(companyId)}/documents${id ? `/${id}` : ''}`, method: id ? 'PUT' : 'POST', body }), invalidatesTags: ['GestionFactures'] }),
    transitionManagedInvoice: b.mutation<{ id: number; numero?: string }, { companyId: number; id: number; action: 'valider' | 'annuler' | 'supprimer' }>({ query: ({ companyId, id, action }) => ({ url: `${companyRoot(companyId)}/documents/${id}${action === 'supprimer' ? '' : `/${action}`}`, method: action === 'supprimer' ? 'DELETE' : 'POST' }), invalidatesTags: ['GestionFactures', 'Product', 'Bon', 'Dashboard'] }),
    getInvoiceStatistics: b.query<InvoiceStatistics, { companyId: number; from?: string; to?: string }>({ query: ({ companyId, ...params }) => ({ url: `${companyRoot(companyId)}/stats`, params }), providesTags: ['GestionFactures'] }),
  }),
});
export const { useGetGestionFacturesAccessQuery, useGetInvoiceCompaniesQuery, useSaveInvoiceCompanyMutation, useGetInvoiceContactsQuery, useSaveInvoiceContactMutation, useSearchInvoiceProductsQuery, useGetManagedInvoicesQuery, useGetManagedInvoiceQuery, useLazyGetManagedInvoiceQuery, useSaveManagedInvoiceMutation, useTransitionManagedInvoiceMutation, useGetInvoiceStatisticsQuery } = gestionFacturesApi;
