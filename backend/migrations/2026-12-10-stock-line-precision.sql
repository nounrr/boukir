-- Preserve FIFO allocations and undo quantities exactly; prices remain unchanged.
ALTER TABLE commande_items MODIFY quantite DECIMAL(24,12) NOT NULL;
ALTER TABLE sortie_items MODIFY quantite DECIMAL(24,12) NOT NULL;
ALTER TABLE comptant_items MODIFY quantite DECIMAL(24,12) NOT NULL;
ALTER TABLE avoir_client_items MODIFY quantite DECIMAL(24,12) NOT NULL;
ALTER TABLE avoir_comptant_items MODIFY quantite DECIMAL(24,12) NOT NULL DEFAULT 0;
ALTER TABLE avoir_fournisseur_items MODIFY quantite DECIMAL(24,12) NOT NULL;
ALTER TABLE avoir_ecommerce_items MODIFY quantite DECIMAL(24,12) NOT NULL;
ALTER TABLE charge_items MODIFY quantite DECIMAL(24,12) NOT NULL DEFAULT 0;
ALTER TABLE items_avoir_charge MODIFY quantite DECIMAL(24,12) NOT NULL DEFAULT 0;
ALTER TABLE transfert_stock_items MODIFY quantite DECIMAL(24,12) NOT NULL;
