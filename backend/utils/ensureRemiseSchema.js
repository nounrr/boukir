import pool from '../db/pool.js';

const ensureState = {
  contactsRemiseBalance: { done: false, inFlight: null },
  contactsCheckoutColumns: { done: false, inFlight: null },
  contactsBloqueColumn: { done: false, inFlight: null },
};

async function columnExists(db, table, column) {
  const [rows] = await db.execute(
    `SELECT 1
     FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?
     LIMIT 1`,
    [table, column]
  );
  return rows.length > 0;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function withSchemaLock(db, fn) {
  // Ensure only one request/process runs DDL at a time.
  // Named locks are per-MySQL instance and released on connection close.
  const lockName = 'boukir_schema_lock';
  const ownsConnection = typeof db?.getConnection === 'function';
  const connection = ownsConnection ? await db.getConnection() : db;
  try {
    await connection.execute('SELECT GET_LOCK(?, 15) AS ok', [lockName]);
    return await fn(connection);
  } finally {
    try {
      await connection.execute('SELECT RELEASE_LOCK(?)', [lockName]);
    } catch {
      // ignore
    }
    if (ownsConnection) connection.release();
  }
}

async function execDdlWithRetry(db, sql, maxAttempts = 6) {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await db.execute(sql);
    } catch (e) {
      // If two concurrent requests raced the columnExists check.
      if (e?.code === 'ER_DUP_FIELDNAME') return;

      const retryable = e?.code === 'ER_LOCK_DEADLOCK' || e?.code === 'ER_LOCK_WAIT_TIMEOUT';
      if (!retryable || attempt === maxAttempts) throw e;

      // Backoff with jitter
      const delay = Math.min(1500, 150 * attempt + Math.floor(Math.random() * 200));
      await sleep(delay);
    }
  }
}

export async function ensureProductRemiseColumns(db = pool) {
  await withSchemaLock(db, async (connection) => {
    // products
    if (!(await columnExists(connection, 'products', 'remise_client'))) {
      await execDdlWithRetry(connection, `ALTER TABLE products ADD COLUMN remise_client DECIMAL(5,2) NOT NULL DEFAULT 0`);
    }
    if (!(await columnExists(connection, 'products', 'remise_artisan'))) {
      await execDdlWithRetry(connection, `ALTER TABLE products ADD COLUMN remise_artisan DECIMAL(5,2) NOT NULL DEFAULT 0`);
    }
    if (!(await columnExists(connection, 'products', 'remise_promoteur'))) {
      await execDdlWithRetry(connection, `ALTER TABLE products ADD COLUMN remise_promoteur DECIMAL(5,2) NOT NULL DEFAULT 0`);
    }
  });
}

export async function ensureContactsRemiseBalance(db = pool) {
  if (ensureState.contactsRemiseBalance.done) return;
  if (ensureState.contactsRemiseBalance.inFlight) {
    await ensureState.contactsRemiseBalance.inFlight;
    return;
  }

  ensureState.contactsRemiseBalance.inFlight = (async () => {
    await withSchemaLock(db, async (connection) => {
      if (!(await columnExists(connection, 'contacts', 'remise_balance'))) {
        await execDdlWithRetry(connection, `ALTER TABLE contacts ADD COLUMN remise_balance DECIMAL(10,2) NOT NULL DEFAULT 0`);
      }
    });
    ensureState.contactsRemiseBalance.done = true;
  })();

  try {
    await ensureState.contactsRemiseBalance.inFlight;
  } finally {
    ensureState.contactsRemiseBalance.inFlight = null;
  }
}

export async function ensureContactsBloqueColumn(db = pool) {
  if (ensureState.contactsBloqueColumn.done) return;
  if (ensureState.contactsBloqueColumn.inFlight) {
    await ensureState.contactsBloqueColumn.inFlight;
    return;
  }

  ensureState.contactsBloqueColumn.inFlight = (async () => {
    await withSchemaLock(db, async (connection) => {
      if (!(await columnExists(connection, 'contacts', 'bloque'))) {
        await execDdlWithRetry(connection, `ALTER TABLE contacts ADD COLUMN bloque TINYINT(1) NOT NULL DEFAULT 0`);
      }
    });
    ensureState.contactsBloqueColumn.done = true;
  })();

  try {
    await ensureState.contactsBloqueColumn.inFlight;
  } finally {
    ensureState.contactsBloqueColumn.inFlight = null;
  }
}

