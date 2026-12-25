// Types pour l'authentification
export type Role = 'PDG' | 'Manager' | 'ManagerPlus' | 'Chauffeur' | 'ChefChauffeur' | 'Commercial' | 'Employé';
export interface User {
  id: number;
  nom_complet?: string | null;
  cin: string;
  date_embauche?: string | null;
  role?: Role | null;
  acces_prix_internes?: boolean | number | null;
  acces_modif_prix_historique_achat?: boolean | number | null;
  employee_page_permissions?: Record<'view' | 'documents' | 'salaries' | 'salary_details' | 'archives' | 'edit', boolean>;
  operation_permissions?: Record<string, boolean>;
  charge_permissions?: Record<'view' | 'fixed', boolean>;
  ecommerce_bons_access?: boolean;
  /** Gestion complète (CRUD) des bons et avoirs e-commerce. */
  ecommerce_bons_full_access?: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface LoginCredentials {
  cin: string;
  password: string;
}

export interface AuthState {
  user: User | null;
  token: string | null;
  isAuthenticated: boolean;
  passwordChangeRequired: boolean;
  passwordReauthenticationRequired: boolean;
  loading: boolean;
  error: string | null;
}

// Types pour les employés
export interface Employee {
  id: number;
  pointage_obligatoire?: boolean | number;
  nom_complet?: string | null;
  cin: string;
  date_embauche?: string | null;
  role?: Role | null;
  salaire?: number | null;
  bon_plafond_autorisations?: number | null;
  bon_client_bloque_autorisations?: number | null;
  bon_prix_cout_autorisations?: number | null;
  password?: string;
  created_by?: number;
  updated_by?: number;
  created_at: string;
  updated_at: string;
  deleted_at?: string | null; // Champ pour soft delete
}

export interface CreateEmployeeData {
  cin: string;
  nom_complet?: string | null;
  date_embauche?: string | null;
  role?: Role | null;
  salaire?: number | null;
  bon_plafond_autorisations?: number;
  bon_client_bloque_autorisations?: number;
  password: string;
}

// Types for employee salary entries
export interface EmployeeSalaireEntry {
  id: number;
  employe_id: number;
  montant: number;
  note?: string | null;
  statut?: string;
  created_at: string;
  updated_at: string;
}

export interface EmployeeSalaireSummaryRow {
  employe_id: number;
  total: number;
}

// Vue globale des salaires (PDG) — salaire dû proraté + payé par employé
export interface SalairesGlobalRow {
  id: number;
  nom_complet: string | null;
  cin: string | null;
  role: string | null;
  salaire: number;
  date_embauche: string | null;
  created_at: string | null;
  deleted_at: string | null;
  present: boolean;
  total_working_days: number;
  worked_days: number;
  daily_rate: number;
  salaire_brut?: number; // avant retenues d'absences
  retenue_absences?: number;
  absences_completes?: number;
  absences_partielles?: number;
  salaire_du: number;
  paid_this_month: number;
  reste_a_payer: number;
  total_paid: number;
}

export interface SalairesGlobalResponse {
  month: string; // YYYY-MM
  employees: SalairesGlobalRow[];
}

export interface SalairesGlobalMonthRow {
  month: string; // YYYY-MM
  present: boolean;
  total_working_days: number;
  worked_days: number;
  daily_rate: number;
  salaire_brut?: number;
  retenue_absences?: number;
  absences_completes?: number;
  absences_partielles?: number;
  salaire_du: number;
  paid: number;
  reste_a_payer: number;
}

export interface SalairesGlobalMonthsResponse {
  employe: {
    id: number;
    nom_complet: string | null;
    cin: string | null;
    role: string | null;
    salaire: number;
    date_embauche: string | null;
    created_at: string | null;
    deleted_at: string | null;
  };
  months: SalairesGlobalMonthRow[];
}

// Vue par mois (tous employés) — détail par employé pour chaque mois
export interface SalairesByMonthEmployeeRow {
  id: number;
  nom_complet: string | null;
  cin: string | null;
  role: string | null;
  salaire: number;
  present: boolean;
  total_working_days: number;
  worked_days: number;
  daily_rate: number;
  salaire_brut?: number;
  retenue_absences?: number;
  absences_completes?: number;
  absences_partielles?: number;
  salaire_du: number;
  paid: number;
  reste_a_payer: number;
}

export interface SalairesByMonthRow {
  month: string; // YYYY-MM
  employes_count: number;
  total_du: number;
  total_paid: number;
  total_retenue_absences?: number;
  reste_a_payer: number;
  details: SalairesByMonthEmployeeRow[];
}

export interface SalairesByMonthResponse {
  months: SalairesByMonthRow[];
}

// Types pour les catégories
export interface Category {
  id: number;
  nom: string;
  nom_ar?: string | null;
  nom_en?: string | null;
  nom_zh?: string | null;
  description?: string;
  image_url?: string | null;
  ai_image_cost_usd?: number | string | null;
  ai_image_cost_estimated?: boolean | number;
  ai_image_model?: string | null;
  ai_image_quality?: string | null;
  /** Real products whose photos were used for the last AI image (returned by generate-image). */
  ai_image_source_products?: { id: number; designation: string }[];
  parent_id?: number | null;
  sort_order?: number | null;
  created_by?: number;
  updated_by?: number;
  created_at: string;
  updated_at: string;
}

export interface CreateCategoryData {
  nom: string;
  nom_ar?: string | null;
  nom_en?: string | null;
  nom_zh?: string | null;
  description?: string;
  image?: File;
  parent_id?: number | null;
}

export type ProductImageTarget = 'main_and_gallery' | 'gallery';

export interface ProductVariant {
  id?: number;
  product_id?: number;
  variant_name: string;
  variant_name_ar?: string | null;
  variant_name_en?: string | null;
  variant_name_zh?: string | null;
  color_name?: string | null;
  variant_type?: string;
  reference?: string;
  prix_achat: number;
  cout_revient?: number;
  cout_revient_pourcentage?: number;
    prix_gros?: number;
  prix_commercial?: number | null;
  prix_commercial_2?: number | null;
    prix_gros_pourcentage?: number;
    prix_vente_pourcentage?: number;
    prix_vente: number;
    prix_vente_2?: number;
  readonly prix_vente_3?: number;
    stock_quantity: number;
  image_url?: string | null;
  gallery?: Array<{
    id: number;
    image_url: string;
    position: number;
  }>;
  remise_client?: number;
  remise_artisan?: number;
  remise_promoteur?: number;
  created_at?: string;
  updated_at?: string;
}

export interface ProductUnit {
  id?: number;
  product_id?: number;
  unit_name: string;
  conversion_factor: number;
  // Optional override for selling price for this unit. When null/undefined => auto compute from product.prix_vente * conversion_factor
  prix_vente?: number | null;
  // Independent override for PV2; null means base PV2 multiplied by conversion_factor.
  prix_vente_2?: number | null;
  // 1 => default/auto price, 0 => manual override
  facteur_isNormal?: 0 | 1;
  is_default: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface Brand {
  id: number;
  nom: string;
  description?: string;
  image_url?: string;
  created_at: string;
  updated_at: string;
}

export interface CreateBrandData {
  nom: string;
  description?: string;
  image?: File;
}

export interface MaalemCategory {
  id: number;
  nom: string;
  nom_ar: string;
  nom_en?: string | null;
  nom_zh?: string | null;
  description: string | null;
  is_active: boolean;
  created_by?: number | null;
  updated_by?: number | null;
  created_at: string;
  updated_at: string;
  deleted_at?: string | null;
}

export interface SaveMaalemCategoryData {
  nom: string;
  nom_ar: string;
  nom_en: string | null;
  nom_zh: string | null;
  description: string | null;
  is_active: boolean;
}

export interface ServiceMaalemCategory {
  id: number;
  nom: string;
  nom_ar: string;
  nom_en?: string | null;
  nom_zh?: string | null;
  description: string | null;
  is_active: boolean;
  deleted_at?: string | null;
}

export interface Service {
  id: number;
  nom: string;
  nom_ar: string;
  nom_en?: string | null;
  nom_zh?: string | null;
  description: string | null;
  description_ar: string | null;
  description_en?: string | null;
  description_zh?: string | null;
  image_url: string | null;
  is_active: boolean;
  is_published: boolean;
  categories: ServiceMaalemCategory[];
  created_by?: number | null;
  updated_by?: number | null;
  created_at: string;
  updated_at: string;
  deleted_at?: string | null;
}

export interface SaveServiceData {
  nom: string;
  nom_ar: string;
  nom_en: string | null;
  nom_zh: string | null;
  description: string | null;
  description_ar: string | null;
  description_en: string | null;
  description_zh: string | null;
  is_active: boolean;
  is_published: boolean;
  category_ids: number[];
  image?: File | null;
  remove_image?: boolean;
}

// Types pour les produits (stock)
export interface Product {
  id: number;
  is_verified?: boolean | number;
  // reference is now id as string (derived from backend); keep optional for compatibility
  reference?: string;
  reference_2?: string | null;
  designation: string;
  old_designation?: string | null;
  categorie_id: number;
  category_ids?: number[];
  categorie?: Category;
  categories?: Category[];
  brand_id?: number | null;
  brand?: Brand;
  quantite: number;
  kg?: number | null;
  prix_achat: number;
  cout_revient_pourcentage: number;
  cout_revient: number;
  prix_gros_pourcentage: number;
  prix_gros: number;
  prix_commercial?: number | null;
  prix_commercial_2?: number | null;
  prix_vente_pourcentage: number;
  prix_vente: number;
  prix_vente_2?: number;
  readonly prix_vente_3?: number;
  est_service: boolean;
  rappel_non_calcule?: boolean;
  non_stockable?: boolean;
  image_url?: string | null;
  remise_client?: number;
  remise_artisan?: number;
  remise_promoteur?: number;
  
