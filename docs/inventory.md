# Inventaire — Enregistrement et Consultation

Ce document explique comment l'inventaire est enregistré sans modifier le stock actuel, comment le consulter, et comment l'enregistrer en base de données si vous souhaitez persister les snapshots côté DB.

## Vue d'ensemble
- Objectif: capturer un "snapshot" du stock à un instant T (valeurs quantités/prix), sans changer les quantités en temps réel.
- Par défaut (implémenté): enregistrement fichier (JSON + CSV) dans `backend/uploads/inventory/YYYY-MM-DD/`.
- Sécurité: seul `PDG` et `ManagerPlus` peuvent créer un snapshot; tous les utilisateurs authentifiés peuvent lister/consulter.

## Accès & Rôles
- Création de snapshot: rôle `PDG` ou `ManagerPlus` (contrôlé dans le backend).
- Lecture/liste: requiert authentification (les endpoints sont montés via le routeur protégé).

## Endpoints API
- POST `/api/inventory/snapshots`
  - Crée un snapshot du jour, génère deux fichiers (`.json` et `.csv`) et retourne leurs URL publiques.
  - Réponse (ex.):
  ```json
  {
    "ok": true,
    "id": 1737080000000,
    "date": "2026-01-17",
    "jsonUrl": "/uploads/inventory/2026-01-17/snapshot-1737080000000.json",
    "csvUrl": "/uploads/inventory/2026-01-17/snapshot-1737080000000.csv",
    "totals": { "totalProducts": 120, "totalQty": 3200, "totalCost": 123456.78, "totalSale": 145678.90 }
  }
  ```
- GET `/api/inventory/snapshots?date=YYYY-MM-DD`
  - Liste les snapshots pour la date; chaque entrée inclut les fichiers disponibles.
- GET `/api/inventory/snapshots/:id?date=YYYY-MM-DD`
  - Retourne le contenu JSON du snapshot demandé.

## Stockage Fichiers
- Chemin: `backend/uploads/inventory/<YYYY-MM-DD>/snapshot-<id>.json|csv`.
- `json` contient: meta (date, auteur, rôle, totaux) et `items` avec `{ id, designation, quantite, prix_achat, prix_vente, kg, valeur_cost, valeur_sale }`.

## Frontend
- Page: `/inventaire` — affiche la liste des snapshots du jour et un bouton "Enregistrer inventaire" (visible pour `PDG`/`ManagerPlus`).
  - Fichier: `frontend/src/pages/InventoryPage.tsx`.
- Bouton d'accès rapide dans `BonsPage` header.
  - Fichier: `frontend/src/pages/BonsPage.tsx`.
- Navigation (Sidebar): entrée "Inventaire" sous Produits.
  - Fichier: `frontend/src/components/layout/Sidebar.tsx`.

### Essais rapides
- Créer un snapshot via curl:
```bash
curl -X POST http://localhost:3001/api/inventory/snapshots \
  -H "Authorization: Bearer <TOKEN_PDg_ou_ManagerPlus>" \
  -H "Content-Type: application/json"
```
- Lister les snapshots du jour:
```bash
curl http://localhost:3001/api/inventory/snapshots?date=$(date +%F) \
  -H "Authorization: Bearer <TOKEN>"
```

## Enregistrer en Base de Données (optionnel)
Si vous souhaitez persister les snapshots en DB (en plus ou à la place des fichiers), créez ces tables puis insérez les données transactionnellement.

### Schéma SQL (MySQL)
```sql
-- Table snapshots (en-tête)
CREATE TABLE IF NOT EXISTS inventory_snapshots (
  id BIGINT PRIMARY KEY, -- utiliser timestamp/epoch pour cohérence avec fichiers
  created_at DATETIME NOT NULL,
  created_by INT NULL,
  role VARCHAR(32) NULL,
  total_products INT NOT NULL DEFAULT 0,
  total_qty DECIMAL(18,3) NOT NULL DEFAULT 0,
  total_cost DECIMAL(18,2) NOT NULL DEFAULT 0,
  total_sale DECIMAL(18,2) NOT NULL DEFAULT 0
) ENGINE=InnoDB;

-- Table items (détails par produit)
CREATE TABLE IF NOT EXISTS inventory_snapshot_items (
  snapshot_id BIGINT NOT NULL,
  product_id INT NULL,
  designation VARCHAR(255) NOT NULL,
  quantite DECIMAL(18,3) NOT NULL DEFAULT 0,
  prix_achat DECIMAL(18,2) NOT NULL DEFAULT 0,
  prix_vente DECIMAL(18,2) NOT NULL DEFAULT 0,
  kg DECIMAL(18,3) NULL,
  valeur_cost DECIMAL(18,2) NOT NULL DEFAULT 0,
  valeur_sale DECIMAL(18,2) NOT NULL DEFAULT 0,
  PRIMARY KEY (snapshot_id, product_id),
  CONSTRAINT fk_inv_items_snapshot FOREIGN KEY (snapshot_id)
    REFERENCES inventory_snapshots(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- Index pour recherches
CREATE INDEX IF NOT EXISTS idx_inv_items_product ON inventory_snapshot_items(product_id);
```