export async function ensureContactsCheckoutColumns(db = pool) {
  if (ensureState.contactsCheckoutColumns.done) return;
  if (ensureState.contactsCheckoutColumns.inFlight) {
    await ensureState.contactsCheckoutColumns.inFlight;
    return;
  }

  ensureState.contactsCheckoutColumns.inFlight = (async () => {
    await withSchemaLock(db, async (connection) => {
      // Store last checkout shipping details on contacts (for /api/users/auth/me prefill)
      if (!(await columnExists(connection, 'contacts', 'shipping_address_line1'))) {
        await execDdlWithRetry(connection, `ALTER TABLE contacts ADD COLUMN shipping_address_line1 VARCHAR(255) NULL`);
      }
      if (!(await columnExists(connection, 'contacts', 'shipping_address_line2'))) {
        await execDdlWithRetry(connection, `ALTER TABLE contacts ADD COLUMN shipping_address_line2 VARCHAR(255) NULL`);
      }
      if (!(await columnExists(connection, 'contacts', 'shipping_city'))) {
        await execDdlWithRetry(connection, `ALTER TABLE contacts ADD COLUMN shipping_city VARCHAR(100) NULL`);
      }
      if (!(await columnExists(connection, 'contacts', 'shipping_state'))) {
        await execDdlWithRetry(connection, `ALTER TABLE contacts ADD COLUMN shipping_state VARCHAR(100) NULL`);
      }
      if (!(await columnExists(connection, 'contacts', 'shipping_postal_code'))) {
        await execDdlWithRetry(connection, `ALTER TABLE contacts ADD COLUMN shipping_postal_code VARCHAR(20) NULL`);
      }
      if (!(await columnExists(connection, 'contacts', 'shipping_country'))) {
        await execDdlWithRetry(connection, `ALTER TABLE contacts ADD COLUMN shipping_country VARCHAR(100) NULL`);
      }
    });
    ensureState.contactsCheckoutColumns.done = true;
  })();

  try {
    await ensureState.contactsCheckoutColumns.inFlight;
  } finally {
    ensureState.contactsCheckoutColumns.inFlight = null;
  }
}

export async function ensureEcommerceOrdersRemiseColumns(db = pool) {
  await withSchemaLock(db, async (connection) => {
    if (!(await columnExists(connection, 'ecommerce_orders', 'remise_manually_set'))) {
      await execDdlWithRetry(connection, `ALTER TABLE ecommerce_orders ADD COLUMN remise_manually_set TINYINT(1) NOT NULL DEFAULT 0`);
    }
    if (!(await columnExists(connection, 'ecommerce_orders', 'remise_earned_amount'))) {
      await execDdlWithRetry(connection, `ALTER TABLE ecommerce_orders ADD COLUMN remise_earned_amount DECIMAL(10,2) NOT NULL DEFAULT 0`);
    }
    if (!(await columnExists(connection, 'ecommerce_orders', 'remise_earned_at'))) {
      await execDdlWithRetry(connection, `ALTER TABLE ecommerce_orders ADD COLUMN remise_earned_at TIMESTAMP NULL DEFAULT NULL`);
    }
    if (!(await columnExists(connection, 'ecommerce_orders', 'remise_used_amount'))) {
      await execDdlWithRetry(
        connection,
        `ALTER TABLE ecommerce_orders ADD COLUMN remise_used_amount DECIMAL(10,2) NOT NULL DEFAULT 0`
      );
    }
  });
}

export async function ensureEcommerceOrderItemsRemiseColumns(db = pool) {
  await withSchemaLock(db, async (connection) => {
    if (!(await columnExists(connection, 'ecommerce_order_items', 'remise_percent_applied'))) {
      await execDdlWithRetry(
        connection,
        `ALTER TABLE ecommerce_order_items ADD COLUMN remise_percent_applied DECIMAL(5,2) NOT NULL DEFAULT 0`
      );
    }
    if (!(await columnExists(connection, 'ecommerce_order_items', 'remise_amount'))) {
      await execDdlWithRetry(
        connection,
        `ALTER TABLE ecommerce_order_items ADD COLUMN remise_amount DECIMAL(10,2) NOT NULL DEFAULT 0`
      );
    }
  });
}

