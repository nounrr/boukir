import pool from './pool.js';
import { ensureGestionFacturesPermissionSchema } from '../utils/gestionFacturesPermissions.js';
let pending;
export async function createGestionFacturesSchema(db) {
  await ensureGestionFacturesPermissionSchema(db);
  // Additive DDL only; call before, never inside a business transaction.
  const statements = [
    `CREATE TABLE IF NOT EXISTS gf_societes (
      id INT AUTO_INCREMENT PRIMARY KEY, raison_sociale VARCHAR(200) NOT NULL, adresse VARCHAR(1000) NOT NULL,
      ville VARCHAR(200) NOT NULL, ice CHAR(15) NOT NULL, if_fiscal VARCHAR(200) NOT NULL, taxe_professionnelle VARCHAR(200) NOT NULL,
      rc VARCHAR(200) NOT NULL, rc_ville VARCHAR(200) NOT NULL, forme_juridique VARCHAR(200) NOT NULL DEFAULT '',
      capital DECIMAL(14,2) NULL, cnss VARCHAR(200) NOT NULL DEFAULT '', telephone VARCHAR(200) NOT NULL DEFAULT '',
      email VARCHAR(200) NOT NULL DEFAULT '', rib VARCHAR(200) NOT NULL DEFAULT '', site_web VARCHAR(200) NOT NULL DEFAULT '',
      logo_data_url MEDIUMTEXT NULL, created_by INT NOT NULL, updated_by INT NULL,
      created_at TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP(6), updated_at TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
      UNIQUE KEY uq_gf_societe_ice (ice)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
    `CREATE TABLE IF NOT EXISTS gf_contacts (
      id INT AUTO_INCREMENT PRIMARY KEY, societe_id INT NOT NULL, type VARCHAR(20) NOT NULL,
      nom VARCHAR(200) NOT NULL, adresse VARCHAR(1000) NOT NULL, professionnel TINYINT NOT NULL DEFAULT 0,
      ice VARCHAR(200) NOT NULL DEFAULT '', if_fiscal VARCHAR(200) NOT NULL DEFAULT '', taxe_professionnelle VARCHAR(200) NOT NULL DEFAULT '',
      rc VARCHAR(200) NOT NULL DEFAULT '', rc_ville VARCHAR(200) NOT NULL DEFAULT '', telephone VARCHAR(200) NOT NULL DEFAULT '', email VARCHAR(200) NOT NULL DEFAULT '',
      created_by INT NOT NULL, updated_by INT NULL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      KEY idx_gf_contact_company (societe_id,type,nom), CONSTRAINT fk_gf_contact_company FOREIGN KEY (societe_id) REFERENCES gf_societes(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
    `CREATE TABLE IF NOT EXISTS gf_documents (
      id INT AUTO_INCREMENT PRIMARY KEY, societe_id INT NOT NULL, contact_id INT NOT NULL,
      type VARCHAR(20) NOT NULL, statut VARCHAR(20) NOT NULL DEFAULT 'brouillon', numero VARCHAR(80) NULL,
      date_document DATE NOT NULL, date_echeance DATE NULL, mode_paiement VARCHAR(200) NOT NULL DEFAULT '', reference_externe VARCHAR(200) NOT NULL DEFAULT '',
      notes TEXT NULL, conditions TEXT NULL, motif_exoneration TEXT NULL, source_document_id INT NULL,
      total_ht DECIMAL(14,2) NOT NULL, total_tva DECIMAL(14,2) NOT NULL, total_ttc DECIMAL(14,2) NOT NULL,
      societe_snapshot MEDIUMTEXT NULL, contact_snapshot TEXT NULL,
      created_by INT NOT NULL, updated_by INT NULL, validated_by INT NULL, cancelled_by INT NULL,
      created_at TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP(6), updated_at TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
      validated_at DATETIME(6) NULL, cancelled_at DATETIME(6) NULL,
      UNIQUE KEY uq_gf_number (societe_id,numero), KEY idx_gf_docs (societe_id,type,statut,date_document), KEY idx_gf_source (source_document_id),
      CONSTRAINT fk_gf_doc_company FOREIGN KEY (societe_id) REFERENCES gf_societes(id),
      CONSTRAINT fk_gf_doc_contact FOREIGN KEY (contact_id) REFERENCES gf_contacts(id),
      CONSTRAINT fk_gf_doc_source FOREIGN KEY (source_document_id) REFERENCES gf_documents(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
    `CREATE TABLE IF NOT EXISTS gf_document_items (
      id INT AUTO_INCREMENT PRIMARY KEY, document_id INT NOT NULL, position INT NOT NULL,
      product_id INT NOT NULL, variant_id INT NULL, unit_id INT NULL, source_item_id INT NULL, product_snapshot_id INT NULL,
      reference_impression VARCHAR(100) NOT NULL, designation VARCHAR(1000) NOT NULL, unit_name VARCHAR(100) NOT NULL DEFAULT '',
      quantite DECIMAL(16,4) NOT NULL, prix_unitaire DECIMAL(16,4) NOT NULL, remise_pct DECIMAL(5,2) NOT NULL, tva_pct DECIMAL(5,2) NOT NULL,
      total_ht DECIMAL(14,2) NOT NULL, total_tva DECIMAL(14,2) NOT NULL, total_ttc DECIMAL(14,2) NOT NULL,
      stock_factor DECIMAL(24,12) NOT NULL DEFAULT 1, stockable TINYINT NOT NULL DEFAULT 1,
      KEY idx_gf_item_source (source_item_id),
      CONSTRAINT fk_gf_item_doc FOREIGN KEY (document_id) REFERENCES gf_documents(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
    `CREATE TABLE IF NOT EXISTS gf_sequences (
      societe_id INT NOT NULL, type VARCHAR(20) NOT NULL, annee SMALLINT NOT NULL, dernier INT NOT NULL DEFAULT 0,
      PRIMARY KEY (societe_id,type,annee), CONSTRAINT fk_gf_sequence_company FOREIGN KEY (societe_id) REFERENCES gf_societes(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
    `CREATE TABLE IF NOT EXISTS gf_stock_events (
      id BIGINT AUTO_INCREMENT PRIMARY KEY, document_id INT NOT NULL, item_id INT NOT NULL,
      action VARCHAR(20) NOT NULL, product_id INT NOT NULL, variant_id INT NULL, product_snapshot_id INT NULL,
      delta DECIMAL(24,12) NOT NULL, created_by INT NOT NULL, created_at TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP(6),
      UNIQUE KEY uq_gf_stock_event (item_id,action), KEY idx_gf_stock_product (product_id,created_at),
      CONSTRAINT fk_gf_event_doc FOREIGN KEY (document_id) REFERENCES gf_documents(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  ];
  for (const sql of statements) await db.query(sql);
}
export function ensureGestionFacturesSchema() {
  if (!pending) pending = createGestionFacturesSchema(pool).catch(error => { pending = undefined; throw error; });
  return pending;
}