### Insertion côté backend (exemple)
Dans `backend/routes/inventory.js`, à l'intérieur du handler POST, après calcul `items` et `totals`, insérer transactionnellement:
```js
import pool from '../db/pool.js';

// ... après le calcul de const items = [...]; const totals = {...};
const conn = await pool.getConnection();
try {
  await conn.beginTransaction();
  const now = new Date();
  const ts = now.toISOString().slice(0,19).replace('T',' ');
  const snapshotId = Date.now();

  await conn.query(
    `INSERT INTO inventory_snapshots (id, created_at, created_by, role, total_products, total_qty, total_cost, total_sale)
     VALUES (?,?,?,?,?,?,?,?)`,
    [snapshotId, ts, req.user?.id || null, req.user?.role || null,
     totals.totalProducts, totals.totalQty, totals.totalCost, totals.totalSale]
  );

  // Bulk insert items
  if (items.length) {
    const values = items.map(it => [
      snapshotId,
      it.id ?? null,
      String(it.designation || ''),
      Number(it.quantite || 0),
      Number(it.prix_achat || 0),
      Number(it.prix_vente || 0),
      it.kg != null ? Number(it.kg) : null,
      Number(it.valeur_cost || 0),
      Number(it.valeur_sale || 0)
    ]);
    await conn.query(
      `INSERT INTO inventory_snapshot_items
       (snapshot_id, product_id, designation, quantite, prix_achat, prix_vente, kg, valeur_cost, valeur_sale)
       VALUES ` + values.map(() => '(?,?,?,?,?,?,?,?,?)').join(','),
      values.flat()
    );
  }

  await conn.commit();
  res.json({ ok: true, id: snapshotId, savedToDb: true, totals });
} catch (e) {
  await conn.rollback();
  throw e;
} finally {
  conn.release();
}
```

### Bonnes pratiques & sécurité
- **Lecture seule du stock**: ne mettez jamais à jour `products.quantite` lors d'un snapshot.
- **Transactions**: utilisez `BEGIN/COMMIT/ROLLBACK` pour garantir la cohérence.
- **Indexation**: index sur `(snapshot_id)` et `(product_id)` pour accélérer les recherches.
- **Contrôles d'accès**: gardez la restriction de rôle pour la création.
- **Traçabilité**: stockez `created_by` et `role` pour audit.

## Intégration UI (option DB)
- Vous pouvez afficher un badge "Enregistré en DB" dans `/inventaire` si la réponse contient `savedToDb: true`.
- Ou ajouter un switch dans l'UI pour choisir "Fichier" vs "Base de données" (à implémenter côté backend via un paramètre ou variable d'environnement).

---
Besoin d'aide pour activer l'enregistrement en DB directement dans le code ? Je peux ajouter la logique et une migration automatique côté backend.


## Comptage partagé par lien

La page `/inventaire` reste dédiée aux instantanés du stock complet, à leur
consultation et aux imports/exports. Les comptages partagés ont leur propre page.

La page dédiée `/comptage-inventaire`, accessible par **Comptage inventaire**
dans le menu du Back-office (ordinateur et mobile), contient le bloc
**Comptages par lien**. Il permet au PDG ou ManagerPlus
 de créer un comptage et de copier son lien spécial. Cette page e-commerce
 `/fr/comptage/<jeton>` ne figure dans aucun menu, ne demande pas de compte et
 demande d’abord le CIN et, à la première visite, le nom complet. Le lien doit être partagé aux personnes qui
 participent au comptage ; son remplacement invalide immédiatement l’ancien.
 Le lien brut est affiché uniquement lors de sa génération, son empreinte est
 conservée en base. Une clôture bloque les saisies tout en conservant les données.

La recherche inclut les produits et variantes actifs, indépendamment du stock
 ou de leur publication dans la boutique. Les quantités acceptent zéro et trois
 décimales, avec point ou virgule. Chaque enregistrement volontaire s’ajoute aux
 précédents, y compris pour le même produit et la même personne. Une nouvelle
 tentative réseau du même enregistrement ne le duplique pas. Les nouvelles saisies sont regroupées par empreinte du CIN normalisé.
 Le CIN brut n’est pas conservé en base. Les anciennes saisies sans CIN restent
 regroupées par nom et ne peuvent pas être rattachées automatiquement à un CIN.

