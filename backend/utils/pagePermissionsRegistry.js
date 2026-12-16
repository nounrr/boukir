import { OPERATION_PERMISSION_GROUPS, ensureOperationPermissionSchema } from './operationPermissions.js';
import {ensureEmployeeBonsSchema} from './employeeBons.js';
import { ensureFactureSchema } from './factures.js';
import { ensureGestionFacturesPermissionSchema } from './gestionFacturesPermissions.js';
import { ensureProjetPermissionSchema } from './projetPermissions.js';
import pool from '../db/pool.js';
import { normalizePermissionFlag } from './clientCollaborationPermissions.js';
import { ensureFondCaissePermissionSchema } from './fondCaissePermissions.js';
import { ensureStatsDetailsPermissionSchema } from './statsDetailsPermissions.js';
import { ensureSalePriceCorrectionPermissionSchema } from './salePriceCorrectionPermissions.js';
import { ensureInternalPricePermissionSchema } from './internalPricePermissions.js';
import { ensureArchivedProductPermissionSchema } from './archivedProductPermissions.js';
import { PURCHASE_HISTORY_PRICE_COLUMN, ensurePurchaseHistoryPricePermissionSchema } from './purchaseHistoryPricePermissions.js';
import { COMPTANT_PAYMENT_VERIFICATION_COLUMN, ensureComptantPaymentVerificationPermissionSchema } from './comptantPaymentVerificationPermissions.js';
import { EMPLOYEE_PAGE_COLUMNS, ensureEmployeePagePermissionSchema, normalizeEmployeePagePermissions } from './employeePagePermissions.js';
import { CHARGE_PAGE_COLUMNS, ensureChargePermissionSchema } from './chargePermissions.js';
import { ECOMMERCE_BONS_COLUMN, ensureEcommerceBonPermissionSchema } from './ecommerceBonPermissions.js';

/**
 * Registre unique des autorisations par page.
 *
 * Chaque entree decrit un drapeau deja stocke sur la table `employees`. Les
 * anciennes pages d'autorisation (collaboration clients, avis Maalem, absences,
 * fond de caisse, statistiques detaillees) restent fonctionnelles : elles
 * lisent et ecrivent exactement les memes colonnes. Cette page centralisee est
 * une seconde porte d'entree, pas un second stockage.
 *
 * Pour ajouter une page :
 *  1. ajouter la colonne sur `employees` (migration + ensure*Schema) ;
 *  2. ajouter une entree `permissions` dans le groupe correspondant ;
 *  3. rien d'autre : l'API et l'ecran PDG s'adaptent automatiquement.
 */
