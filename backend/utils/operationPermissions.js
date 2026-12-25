import pool from '../db/pool.js';
import { normalizePermissionFlag } from './clientCollaborationPermissions.js';

const group = (key, label, href, permissions) => ({
  key, label, page: label, href,
  description: 'Droits sur les opérations. Les restrictions de rôle et les validations propres à chaque fonction restent applicables.',
  permissions: permissions.map(([key, label, description]) => ({ key, label, description, column: `autor_${key}`, defaultEnabled: !['bon_edition_complete', 'commande_creer_modifier', 'bon_reouvrir'].includes(key) })),
});

// Initially enabled to preserve existing access. The PDG can revoke each action independently.
export const OPERATION_PERMISSION_GROUPS = Object.freeze([
  group('product_actions', 'Produits · opérations', '/stock', [
    ['produit_creer', 'Créer des produits', 'Ajouter un produit au catalogue.'],
    ['produit_modifier', 'Modifier les produits', 'Modifier une fiche, ses variantes et ses unités.'],
    ['produit_archiver', 'Archiver les produits', 'Retirer un produit actif du catalogue.'],
    ['stock_corriger', 'Corriger le stock', 'Modifier directement la quantité en stock d’un produit.'],
  ]),
  group('catalog_actions', 'Catégories et marques', '/categories', [
    ['categories_gerer', 'Gérer les catégories', 'Créer, modifier, réordonner et supprimer des catégories.'],
    ['marques_gerer', 'Gérer les marques', 'Créer, modifier et supprimer des marques.'],
  ]),
  group('media_actions', 'Fiches produits · outils', '/product-photos', [
    ['photos_gerer', 'Gérer les photos', 'Ajouter, traiter, modifier et supprimer les photos produits.'],
    ['noms_corriger', 'Corriger les noms', 'Importer et appliquer les corrections de noms produits.'],
    ['images_ameliorer', 'Améliorer les images', 'Lancer et modifier les traitements d’amélioration des images.'],
  ]),
  group('depot_actions', 'Stock dépôt · transferts', '/stock-depot-2', [
    ['depot_transferer', 'Transférer du stock', 'Créer un transfert entre les dépôts.'],
    ['depot_annuler', 'Annuler un transfert', 'Annuler un transfert et rétablir les quantités.'],
  ]),
  group('import_actions', 'Imports Excel', '/import', [
    ['import_produits', 'Importer les produits', 'Importer des produits depuis un fichier Excel.'],
    ['import_contacts', 'Importer les contacts', 'Importer des clients et fournisseurs depuis un fichier Excel.'],
  ]),
  group('charge_actions', 'Bons de charge · opérations', '/bons?tab=Charge', [
    ['charge_creer', 'Créer une charge', 'Créer un bon de charge ou un avoir de charge.'],
    ['charge_modifier', 'Modifier une charge', 'Modifier un bon, son statut ou son inclusion en caisse.'],
    ['charge_supprimer', 'Supprimer une charge', 'Supprimer un bon de charge ou un avoir.'],
    ['charge_regler', 'Enregistrer les règlements', 'Ajouter un paiement sur une charge non payée.'],
    ['charge_paiement_supprimer', 'Supprimer les règlements', 'Supprimer un paiement de charge et recalculer le reste.'],
  ]),
  group('bon_actions', 'Bons · opérations', '/bons', [
    ['bon_creer', 'Créer des bons', 'Créer les commandes, sorties, comptants, devis et avoirs.'],
    ['bon_modifier', 'Modifier les bons', 'Modifier les bons, leurs statuts et leurs règlements comptants.'],
    ['bon_edition_complete', 'Modifier tous les bons hors charges et vendre sous la marge minimale', 'Autorise la modification des bons ouverts malgré le rôle et les prix sous la marge minimale, mais jamais sous le coût de revient (réservé au PDG ou aux autorisations par nombre de bons). Nécessite Modifier les bons. Hors charges et avoirs sur charges.'],
    ['commande_creer_modifier', 'Créer et modifier les commandes', 'Autorise la création et la modification des commandes ouvertes par un employé.'],
    ['bon_reouvrir', 'Remettre un bon validé en attente', 'Autorise le passage de Validé à En attente, sans accorder le droit de validation.'],
    ['bon_annuler', 'Annuler les bons', 'Autorise l’annulation des bons et commandes e-commerce.'],
    ['bon_supprimer', 'Supprimer les bons', 'Supprimer les bons et les règlements comptants.'],
  ]),
  group('payment_actions', 'Caisse · opérations', '/caisse', [
    ['paiement_creer', 'Créer les paiements', 'Enregistrer les paiements en caisse.'],
    ['paiement_modifier', 'Modifier les paiements', 'Modifier les paiements et leurs statuts.'],
    ['paiement_supprimer', 'Supprimer les paiements', 'Supprimer les paiements.'],
  ]),
]);

