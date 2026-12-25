import { awardEcommerceOrderRemise } from './ecommerceOrderRemise.js';
import { getEcommerceCredit, projectEcommerceCredit } from './ecommerceCredit.js';
import { loadEcommerceBonsFullAccess } from './ecommerceBonPermissions.js';
import { ECOMMERCE_CLIENT_SQL, ensureEcommerceProgramSchema, hasEcommercePrix2 } from './ecommerceClientProgram.js';
import { ensureContactsRemiseBalance, ensureEcommerceOrderItemsRemiseColumns, ensureEcommerceOrdersRemiseColumns } from './ensureRemiseSchema.js';
import { consumeLineStock, fail, loadOrderLine, optionalId, parseOrderItems, round, text } from './ecommerceOrderEdit.js';
import { validateSalePrices } from './employeeSalePrice.js';
import { hasFullBonEdit } from './operationPermissions.js';

const ACTIVE_CLIENT_SQL = `${ECOMMERCE_CLIENT_SQL} AND c.archived_at IS NULL`;
const PAYMENTS = ['paid', 'pending', 'solde'];

export function parseInStoreOrder(body) {
  const client_id = optionalId(body?.client_id);
  if (!Number.isInteger(client_id)) fail('Choisissez le client e-commerce.');
  if (!PAYMENTS.includes(body.payment)) fail('Choisissez le règlement du bon.');
  if (typeof body.delivered !== 'boolean') fail('Indiquez si la marchandise est remise au client.');
  const pickup_location_id = optionalId(body.pickup_location_id);
  return { client_id, payment: body.payment, delivered: body.delivered, pickup_location_id,
    admin_notes: text(body.admin_notes || '', 'Note', 5000), items: parseOrderItems(body) };
}

/** Recherche d'un client du site par téléphone, e-mail ou nom d'utilisateur. */
export function searchEcommerceClientsHandler(pool) {
  return async (req, res, next) => {
    try {
      if (!(await loadEcommerceBonsFullAccess(req.user))) return res.status(403).json({ message: 'Permission refusée.' });
      await ensureEcommerceProgramSchema();
      const search = String(req.query.q || '').trim().slice(0, 100);
      let where = ACTIVE_CLIENT_SQL;
      const params = [];
      if (search) {
        const like = `%${search.replace(/[\\%_]/g, '\\$&')}%`;
        const fields = ['c.nom_complet', "CONCAT_WS(' ', c.prenom, c.nom)", 'c.societe', 'c.email', 'c.telephone'];
        const clauses = fields.map((field) => `${field} LIKE ?`);
        params.push(...fields.map(() => like));
        // 06 12 34 56 78, +212612345678 et 0612345678 désignent le même numéro.
        const digits = search.replace(/\D/g, '').replace(/^(00)?212/, '').replace(/^0+/, '');
        if (digits.length >= 3 && /^[\d\s+().-]+$/.test(search)) {
          clauses.push("REGEXP_REPLACE(COALESCE(c.telephone, ''), '[^0-9]', '') LIKE ?");
          params.push(`%${digits}%`);
        }
        where += ` AND (${clauses.join(' OR ')})`;
      }
      const [rows] = await pool.query(
        `SELECT c.id, c.nom_complet, c.prenom, c.nom, c.societe, c.email, c.telephone, c.is_solde
         FROM contacts c WHERE ${where} ORDER BY c.created_at DESC, c.id DESC LIMIT 20`, params
      );
      const clients = [];
      for (const { is_solde, ...client } of rows) clients.push({ ...client, is_solde: Number(is_solde) === 1, prix2: await hasEcommercePrix2(pool, client.id) });
      res.json({ clients });
    } catch (error) { next(error); }
  };
}

const orderNumber = () => `ORD-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase().padEnd(4, '0')}`;