export async function ensureBonsRemiseTargetColumns(db = pool) {
  await withSchemaLock(db, async (connection) => {
    // bons_sortie
    if (await columnExists(connection, 'bons_sortie', 'id')) {
      if (!(await columnExists(connection, 'bons_sortie', 'remise_is_client'))) {
        await execDdlWithRetry(
          connection,
          `ALTER TABLE bons_sortie ADD COLUMN remise_is_client TINYINT(1) NOT NULL DEFAULT 1`
        );
      }
      if (!(await columnExists(connection, 'bons_sortie', 'remise_id'))) {
        await execDdlWithRetry(connection, `ALTER TABLE bons_sortie ADD COLUMN remise_id INT NULL`);
      }
    }

    // bons_comptant
    if (await columnExists(connection, 'bons_comptant', 'id')) {
      if (!(await columnExists(connection, 'bons_comptant', 'remise_is_client'))) {
        await execDdlWithRetry(
          connection,
          `ALTER TABLE bons_comptant ADD COLUMN remise_is_client TINYINT(1) NOT NULL DEFAULT 1`
        );
      }
      if (!(await columnExists(connection, 'bons_comptant', 'remise_id'))) {
        await execDdlWithRetry(connection, `ALTER TABLE bons_comptant ADD COLUMN remise_id INT NULL`);
      }
    }
  });
}

function roundMoney(n) {
  return Math.round(Number(n || 0) * 100) / 100;
}

// Un produit sans remise propre rapporte la remise par défaut : defaultRate DH pour 100 DH d'articles,
// code promo déduit. L'arrondi se fait sur le cumul pour que 100 DH répartis sur trois lignes donnent bien 1 DH.
export async function computeOrderItemRemiseBreakdown(db, orderId, typeCompte, defaultRate = 0) {
  const remiseColumn = typeCompte === 'Promoteur' ? 'remise_promoteur'
    : (typeCompte === 'Artisan' || typeCompte === 'Artisan/Promoteur' ? 'remise_artisan' : 'remise_client');

  const [rows] = await db.execute(
    `SELECT
       oi.id AS order_item_id,
       oi.unit_price,
       oi.quantity,
       oi.subtotal,
       eo.subtotal AS order_subtotal,
       eo.promo_discount_amount,
       COALESCE(NULLIF(pv.${remiseColumn}, 0), p.${remiseColumn}, 0) AS remise_amount_per_unit
     FROM ecommerce_order_items oi
     INNER JOIN ecommerce_orders eo ON eo.id = oi.order_id
     INNER JOIN products p ON oi.product_id = p.id
     LEFT JOIN product_variants pv ON oi.variant_id = pv.id
     WHERE oi.order_id = ?
     ORDER BY oi.id ASC`,
    [orderId]
  );

  let earnedByDefault = 0;
  const items = rows.map((r) => {
    const quantity = Number(r.quantity || 0);
    let perUnit = Number(r.remise_amount_per_unit || 0);
    let amount = roundMoney(perUnit * quantity);
    if (perUnit <= 0 && defaultRate > 0) {
      const orderSubtotal = Number(r.order_subtotal || 0);
      const paidShare = orderSubtotal > 0 ? Math.max(0, 1 - Number(r.promo_discount_amount || 0) / orderSubtotal) : 1;
      const before = roundMoney(earnedByDefault);
      earnedByDefault += Number(r.subtotal || 0) * paidShare * defaultRate / 100;
      amount = roundMoney(roundMoney(earnedByDefault) - before);
      perUnit = quantity > 0 ? amount / quantity : 0;
    }
    return {
      order_item_id: Number(r.order_item_id),
      // For backward compatibility, keep this field name but it now
      // represents a fixed amount per unit instead of a percentage.
      remise_percent_applied: roundMoney(perUnit),
      remise_amount: amount,
    };
  });

  const total = roundMoney(items.reduce((sum, it) => sum + Number(it.remise_amount || 0), 0));
  return { items, total };
}

export async function computeOrderEarnedRemiseAmount(db, orderId, typeCompte) {
  const remiseColumn = typeCompte === 'Promoteur' ? 'remise_promoteur'
    : (typeCompte === 'Artisan' || typeCompte === 'Artisan/Promoteur' ? 'remise_artisan' : 'remise_client');

  const [rows] = await db.execute(
    `SELECT
       COALESCE(SUM(
         (oi.quantity * COALESCE(pv.${remiseColumn}, p.${remiseColumn}, 0))
       ), 0) AS earned
     FROM ecommerce_order_items oi
     INNER JOIN products p ON oi.product_id = p.id
     LEFT JOIN product_variants pv ON oi.variant_id = pv.id
     WHERE oi.order_id = ?`,
    [orderId]
  );

  const earned = Number(rows?.[0]?.earned || 0);
  return Math.round(earned * 100) / 100;
}