export const PAGE_PERMISSION_GROUPS = Object.freeze([
  ...OPERATION_PERMISSION_GROUPS,
  {
    key: 'delivery', label: 'Livraisons', page: 'Livraisons', href: '/livraisons',
    description: 'Accès au suivi des livraisons, à la file d’attente et aux statistiques.',
    permissions: [{ key: 'access', column: 'acces_livraisons', storage: 'delivery', label: 'Accéder aux livraisons', description: 'Consulter et gérer les tournées et leurs résultats.' }],
  },
  {key:'employee_bons',label:'Bons employés',page:'Bons employés',href:'/bons-employes',description:'Enregistrer un montant pris par un employé dans son suivi existant.',permissions:[{key:'view',column:'acces_bons_employes',label:'Accéder aux bons employés',description:'Consulter et créer les bons employés. Hors PDG, les montants restent en attente de validation.'}]},
  {
    key: 'factures', label: 'Factures', page: 'Factures', href: '/factures',
    description: 'Factures clients : fichiers, montants, mois et échéances.',
    permissions: [{ key: 'view', column: 'acces_factures', label: 'Accéder à la page Factures', description: 'Consulter, joindre et modifier les factures clients.' }],
  },
  {
    key: 'gestion_factures', label: 'Gestion factures', page: 'Gestion factures', href: '/gestion-factures',
    description: 'Sociétés de facturation, tiers, documents, PDF et statistiques. La validation et l’annulation des factures et avoirs modifient le stock existant.',
    permissions: [{ key: 'manage', column: 'acces_gestion_factures', label: 'Gérer la facturation des sociétés', description: 'Créer les sociétés et tiers, éditer, valider et annuler les factures et avoirs ; gérer les devis et bons de livraison.' }],
  },
  {
    key: 'projets', label: 'Projets', page: 'Projets', href: '/projets',
    description: 'Accès à l’espace projets : devis, avances, bons, charges et situations. Le mot de passe spécial reste obligatoire.',
    permissions: [{ key: 'view', column: 'acces_projets', label: 'Accéder à la page Projets', description: 'Afficher la page et utiliser les fonctions de suivi des projets après déverrouillage.' }],
  },
  {
    key: 'employees',
    label: 'Employés · pages et données',
    page: 'Employés, documents, salaires et archives',
    href: '/employees',
    description: 'Accès en consultation aux données des employés. Les opérations de gestion conservent leurs restrictions. Chaque employé conserve l’accès à ses propres données.',
    permissions: [
      { key: 'view', column: EMPLOYEE_PAGE_COLUMNS.view, label: 'Liste et fiches employés', description: 'Consulter les identités, rôles et dates d’embauche.' },
      { key: 'documents', column: EMPLOYEE_PAGE_COLUMNS.documents, label: 'Documents des employés', description: 'Consulter et télécharger les documents des autres employés.', requires: 'view' },
      { key: 'salaries', column: EMPLOYEE_PAGE_COLUMNS.salaries, label: 'Versements de salaires', description: 'Consulter les montants versés, les notes et les statuts.', requires: 'view' },
      { key: 'salary_details', column: EMPLOYEE_PAGE_COLUMNS.salary_details, label: 'Salaires prévus et vue globale', description: 'Voir les salaires prévus, les calculs détaillés et la page Salaires.', requires: 'salaries' },
      { key: 'archives', column: EMPLOYEE_PAGE_COLUMNS.archives, label: 'Employés archivés', description: 'Consulter les employés archivés. La restauration reste réservée au PDG.', requires: 'view' },
      { key: 'edit', column: EMPLOYEE_PAGE_COLUMNS.edit, label: 'Modifier les employés', description: 'Modifier nom, CIN et date d’embauche (le salaire exige « Salaires prévus »). Avec toutes les cases de cette rubrique cochées : gestion complète — créer, modifier (rôle, mot de passe), supprimer et restaurer les employés, sauf les comptes PDG.', requires: 'view' },
    ],
  },
  {
    key: 'charges',
    label: 'Charges · page et charges fixes',
    page: 'Charges',
    href: '/charges',
    description: 'Accès à la page Charges et gestion des charges fixes mensuelles.',
    permissions: [
      { key: 'view', column: CHARGE_PAGE_COLUMNS.view, label: 'Accéder à la page Charges', description: 'Ouvrir la page Charges (semaine en cours) et les charges archivées, et consulter les charges fixes.' },
      { key: 'fixed', column: CHARGE_PAGE_COLUMNS.fixed, label: 'Modifier les charges fixes', description: 'Ajouter, modifier et supprimer les charges fixes mensuelles.', requires: 'view' },
    ],
  },
  {
    key: 'internal_prices',
    label: 'Prix d’achat et coût de revient',
    page: 'Tous les écrans, bons et PDF',
    href: '/stock',
    legacyPage: '/employees/internal-price-permissions',
    description: 'Autorise l’affichage des prix internes et des marges calculées à partir de ces prix.',
    permissions: [{
      key: 'view',
      column: 'acces_prix_internes',
      label: 'Voir les prix internes',
      description: 'Prix d’achat, coût de revient et calculs dérivés dans toute l’application.',
    }],
  },
  {
    key: 'purchase_history_prices',
    label: 'Stock · historique d’achat',
    page: 'Stock · popup produit',
    href: '/stock',
    description: 'Modification du coût de revient et du prix gros dans l’historique d’achat (snapshots) du popup produit. Nécessite aussi « Voir les prix internes ».',
    permissions: [{
      key: 'edit_cost_wholesale',
      column: PURCHASE_HISTORY_PRICE_COLUMN,
      label: 'Modifier coût de revient et prix gros',
      description: 'Changer le coût de revient, le prix gros et leurs pourcentages dans l’historique d’achat.',
    }],
  },
  {
    key: 'clients',
    label: 'Clients · commentaires & rappels',
    page: 'Fiches contacts',
    href: '/clients',
    description:
      "Collaboration sur les fiches clients : commentaires internes et rappels de suivi.",
    legacyPage: '/employees/client-collaboration-permissions',
    permissions: [
      {
        key: 'commentaires_clients',
        column: 'acces_commentaires_clients',
        label: 'Commentaires clients',
        description: 'Lire et ecrire les commentaires internes sur les fiches clients.',
      },
      {
        key: 'rappels_clients',
        column: 'acces_rappels_clients',
        label: 'Rappels clients',
        description: 'Creer et suivre les rappels programmes sur les fiches clients.',
      },
    ],
  },
  {
    key: 'maalem_reviews',
    label: 'Avis Maalem',
    page: 'Avis Maalem',
    href: '/maalem-reviews',
    description:
      "Moderation des avis laisses sur les maalems. Reserve aux roles Manager et ManagerPlus.",
    legacyPage: '/employees/maalem-review-permissions',
    allowedRoles: ['Manager', 'ManagerPlus'],
    permissions: [
      {
        key: 'view',
        column: 'acces_avis_maalem',
        label: 'Consulter les avis',
        description: 'Ouvrir la page des avis. Requis par les trois droits suivants.',
      },
      {
        key: 'moderate',
        column: 'moderation_avis_maalem',
        label: 'Moderer',
        description: 'Publier, masquer ou rejeter un avis.',
        requires: 'view',
      },
      {
        key: 'restore',
        column: 'restauration_avis_maalem',
        label: 'Restaurer',
        description: 'Restaurer un avis precedemment supprime.',
        requires: 'view',
      },
      {
        key: 'view_private_details',
        column: 'details_prives_avis_maalem',
        label: 'Details prives',
        description: "Voir les coordonnees de l'auteur d'un avis.",
        requires: 'view',
      },
    ],
  },
  {
    key: 'absences',
    label: 'Absences',
    page: 'Absences',
    href: '/absences',
    description: "Pointage des absences et statistiques associees.",
    legacyPage: '/absences',
    permissions: [
      {
        key: 'gestion',
        column: 'acces_gestion_absences',
        label: 'Gerer les absences',
        description: 'Marquer, modifier et supprimer les absences.',
      },
      {
        key: 'statistiques',
        column: 'acces_statistiques_absences',
        label: "Statistiques d'absences",
        description: "Consulter la page de statistiques d'absences.",
      },
    ],
  },
  {
    key: 'fond_caisse',
    label: 'Fond de caisse',
    page: 'Fond de caisse',
    href: '/fond-caisse',
    description:
      "L'employe autorise saisit uniquement le fond initial. Les donnees, calculs et details restent reserves au PDG.",
    legacyPage: '/fond-caisse',
    permissions: [
      {
        key: 'ouverture',
        column: 'acces_ouverture_fond_caisse',
        label: 'Ouvrir le fond initial',
        description: 'Saisir le montant, le mode et la date du fond initial de la caisse.',
      },
    ],
  },
  {
    key: 'archived_products',
    label: 'Produits archivés',
    page: 'Produits archivés',
    href: '/products/archived',
    description: 'Consulter les produits archivés et les restaurer.',
    permissions: [{
      key: 'access',
      column: 'acces_produits_archives',
      label: 'Accéder et restaurer',
      description: 'Ouvrir la page des produits archivés et restaurer des produits.',
    }],
  },
  {
    key: 'sale_price_corrections',
    label: 'Correction prix ventes',
    page: 'Correction prix ventes',
    href: '/products/sale-price-corrections',
    description: 'Consulter et corriger les prix de vente 1 et 2 des produits.',
    allowedRoles: ['ManagerPlus', 'Manager', 'Employé', 'Chauffeur'],
    permissions: [
      {
        key: 'access',
        column: 'acces_correction_prix_vente',
        label: 'Accéder et corriger',
        description: 'Ouvrir la page, appliquer des corrections et remettre une ligne à corriger.',
      },
    ],
  },
  {
    key: 'comptant_payment_verification',
    label: 'Comptant non payé',
    page: 'Bons · Comptant non payé',
    href: '/bons?tab=ComptantNonPaye',
    description: 'Les bons intégralement réglés attendent une vérification avant de passer dans Comptant payé.',
    permissions: [{
      key: 'verify',
      column: COMPTANT_PAYMENT_VERIFICATION_COLUMN,
      label: 'Vérifier les règlements',
      description: 'Confirmer un règlement complet et transférer le bon dans Comptant payé.',
    }],
  },
  {
    key: 'ecommerce_bons',
    label: 'Bons Ecommerce',
    page: 'Bons · Bon Ecommerce et Avoir Ecommerce',
    href: '/bons?tab=Ecommerce',
    description: 'Commandes passées sur la boutique en ligne et leurs avoirs. Le Chef chauffeur y a déjà accès par son rôle.',
    permissions: [{
      key: 'view',
      column: ECOMMERCE_BONS_COLUMN,
      label: 'Gestion complète des bons e-commerce',
      description: 'Accès complet (consulter, créer, modifier, changer le statut et les remises, créer et valider les avoirs) aux onglets Bon Ecommerce et Avoir Ecommerce.',
    }],
  },
  {
    key: 'stats_details',
    label: 'Statistiques detaillees',
    page: 'Statistiques detaillees',
    href: '/reports/details',
    description:
      'Matrices produits et clients : quantites, montants, remises et profits.',
    legacyPage: '/reports/details',
    permissions: [
      {
        key: 'consultation',
        column: 'acces_statistiques_details',
        label: 'Consulter la page',
        description: 'Ouvrir la page et lire les matrices produits / clients.',
      },
    ],
  },
]);