  // Gallery images
  gallery?: Array<{
    id: number;
    image_url: string;
    position: number;
  }>;
  
  // Multi-language fields
  
  // Multi-language fields
  fiche_technique?: string | null;
  fiche_technique_ar?: string | null;
  fiche_technique_en?: string | null;
  fiche_technique_zh?: string | null;

  description?: string | null;
  description_ar?: string | null;
  description_en?: string | null;
  description_zh?: string | null;

  designation_ar?: string | null;
  designation_en?: string | null;
  designation_zh?: string | null;

  pourcentage_promo?: number;
  ecom_published?: boolean;
  stock_partage_ecom?: boolean;
  stock_partage_ecom_qty?: number;
  has_variants?: boolean;
  isObligatoireVariant?: boolean;
  base_unit?: string;
  categorie_base?: 'Professionel' | 'Maison' | null;
  variants?: ProductVariant[];
  units?: ProductUnit[];
  created_by?: number;
  updated_by?: number;
  created_at: string;
  updated_at: string;
}

export interface CreateProductData {
  designation?: string;
  reference_2?: string | null;
  categorie_id?: number;
  category_ids?: number[];
  quantite?: number;
  kg?: number | null;
  prix_achat?: number;
  cout_revient_pourcentage?: number;
  prix_gros_pourcentage?: number;
  prix_vente_pourcentage?: number;
  prix_vente_2?: number;
  prix_commercial?: number | null;
  prix_commercial_2?: number | null;
  readonly prix_vente_3?: number;
  est_service?: boolean;
  rappel_non_calcule?: boolean;
  non_stockable?: boolean;
  remise_client?: number;
  remise_artisan?: number;
  remise_promoteur?: number;
  description?: string;
  pourcentage_promo?: number;
  ecom_published?: boolean;
  stock_partage_ecom?: boolean;
  stock_partage_ecom_qty?: number;
  has_variants?: boolean;
  isObligatoireVariant?: boolean;
  base_unit?: string;
  variants?: ProductVariant[];
  units?: ProductUnit[];
}

// Types pour les contacts
export interface ContactGroup {
  id: number;
  name: string;
  created_at: string;
  updated_at: string;
  contacts_count?: number;
}

export interface Contact {
  is_commercial?: boolean | number;
  commercial_id?: number | null;
  id: number;
  reference?: string; // Référence auto-générée
  societe?: string | null;
  nom_complet: string;
  prenom?: string | null;
  nom?: string | null;
  type: 'Client' | 'Fournisseur';
  type_compte?: 'Client' | 'Artisan' | 'Promoteur' | 'Artisan/Promoteur' | 'Fournisseur' | null;
  telephone?: string | null;
  email?: string | null;
  password?: string;
  adresse?: string | null;
  rib?: string | null;
  ice?: string | null;
  solde: number;
  solde_cumule?: number;
  total_cumule?: number | null;
  total_ventes?: number;
  total_paiements?: number;
  dernier_paiement_id?: number | null;
  dernier_paiement_montant?: number | null;
  dernier_paiement_date?: string | null;
  total_avoirs?: number;
  remise_account_id?: number | null;
  remise_gagnee_ancien?: number;
  remise_gagnee_nouveau?: number;
  remise_gagnee_ecommerce?: number;
  remise_gagnee_total?: number;
  remise_utilisee?: number;
  remise_disponible?: number;
  plafond?: number | null; // Plafond de crédit (clients)
  plafond_echeance?: number | null;
  cheques_echeanciers?: number;
  montant_garantie?: number | null;
  numero_garantie?: string | null;
  demande_artisan?: boolean;
  artisan_approuve?: boolean;
  artisan_approuve_par?: number | null;
  artisan_approuve_le?: string | null;
  artisan_note_admin?: string | null;
  auth_provider?: 'local' | 'google' | 'facebook' | 'none';
  google_id?: string | null;
  facebook_id?: string | null;
  provider_access_token?: string | null;
  provider_refresh_token?: string | null;
  provider_token_expires_at?: string | null;
  avatar_url?: string | null;
  email_verified?: boolean;
  source?: 'backoffice' | 'ecommerce';
  group_id?: number | null;
  group_name?: string | null;
  isSolde?: boolean; // Indique si le client peut commander en solde (crédit)
  is_charge?: boolean;
  is_remise_pour_maalem?: boolean | number;
  bloque?: boolean | number;
  ne_repond_pas?: boolean | number;
  client_taoufik?: boolean | number;
  rappel_date?: string | null;
  rappel_jours_initial?: number | null;
  rappel_defini_le?: string | null;
  rappel_defini_par?: number | null;
  rappel_jours_restants?: number | null;
  created_by?: number;
  updated_by?: number;
  created_at: string;
  updated_at: string;
  date_creation?: string; // alias pour created_at côté affichage
}

export interface CreateContactData {
  reference?: string;
  societe?: string | null;
  nom_complet: string;
  prenom?: string | null;
  nom?: string | null;
  type: 'Client' | 'Fournisseur';
  type_compte?: 'Client' | 'Artisan' | 'Promoteur' | 'Artisan/Promoteur' | 'Fournisseur' | null;
  telephone?: string | null;
  email?: string | null;
  password?: string;
  adresse?: string | null;
  rib?: string | null;
  ice?: string | null;
  solde?: number;
  plafond?: number | null;
  plafond_echeance?: number | null;
  montant_garantie?: number | null;
  numero_garantie?: string | null;
  isSolde?: boolean;
  demande_artisan?: boolean;
  artisan_approuve?: boolean;
  artisan_approuve_par?: number | null;
  artisan_approuve_le?: string | null;
  artisan_note_admin?: string | null;
  auth_provider?: 'local' | 'google' | 'facebook' | 'none';
  google_id?: string | null;
  facebook_id?: string | null;
  provider_access_token?: string | null;
  provider_refresh_token?: string | null;
  provider_token_expires_at?: string | null;
  avatar_url?: string | null;
  email_verified?: boolean;
  source?: 'backoffice' | 'ecommerce';
  group_id?: number | null;
  is_charge?: boolean;
  is_remise_pour_maalem?: boolean | number;
  bloque?: boolean | number;
}

// Types pour les véhicules
export interface Vehicule {
  /** Legacy creation date sent by some endpoints (else created_at). */
  date_creation?: string;
  id: number;
  nom: string;
  marque?: string;
  modele?: string;
  immatriculation: string;
  annee?: number;
  type_vehicule: 'Camion' | 'Camionnette' | 'Voiture' | 'Moto' | 'Autre';
  capacite_charge?: number;
  statut: 'Disponible' | 'En service' | 'En maintenance' | 'Hors service';
  employe_id?: number | null;
  created_by?: number;
  updated_by?: number;
  created_at: string;
  updated_at: string;
}

// Types pour les talons
export interface Talon {
  id: number;
  nom: string;
  phone?: string;
  created_at: string;
  updated_at: string;
}

export interface CreateTalonData {
  nom: string;
  phone?: string;
}

export interface UpdateTalonData {
  nom?: string;
  phone?: string;
}

export interface CreateVehiculeData {
  nom: string;
  marque?: string;
  modele?: string;
  immatriculation: string;
  annee?: number;
  type_vehicule?: 'Camion' | 'Camionnette' | 'Voiture' | 'Moto' | 'Autre';
  capacite_charge?: number;
  statut?: 'Disponible' | 'En service' | 'En maintenance' | 'Hors service';
  employe_id?: number | null;
}

// Types pour les bons
export interface Bon {
  created_by_role?: string | null;
  is_commercial?: boolean | number;
  commercial_id?: number | null;
  commercial_projet_id?: number | null;
  commercial_price_tier?: 'commercial' | 'commercial2' | 'gros' | 'vente';
  /** Sortie / avoir sold to a supplier (bons « vendre au fournisseur »). */
  vendre_au_fournisseur?: boolean | number | null;
  id: number;
  numero?: string;
  type: 'Commande' | 'Sortie' | 'Comptant' | 'Charge' | 'AvoirCharge' | 'Avoir' | 'AvoirFournisseur' | 'AvoirComptant' | 'Devis' | 'Vehicule' | 'Ecommerce' | 'AvoirEcommerce';
  date_creation: string;
  date_echeance?: string;
  client_id?: number;
  fournisseur_id?: number;
  // Free-text names (some endpoints don't use client_id/fournisseur_id)
  client_nom?: string;
  phone?: string | null;
  numero_gerant?: string | null;
  adresse_livraison?: string;
  montant_total: number;
  montant_ignorer?: number;
  livre?: boolean | 0 | 1;
  imprime?: boolean | 0 | 1;
  is_saisise?: boolean | 0 | 1;
  statut: 'Brouillon' | 'Validé' | 'Annulé' | 'Livré' | 'Payé' | 'Avoir' | 'En attente' | 'Envoyé' | 'Accepté' | 'Refusé' | 'Expiré' | 'Facturé';
  // Ecommerce (optional)
  customer_email?: string;
  payment_method?: string;
  payment_status?: string;
  delivery_method?: string;
  pickup_location_id?: number;
  pickup_location?: { id: number; name?: string; address?: string } | null;
  // Champs spécifiques véhicule (bons_vehicule)
  vehicule_id?: number;
  vehicule_nom?: string;
  vehicule?: string; // compatibilité ancienne si utilisée ailleurs
  lieu_chargement?: string;
  bon_origine_id?: number; // Pour les avoirs, lien vers le bon d'origine
  items: BonItem[];
  // Multi-vehicule livraison links (optional)
  livraisons?: Livraison[];
  created_by?: number;
  updated_by?: number;
  created_at: string;
  updated_at: string;
}

export interface BonItem {
  id: number;
  bon_id: number;
  produit_id: number;
  quantite: number;
  prix_unitaire: number;
  montant_ligne: number;
  unite_special?: 0 | 1 | boolean;
  nbr_barre?: number | null;
  facteur_barre?: number | null;
  designation_custom?: string; // Désignation personnalisée modifiable
  produit?: Product;
}

export interface CreateBonData {
  type: 'Commande' | 'Sortie' | 'Comptant' | 'Charge' | 'AvoirCharge' | 'Avoir' | 'AvoirFournisseur' | 'AvoirComptant' | 'Devis' | 'Vehicule' | 'Ecommerce' | 'AvoirEcommerce';
  date_creation: string;
  date_echeance?: string;
  client_id?: number;
  fournisseur_id?: number;
  vehicule_id?: number;
  lieu_chargement?: string;
  phone?: string | null;
  numero_gerant?: string | null;
  adresse_livraison?: string;
  bon_origine_id?: number; // Pour les avoirs, lien vers le bon d'origine
  items: Omit<BonItem, 'id' | 'bon_id'>[];
  // New: allow attaching multiple vehicules with optional chauffeur
  livraisons?: Array<{
    vehicule_id: number;
    user_id?: number | null;
  }>;
}

export interface Livraison {
  id?: number;
  bon_type?: string;
  bon_id?: number;
  vehicule_id: number;
  user_id?: number | null;
  vehicule_nom?: string;
  chauffeur_nom?: string;
}

// Types pour les paiements
export interface Payment {
  id: number;
  is_saisise?: boolean | 0 | 1;
  numero: string;
  payment_group_id?: string | null;
  type_paiement: 'Client' | 'Fournisseur';
  contact_id: number | null; // ID du client ou fournisseur
  payment?: number;
  remise_account_id?: number | null;
  remise_account_type?: 'client-remise' | 'client_abonne' | 'direct-client' | null;
  remise_account_name?: string | null;
  bon_id?: number;
  bon_type?: string | null; // Type du bon (pour éviter collisions d'IDs entre tables)
  talon_id?: number; // ID du talon associé
  montant_total: number;
  montant_ignorer?: number;
  remise?: number | boolean;
  mode_paiement: 'Espèces' | 'Chèque' | 'Traite' | 'Virement' | 'TPE' | 'Remise';
  date_paiement: string | null;
  designation: string;
  // Champs spécifiques pour Chèque et Traite
  date_echeance?: string;
  banque?: string;
  personnel?: string; // Nom de la personne
  code_reglement?: string; // Code/référence libre (chèque/virement/traite)
  // Champ spécifique pour Virement
  reference_virement?: string;
  // Nouveaux champs pour compatibilité CaissePage
  montant?: number; // Alias pour montant_total
  reference?: string; // Alias pour reference_virement
  notes?: string; // Alias pour designation
  statut?: 'En attente' | 'Validé' | 'Refusé' | 'Annulé';
  // Champ pour les images des chèques et traites
  image_url?: string;
  created_by?: number;
  updated_by?: number;
  created_at: string;
  updated_at: string;
  payment_lines?: Payment[];
  grouped_payment_count?: number;
}

export interface CreatePaymentData {
  numero: string;
  payment_group_id?: string | null;
  type_paiement: 'Client' | 'Fournisseur';
  contact_id: number | null;
  payment?: number;
  remise_account_id?: number | null;
  remise_account_type?: 'client-remise' | 'client_abonne' | 'direct-client' | null;
  remise_account_name?: string | null;
  bon_id?: number;
  bon_type?: string | null;
  montant_total: number;
  montant_ignorer?: number;
  remise?: number | boolean;
  mode_paiement: 'Espèces' | 'Chèque' | 'Traite' | 'Virement' | 'TPE' | 'Remise';
  date_paiement: string | null;
  designation: string;
  date_echeance?: string;
  banque?: string;
  personnel?: string;
  reference_virement?: string;
  statut?: 'En attente' | 'Validé' | 'Refusé' | 'Annulé';
}

// Types pour les réponses API
export interface ApiResponse<T> {
  data: T;
  message?: string;
  success: boolean;
}

export interface PaginatedResponse<T> {
  data: T[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

// Types pour les erreurs
export interface ApiError {
  message: string;
  status?: number;
  field?: string;
}

// Types pour les véhicules
export interface Vehicle {
  id: number;
  immatriculation: string;
  marque: string;
  modele?: string;
  chauffeur?: string;
  telephone_chauffeur?: string;
  capacite?: string;
  notes?: string;
  created_by?: number;
  updated_by?: number;
  created_at: string;
  updated_at: string;
}

export interface CreateVehicleData {
  immatriculation: string;
  marque: string;
  modele?: string;
  chauffeur?: string;
  telephone_chauffeur?: string;
  capacite?: string;
  notes?: string;
}

// Types pour les filtres et recherche
export interface FilterState {
  search?: string;
  dateFrom?: string;
  dateTo?: string;
  status?: string;
  type?: string;
  page?: number;
  limit?: number;
}

// Types pour les anciens talons caisse (saisie manuelle)
export interface OldTalonCaisse {
  id: number;
  date_paiement: string | null; // Date du paiement
  fournisseur: string; // Nom du fournisseur
  montant_cheque: number; // Montant du chèque
  date_cheque: string; // Date du chèque
  numero_cheque?: string | null; // Numéro du chèque (optionnel)
  validation: 'Validé' | 'En attente' | 'Refusé' | 'Annulé'; // Statut de validation
  banque?: string; // Nom de la banque
  personne?: string; // Nom de la personne
  factures?: string; // Informations sur les factures
  disponible?: string; // Statut de disponibilité
  id_talon: number; // ID du talon associé
  created_at: string;
  updated_at: string;
}

export interface CreateOldTalonCaisseData {
  date_paiement: string | null;
  fournisseur: string;
  montant_cheque: number;
  date_cheque: string;
  numero_cheque?: string | null; // Optionnel et peut être null
  validation?: 'Validé' | 'En attente' | 'Refusé' | 'Annulé';
  banque?: string;
  personne?: string; // Nom de la personne
  factures?: string; // Informations sur les factures
  disponible?: string; // Statut de disponibilité
  id_talon: number;
}