/** Bon e-commerce saisi au magasin : created_in_store = 1 l'exclut du chiffre d'affaires en ligne. */
export function createInStoreOrderHandler(pool, stock) {
  return async (req, res, next) => {
    let connection;
    try {
      if (!(await loadEcommerceBonsFullAccess(req.user))) return res.status(403).json({ message: 'Permission refusée.' });
      const draft = parseInStoreOrder(req.body);
      // Les changements de schéma se font avant la transaction.
      await ensureEcommerceProgramSchema();
      await ensureContactsRemiseBalance(pool);
      await ensureEcommerceOrdersRemiseColumns(pool);
      await ensureEcommerceOrderItemsRemiseColumns(pool);
      connection = await pool.getConnection();
      const snapshotEnabled = await stock.snapshotEnabled(connection);
      if (snapshotEnabled) await stock.ensureAllocations(connection);
      await connection.beginTransaction();

      const [[client]] = await connection.query(
        `SELECT c.id, c.nom_complet, c.prenom, c.nom, c.email, c.telephone, c.is_solde, c.plafond, c.montant_garantie, c.bloque
         FROM contacts c WHERE c.id = ? AND ${ACTIVE_CLIENT_SQL} FOR UPDATE`, [draft.client_id]
      );
      if (!client) fail('Client e-commerce introuvable.', 404);
      if (Number(client.bloque) === 1) fail('Ce client est bloqué.', 403);
      const [[pickup]] = await connection.query(
        `SELECT * FROM ecommerce_pickup_locations WHERE is_active = 1 ${draft.pickup_location_id ? 'AND id = ?' : ''} ORDER BY id LIMIT 1`,
        draft.pickup_location_id ? [draft.pickup_location_id] : []
      );
      if (!pickup) fail('Point de retrait introuvable ou inactif.');

      const lines = [];
      for (const item of draft.items) lines.push(await loadOrderLine(connection, item));
      const refusal = await validateSalePrices(connection, lines.map((line) => ({ ...line, prix_unitaire: line.unit_price })),
        { role: req.user.role, allowLowPrice: hasFullBonEdit(req.user), type: 'Comptant' });
      if (refusal) fail(refusal.message);

      const total = round(lines.reduce((sum, line) => sum + line.subtotal, 0));
      if (!(total > 0) || total > 1e8) fail('Le total du bon est invalide.');
      const onAccount = draft.payment === 'solde';
      if (onAccount) {
        if (Number(client.is_solde) !== 1) fail('Ce client n’est pas autorisé à payer en solde.');
        if (projectEcommerceCredit(await getEcommerceCredit(connection, client), total).exceeded) fail('Ce bon dépasse le plafond du client.', 409);
      }

      const now = new Date();
      const order = {
        order_number: orderNumber(), user_id: client.id,
        customer_name: client.nom_complet || [client.prenom, client.nom].filter(Boolean).join(' ') || `Client #${client.id}`,
        customer_email: client.email || '', customer_phone: client.telephone || '',
        shipping_address_line1: pickup.address_line1 || pickup.name, shipping_address_line2: pickup.address_line2 || null,
        shipping_city: pickup.city || 'Casablanca', shipping_state: pickup.state || null,
        shipping_postal_code: pickup.postal_code || null, shipping_country: pickup.country || 'Morocco',
        subtotal: total, total_amount: total,
        status: draft.delivered ? 'delivered' : 'confirmed', confirmed_at: now, delivered_at: draft.delivered ? now : null,
        payment_status: draft.payment === 'paid' ? 'paid' : 'pending',
        payment_method: onAccount ? 'solde' : 'pay_in_store', is_solde: onAccount ? 1 : 0, solde_amount: onAccount ? total : 0,
        delivery_method: 'pickup', pickup_location_id: pickup.id, admin_notes: draft.admin_notes || null,
        created_in_store: 1, created_by: req.user.id,
      };
      const [{ insertId: orderId }] = await connection.query('INSERT INTO ecommerce_orders SET ?', [order]);
      for (const line of lines) {
        const fields = ['product_id', 'variant_id', 'unit_id', 'product_name', 'product_name_ar', 'variant_name', 'variant_type', 'unit_name', 'unit_price', 'quantity', 'subtotal', 'is_indisponible'];
        const [{ insertId }] = await connection.query('INSERT INTO ecommerce_order_items SET ?',
          [{ order_id: orderId, ...Object.fromEntries(fields.map((field) => [field, line[field] ?? null])) }]);
        if (!line.is_indisponible) await consumeLineStock(connection, stock, snapshotEnabled, orderId, { ...line, id: insertId });
      }
      await connection.query(
        "INSERT INTO ecommerce_order_status_history (order_id, old_status, new_status, changed_by_type, notes) VALUES (?, NULL, ?, 'admin', ?)",
        [orderId, order.status, `Bon créé au magasin par employé #${req.user.id}`]
      );
      const earned = await awardEcommerceOrderRemise(connection, { ...order, id: orderId });
      await connection.commit();
      res.status(201).json({ message: 'Bon e-commerce créé.', order: { id: orderId, order_number: order.order_number, total_amount: total, status: order.status, remise_earned_amount: earned } });
    } catch (error) {
      if (connection) await connection.rollback();
      if (error.code === 'INSUFFICIENT_SNAPSHOT_STOCK') { error.status = 409; error.message = 'Stock insuffisant pour la quantité demandée. Corrigez la quantité ou cochez « Indisponible ».'; }
      if (error.status) res.status(error.status).json({ message: error.message });
      else next(error);
    } finally { connection?.release(); }
  };
}