// Index plat : "groupe.permission" -> { group, permission }.
export const PAGE_PERMISSION_INDEX = Object.freeze(
  PAGE_PERMISSION_GROUPS.reduce((acc, group) => {
    group.permissions.forEach((permission) => {
      acc[`${group.key}.${permission.key}`] = { group, permission };
    });
    return acc;
  }, {})
);

export const PAGE_PERMISSION_COLUMNS = Object.freeze(
  PAGE_PERMISSION_GROUPS.flatMap((group) => group.permissions.filter(p => !p.storage).map((p) => p.column))
);

/** Le catalogue envoye au front : metadonnees seules, aucune valeur employe. */
export function getPagePermissionCatalog() {
  return PAGE_PERMISSION_GROUPS.map((group) => ({
    key: group.key,
    label: group.label,
    page: group.page,
    href: group.href,
    description: group.description,
    legacyPage: group.legacyPage,
    allowedRoles: group.allowedRoles || null,
    permissions: group.permissions.map((permission) => ({
      key: permission.key,
      label: permission.label,
      description: permission.description,
      requires: permission.requires || null,
    })),
  }));
}

/** Un role peut-il recevoir les droits de ce groupe ? Le PDG a tout d'office. */
export function isGroupApplicableToRole(group, role) {
  if (!role) return false;
  if (role === 'PDG') return true;
  if (!group.allowedRoles) return true;
  return group.allowedRoles.includes(role);
}