export const OPERATION_PERMISSIONS = Object.freeze(OPERATION_PERMISSION_GROUPS.flatMap(group => group.permissions));
export const OPERATION_PERMISSION_COLUMNS = Object.freeze(OPERATION_PERMISSIONS.map(p => p.column));

// Jamais accordé à un compte Commercial : écritures sur le catalogue et le stock,
// modification et suppression des bons et des paiements.
const COMMERCIAL_READ_ONLY = new Set([
  'produit_creer', 'produit_modifier', 'produit_archiver', 'stock_corriger', 'categories_gerer', 'marques_gerer',
  'photos_gerer', 'noms_corriger', 'images_ameliorer', 'depot_transferer', 'depot_annuler', 'import_produits',
  'bon_modifier', 'bon_edition_complete', 'commande_creer_modifier', 'bon_reouvrir', 'bon_supprimer', 'charge_modifier', 'charge_supprimer', 'charge_paiement_supprimer',
  'paiement_modifier', 'paiement_supprimer',
]);

export function normalizeOperationPermissions(user) {
  return Object.fromEntries(OPERATION_PERMISSIONS.map(p => [p.key,
    Boolean(user?.role) && !((user.role === 'Commercial' || user.is_commercial_account) && COMMERCIAL_READ_ONLY.has(p.key)) && user?.type_compte == null && (user.role === 'PDG' ||
      (user[p.column] == null ? p.defaultEnabled : normalizePermissionFlag(user[p.column]))),
  ]));
}

let schemaReady;
export function ensureOperationPermissionSchema(db = pool) {
  if (!schemaReady) schemaReady = (async () => {
    const [columns] = await db.query('SHOW COLUMNS FROM employees');
    const existing = new Set(columns.map(c => c.Field));
    const missing = OPERATION_PERMISSION_COLUMNS.filter(column => !existing.has(column));
    for (const column of missing) {
      const enabled = OPERATION_PERMISSIONS.find(p => p.column === column).defaultEnabled;
      try { await db.query(`ALTER TABLE employees ADD COLUMN ${column} TINYINT(1) NOT NULL DEFAULT ${enabled ? 1 : 0}`); }
      catch (error) { if (error.code !== 'ER_DUP_FIELDNAME') throw error; }
    }
  })().catch(error => { schemaReady = null; throw error; });
  return schemaReady;
}

export function hasFullBonEdit(user) {
  const rights = normalizeOperationPermissions(user);
  return rights.bon_modifier && rights.bon_edition_complete;
}

export function hasDelegatedCommandeEdit(user) {
  const rights = normalizeOperationPermissions(user);
  return user?.role === 'Employé' && rights.commande_creer_modifier && rights.bon_modifier;
}

export function hasDelegatedCommandeCreate(user) {
  const rights = normalizeOperationPermissions(user);
  return user?.role === 'Employé' && rights.commande_creer_modifier && rights.bon_creer;
}

export function canReopenValidatedBon(user, oldStatus, newStatus) {
  const rights = normalizeOperationPermissions(user);
  return rights.bon_reouvrir && (rights.bon_modifier || rights.charge_modifier) && oldStatus === 'Validé' && newStatus === 'En attente';
}

export function canChangeValidatedBonStatus(user, oldStatus, newStatus) {
  if (user?.role !== 'Employé' || oldStatus !== 'Validé' || newStatus === oldStatus) return true;
  return canReopenValidatedBon(user, oldStatus, newStatus);
}