Le tableau présente les totaux par produit ou variante et les quantités par
 personne. L’historique conserve chaque saisie avec sa date. Les produits et
 variantes sont distincts. Ce comptage ne modifie pas le stock réel.

Les tables `inventory_count_sessions` et `inventory_count_entries` sont créées
 automatiquement au premier accès. Les routes publiques sont limitées à la
 lecture du titre, la recherche du catalogue sans prix/stock et la gestion des saisies du CIN fourni :
 `GET /api/inventory-count/public/:token`, `GET .../:token/products`,
 `POST .../:token/entries`, `POST .../:token/history` (CIN dans le corps),
 `PATCH .../:token/entries/:id` et `DELETE .../:token/entries/:id`.
 Ces deux dernières opérations exigent le CIN propriétaire de la saisie,
 dans la même session et avec un lien encore actif. La consultation des résultats globaux reste authentifiée
 sous `/api/inventory-count/sessions`. La page est exclue de l’indexation et
 utilise une politique `no-referrer`. En production, désactiver les journaux
 d’accès Nginx pour cette page et le préfixe API public afin de ne pas conserver
 les liens de participation.

Validation : `node --test backend/utils/inventoryCounting.test.js
 frontend/src/components/inventory/InventoryCountPanel.test.cjs`, puis dans
 `ecom`, `node --test tests/inventory-count-form.test.cjs`.
 Avec une connexion MySQL configurée, `node backend/scripts/test-inventory-count-mysql.mjs`
 vérifie les vraies requêtes sur des tables temporaires, sans écrire dans les
 données de production.

### Images, prix d’achat et PDF final

Le tableau de comptage affiche la photo de la variante, à défaut celle du produit,
et le prix d’achat pour les comptes autorisés aux prix internes. La source est
le dernier snapshot du produit et de la même variante (date puis identifiant),
sinon la dernière ligne de bon de commande, sinon `products.prix_achat`.
Un prix à zéro reste un prix valide. Le prix du bon de commande est converti
vers l’unité de base du produit avec son facteur d’unité.

« Télécharger le PDF final » récupère toutes les lignes cumulées de la session,
indépendamment de la recherche et de la pagination. Chaque produit ou variante
a une ligne avec image, référence, quantité finale, unité et, pour les comptes
autorisés, prix d’achat et valorisation. Le document indique si le comptage est
encore ouvert ; l’export ne clôture ni ne modifie les saisies.

Le bouton « Imprimer le comptage » ouvre également ce récapitulatif complet dans
une fenêtre imprimable, avec les colonnes Image, Référence, Produit / variante,
Quantité, Prix achat, Montant et Montant cumulé. Un total
d’achat cumulé termine le tableau. Les images sont chargées avant l’ouverture
de la boîte d’impression et les en-têtes se répètent sur les pages imprimées.

La colonne « Montant » vaut quantité totale × prix d’achat. À sa droite,
« Montant cumulé » additionne les montants des lignes précédentes et de la ligne
courante, sans remise à zéro au changement de page. Le calcul additionne les
montants arrondis au centime. Un astérisque signale un cumul partiel si un prix
d’achat est absent ; un prix à zéro reste pris en compte comme prix connu.
Cette présentation est commune au tableau d’aperçu, à l’impression et au PDF.
 L’aperçu charge le récapitulatif complet, puis filtre et pagine localement.
 Le cumul est calculé dans l’ordre du document complet, même après une recherche
 ou un changement de page. Les exports utilisent les mêmes données que cet aperçu
 et incluent toujours toutes les lignes. Les contributeurs et l’accès aux saisies
 restent disponibles dans la cellule Produit / variante.

### Reprise par CIN et historique personnel

Après une sortie ou un rechargement de la page e-commerce, saisir le même CIN
 charge toutes les saisies de cette personne pour le comptage en cours et
 retrouve son nom. Le nom est demandé uniquement si aucune saisie n’existe encore.
 Chaque saisie peut être modifiée (quantité, y compris zéro) ou supprimée
 après confirmation dans l’interface. Les totaux globaux et les prochains exports
 reflètent ces changements. Les mutations verrouillent la session en transaction,
 comme les ajouts : clôture ou remplacement du lien bloque également ces actions.
 Le lien et le CIN constituent l’accès à l’historique personnel ; aucun compte
 boutique ni copie locale persistante du CIN n’est nécessaire.