/**
 * Etat des autorisations d'un employe, groupe par page.
 * Reproduit exactement les regles des normalizers existants : le PDG a tout,
 * un compte client n'a rien, un role hors `allowedRoles` n'a rien.
 */
export function normalizePagePermissions(employee) {
  const role = employee?.role || null;
  const isClientAccount = employee?.type_compte != null;
  const isPdg = role === 'PDG';

  return PAGE_PERMISSION_GROUPS.reduce((acc, group) => {
    if (group.key === 'employees') {
      acc[group.key] = normalizeEmployeePagePermissions(employee);
      return acc;
    }
    const applicable = !isClientAccount && isGroupApplicableToRole(group, role);
    acc[group.key] = group.permissions.reduce((flags, permission) => {
      if (!applicable) flags[permission.key] = false;
      else if (isPdg) flags[permission.key] = true;
      else flags[permission.key] = employee?.[permission.column] == null && permission.defaultEnabled === true ? true : normalizePermissionFlag(employee?.[permission.column]);
      return flags;
    }, {});
    for (let pass = 0; pass < group.permissions.length; pass++) {
      for (const permission of group.permissions) {
        if (permission.requires && !acc[group.key][permission.requires]) acc[group.key][permission.key] = false;
      }
    }
    return acc;
  }, {});
}