export function operationForRequest(method, path) {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) return null;
  let decoded;
  try { decoded = decodeURIComponent(path); } catch { return null; }
  // Match Express's case-insensitive routes and numeric IDs accepted by Number().
  const route = decoded.toLowerCase().replace(/\/$/, '').split('/').map(segment =>
    segment && Number.isSafeInteger(Number(segment)) && Number(segment) > 0 ? String(Number(segment)) : segment,
  ).join('/');
  if (/^\/api\/import\/products-excel(?:\/|$)/.test(route)) return 'import_produits';
  if (/^\/api\/import\/contacts-excel(?:\/|$)/.test(route)) return 'import_contacts';
  if (/^\/api\/categories(?:\/|$)/.test(route)) return 'categories_gerer';
  if (/^\/api\/brands(?:\/|$)/.test(route)) return 'marques_gerer';
  if (/^\/api\/product-photos(?:\/|$)/.test(route)) return 'photos_gerer';
  if (/^\/api\/product-name-corrections(?:\/|$)/.test(route)) return 'noms_corriger';
  if (/^\/api\/product-image-enhancement(?:\/|$)/.test(route)) return 'images_ameliorer';
  if (/^\/api\/products\/\d+\/stock$/.test(route)) return 'stock_corriger';
  if (route === '/api/products' && method === 'POST') return 'produit_creer';
  if (/^\/api\/products\/\d+$/.test(route)) return method === 'DELETE' ? 'produit_archiver' : 'produit_modifier';
  if (/^\/api\/products\/\d+\/(?:variants|units|base-unit|image|image-main-gallery|ecom-stock)(?:\/|$)/.test(route)) return 'produit_modifier';
  if (/^\/api\/products\/(?:convert-to-variants|clone-photos|bulk-attachment|snapshots|category-order)(?:\/|$)/.test(route)) return 'produit_modifier';
  if (route === '/api/stock-depot/transferts' && method === 'POST') return 'depot_transferer';
  if (/^\/api\/stock-depot\/transferts\/\d+\/annuler$/.test(route)) return 'depot_annuler';
  if (/^\/api\/charges\/\d+\/paiements(?:\/\d+)?$/.test(route)) return method === 'DELETE' ? 'charge_paiement_supprimer' : 'charge_regler';
  if (/^\/api\/charges(?:\/|$)/.test(route)) return method === 'DELETE' ? 'charge_supprimer' : route === '/api/charges' && method === 'POST' ? 'charge_creer' : 'charge_modifier';
  if (/^\/api\/(?:commandes|sorties|comptant|devis|avoirs_client|avoirs_fournisseur|avoirs_comptant|avoirs_ecommerce|bons_vehicule)(?:\/|$)/.test(route)) {
    return method === 'DELETE' ? 'bon_supprimer' : method === 'POST' && route.split('/').length === 3 ? 'bon_creer' : 'bon_modifier';
  }
  if (route === '/api/bons' && method === 'POST') return 'bon_creer';
  if (/^\/api\/bons\/(?!paged(?:\/|$)|context(?:\/|$))/.test(route)) return method === 'DELETE' ? 'bon_supprimer' : 'bon_modifier';
  if (/^\/api\/payments(?:\/|$)/.test(route)) return method === 'DELETE' ? 'paiement_supprimer' : method === 'POST' ? 'paiement_creer' : 'paiement_modifier';
  return null;
}

export function enforceOperationPermissions(req, res, next) {
  const permission = operationForRequest(req.method, req.path);
  const rights = normalizeOperationPermissions(req.user);
  const status = String(req.body?.statut ?? req.body?.status ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
  const bonMutation = /^\/api\/(?:bons|commandes|sorties|comptant|devis|charges|avoirs_client|avoirs_fournisseur|avoirs_comptant|avoirs_ecommerce|bons_vehicule|ecommerce\/orders)(?:\/|$)/i.test(req.path);
  if (req.user?.role && req.method !== 'GET' && bonMutation && ['annule', 'cancelled', 'canceled'].includes(status) && !rights.bon_annuler) {
    return res.status(403).json({ message: 'L’annulation des bons n’est pas autorisée pour ce compte.', permission: 'bon_annuler' });
  }
  if (!permission) return next();
  if (rights[permission]) {
    // Full-document updates are separate from status, payment and cash actions.
    const documentEdit = req.method === 'PUT' &&
      /^\/api\/(commandes|sorties|comptant|devis|avoirs_client|avoirs_fournisseur|avoirs_comptant|bons_vehicule)\/[^/]+\/?$/i.test(req.path);
    if (!documentEdit || ['PDG', 'ManagerPlus', 'Manager', 'ChefChauffeur'].includes(req.user.role) ||
        rights.bon_edition_complete || (/^\/api\/commandes\//i.test(req.path) && rights.commande_creer_modifier)) return next();
    return res.status(403).json({ message: 'Modification de bon non autorisée.', permission: 'bon_edition_complete' });
  }
  return res.status(403).json({ message: 'Cette opération n’est pas autorisée. Le PDG peut modifier ce droit dans Autorisations.', permission });
}