/**
 * Valide une mise a jour partielle envoyee par le PDG.
 * `body.permissions` est un objet plat { "groupe.permission": booleen }.
 * Les dependances (`requires`) sont verifiees contre l'etat resultant, afin
 * qu'un droit ne puisse jamais rester actif sans son prerequis.
 */
export function parsePagePermissionUpdate(body, employee) {
  const updates = body?.permissions;
  if (!updates || typeof updates !== 'object' || Array.isArray(updates)) {
    return { valid: false, error: 'Le champ permissions doit etre un objet.' };
  }

  const entries = Object.entries(updates);
  if (entries.length === 0) {
    return { valid: false, error: 'Aucune permission a mettre a jour.' };
  }

  const current = normalizePagePermissions(employee);
  const next = JSON.parse(JSON.stringify(current));
  const columns = [];
  const external = [];

  for (const [path, value] of entries) {
    if (typeof value !== 'boolean') {
      return { valid: false, error: `La permission ${path} doit etre un booleen.` };
    }
    const entry = PAGE_PERMISSION_INDEX[path];
    if (!entry) {
      return { valid: false, error: `Permission inconnue : ${path}.` };
    }
    if (!isGroupApplicableToRole(entry.group, employee?.role)) {
      return {
        valid: false,
        error: `Le role ${employee?.role} ne peut pas recevoir les droits « ${entry.group.label} ».`,
      };
    }
    next[entry.group.key][entry.permission.key] = value;
    if (entry.permission.storage) external.push({ storage: entry.permission.storage, value });
    else columns.push({ column: entry.permission.column, value });
  }

  // Dependances : un droit fils ne survit pas a la perte de son parent.
  for (const group of PAGE_PERMISSION_GROUPS) {
    for (const permission of group.permissions) {
      if (!permission.requires) continue;
      if (next[group.key][permission.key] && !next[group.key][permission.requires]) {
        const parent = group.permissions.find((p) => p.key === permission.requires);
        return {
          valid: false,
          error: `« ${parent?.label || permission.requires} » est requis pour « ${permission.label} ».`,
        };
      }
    }
  }

  return { valid: true, columns, permissions: next, ...(external.length ? { external } : {}) };
}

/** Garantit que toutes les colonnes du registre existent avant lecture. */
export async function ensurePagePermissionSchema(db = pool) {
  await ensureOperationPermissionSchema(db);
  await db.query(`CREATE TABLE IF NOT EXISTS delivery_access (
    employee_id INT NOT NULL PRIMARY KEY, granted_by INT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  await ensureEmployeeBonsSchema(db);
  await ensureFactureSchema(db);
  await ensureGestionFacturesPermissionSchema(db);
  await ensureProjetPermissionSchema(db);
  await ensureEmployeePagePermissionSchema(db);
  await ensureChargePermissionSchema(db);
  await ensureInternalPricePermissionSchema(db);
  await ensureArchivedProductPermissionSchema(db);
  await ensurePurchaseHistoryPricePermissionSchema(db);
  await ensureComptantPaymentVerificationPermissionSchema(db);
  await ensureFondCaissePermissionSchema(db);
  await ensureStatsDetailsPermissionSchema(db);
  await ensureSalePriceCorrectionPermissionSchema(db);
  await ensureEcommerceBonPermissionSchema(db);
}
