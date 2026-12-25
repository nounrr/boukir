import { getEcommerceCredit, projectEcommerceCredit } from './ecommerceCredit.js';
import { createHash } from 'node:crypto';
import { loadEcommerceBonsFullAccess } from './ecommerceBonPermissions.js';

export const round = value => Math.round(Number(value) * 100) / 100;
export const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
const numeric = (value, label, min = 0, max = 1e9) => {
  if (!['number', 'string'].includes(typeof value) || String(value).trim() === '') fail(`${label} invalide.`);
  const number = Number(value);
  if (!Number.isFinite(number) || number < min || number > max) fail(`${label} invalide.`);
  return number;
};
export const optionalId = value => value == null || value === '' ? null : numeric(value, 'Référence', 1, 2147483647);
export const text = (value, label, max, required = false) => {
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) fail(`${label} invalide.`);
  return value.trim();
};

export function ecommerceOrderEditVersion(order, items) {
  const header = ['status', 'payment_status', 'payment_method', 'customer_name', 'customer_phone', 'customer_email',
    'shipping_address_line1', 'shipping_address_line2', 'shipping_city', 'shipping_state', 'shipping_postal_code',
    'shipping_country', 'delivery_method', 'admin_notes'].map(key => order[key] || null);
  const amounts = ['pickup_location_id', 'shipping_cost', 'subtotal', 'tax_amount', 'promo_discount_amount', 'total_amount', 'remise_used_amount']
    .map(key => Number(order[key] || 0));
  const lines = [...items].sort((a, b) => Number(a.id) - Number(b.id)).map(item =>
    ['id', 'product_id', 'variant_id', 'unit_id', 'quantity', 'unit_price', 'is_indisponible', 'remise_percent_applied', 'remise_amount'].map(key => Number(item[key] || 0)));
  return createHash('sha256').update(JSON.stringify([header, amounts, lines])).digest('hex');
}

export function parseOrderItems(body) {
  if (!Array.isArray(body?.items) || !body.items.length || body.items.length > 100) fail('Le bon doit contenir entre 1 et 100 articles.');
  const ids = new Set();
  return body.items.map(item => {
    const id = optionalId(item?.order_item_id);
    const product_id = optionalId(item?.product_id);
    const variant_id = optionalId(item?.variant_id), unit_id = optionalId(item?.unit_id);
    if (!product_id || ![id, product_id, variant_id, unit_id].every(value => value == null || Number.isInteger(value))) fail('Référence produit invalide.');
    if (id && ids.has(id)) fail('Un article figure plusieurs fois dans le bon.');
    if (id) ids.add(id);
    if (typeof item.is_indisponible !== 'boolean') fail('Disponibilité invalide.');
    const quantity = numeric(item.quantity, 'Quantité', 0.001, 1e6);
    if (Math.abs(quantity * 1000 - Math.round(quantity * 1000)) > 1e-6) fail('La quantité accepte au maximum trois décimales.');
    return { id, product_id, variant_id, unit_id,
      quantity, unit_price: Math.round(numeric(item.unit_price, 'Prix', 0, 1e8) * 1e4) / 1e4,
      is_indisponible: item.is_indisponible ? 1 : 0 };
  });
}

export function parseEcommerceOrderEdit(body) {
  const items = parseOrderItems(body);
  const shipping = body.shipping_address;
  if (!shipping || typeof shipping !== 'object' || Array.isArray(shipping)) fail('Adresse de livraison requise.');
  if (!['delivery', 'pickup'].includes(body.delivery_method)) fail('Mode de livraison invalide.');
  const delivery = body.delivery_method === 'delivery';
  const result = { items,
    customer_name: text(body.customer_name, 'Nom client', 255, true),
    customer_phone: text(body.customer_phone, 'Téléphone', 50, true),
    customer_email: text(body.customer_email || '', 'Email', 255),
    shipping_address_line1: text(shipping.line1, 'Adresse', 255, delivery),
    shipping_address_line2: text(shipping.line2 || '', 'Complément d’adresse', 255),
    shipping_city: text(shipping.city, 'Ville', 100, delivery),
    shipping_state: text(shipping.state || '', 'Région', 100),
    shipping_postal_code: text(shipping.postal_code || '', 'Code postal', 20),
    shipping_country: text(shipping.country || 'MA', 'Pays', 100, true),
    delivery_method: body.delivery_method, pickup_location_id: optionalId(body.pickup_location_id),
    shipping_cost: delivery ? round(numeric(body.shipping_cost, 'Frais de livraison', 0, 1e6)) : 0,
    admin_notes: text(body.admin_notes || '', 'Note', 5000),
    expected_updated_at: body.expected_updated_at,
    expected_edit_version: body.expected_edit_version,
  };
  if (result.customer_email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(result.customer_email)) fail('Email invalide.');
  if (!Number.isFinite(Date.parse(result.expected_updated_at))) fail('Rechargez le bon avant de le modifier.');
  if (typeof result.expected_edit_version !== 'string' || !/^[a-f0-9]{64}$/.test(result.expected_edit_version)) fail('Rechargez le bon avant de le modifier.');
  if (delivery) result.pickup_location_id = null;
  else if (!Number.isInteger(result.pickup_location_id)) fail('Choisissez un point de retrait.');
  return result;
}

const sameSku = (a, b) => Number(a.product_id) === Number(b.product_id)
  && Number(a.variant_id || 0) === Number(b.variant_id || 0) && Number(a.unit_id || 0) === Number(b.unit_id || 0);

// Checks a line against the catalogue; the names it returns are the ones printed on the bon.
export async function loadOrderLine(connection, item) {
  const [[product]] = await connection.query('SELECT id, designation, designation_ar, base_unit, is_obligatoire_variant, is_deleted FROM products WHERE id = ? FOR UPDATE', [item.product_id]);
  if (!product || Number(product.is_deleted)) fail('Produit introuvable ou supprimé.');
  let variant = null, unit = null;
  if (item.variant_id) {
    [[variant]] = await connection.query('SELECT id, variant_name, variant_type FROM product_variants WHERE id = ? AND product_id = ? AND COALESCE(is_deleted, 0) = 0 FOR UPDATE', [item.variant_id, item.product_id]);
    if (!variant) fail('Variante invalide pour ce produit.');
  } else if (Number(product.is_obligatoire_variant)) fail('Choisissez une variante pour ce produit.');
  if (item.unit_id) {
    [[unit]] = await connection.query('SELECT id, unit_name, conversion_factor FROM product_units WHERE id = ? AND product_id = ?', [item.unit_id, item.product_id]);
    if (!unit || !(Number(unit.conversion_factor) > 0)) fail('Unité invalide pour ce produit.');
  }
  const base_quantity = Math.round(item.quantity * (unit ? Number(unit.conversion_factor) : 1) * 1000) / 1000;
  if (!(base_quantity > 0)) fail('Quantité trop petite pour cette unité.');
  return { ...item, base_quantity, subtotal: round(item.quantity * item.unit_price), product_name: product.designation, product_name_ar: product.designation_ar,
    variant_name: variant?.variant_name || null, variant_type: variant?.variant_type || null, unit_name: unit?.unit_name || product.base_unit };
}

export async function consumeLineStock(connection, stock, snapshotEnabled, orderId, item) {
  if (snapshotEnabled) {
    const allocations = await stock.consume(connection, { productId: item.product_id, variantId: item.variant_id, quantity: item.base_quantity });
    for (const allocation of allocations) await connection.query('INSERT INTO ecommerce_order_item_snapshot_allocations (order_id, order_item_id, product_id, variant_id, snapshot_id, quantity) VALUES (?, ?, ?, ?, ?, ?)', [orderId, item.id, item.product_id, item.variant_id, allocation.snapshot_id, allocation.quantity]);
    return;
  }
  const table = item.variant_id ? 'product_variants' : 'products';
  const column = item.variant_id ? 'stock_quantity' : 'stock_partage_ecom_qty';
  const [changed] = await connection.query(`UPDATE ${table} SET ${column} = ${column} - ? WHERE id = ? AND ${column} >= ?`, [item.base_quantity, item.variant_id || item.product_id, item.base_quantity]);
  if (changed.affectedRows !== 1) fail(`Stock insuffisant pour ${item.product_name}.`, 409);
}

// The stock helpers are the same ones used by checkout/cancellation. All mutations
// below share one transaction; schema checks must run before BEGIN.
export function createEcommerceOrderEditHandler(pool, stock) {
  return async (req, res, next) => {
    if (!(await loadEcommerceBonsFullAccess(req.user))) return res.status(403).json({ message: 'Permission refusée.' });
    let connection;
    try {
      const id = Number(req.params.id);
      if (!Number.isSafeInteger(id) || id < 1) fail('Référence du bon invalide.');
      const draft = parseEcommerceOrderEdit(req.body);
      connection = await pool.getConnection();
      const snapshotEnabled = await stock.snapshotEnabled(connection);
      if (snapshotEnabled) await stock.ensureAllocations(connection);
      await connection.beginTransaction();
      const [[order]] = await connection.query('SELECT * FROM ecommerce_orders WHERE id = ? FOR UPDATE', [id]);
      if (!order) fail('Commande introuvable.', 404);
      if (!['pending', 'confirmed', 'processing'].includes(order.status)) fail('Ce bon est déjà en livraison ou clôturé et ne peut plus être modifié.', 409);
      if (new Date(order.updated_at).getTime() !== Date.parse(draft.expected_updated_at)) fail('Ce bon a changé. Fermez puis rouvrez la modification.', 409);
      const [previous] = await connection.query('SELECT * FROM ecommerce_order_items WHERE order_id = ? ORDER BY id FOR UPDATE', [id]);
      if (draft.expected_edit_version !== ecommerceOrderEditVersion(order, previous)) fail('Ce bon a changé. Fermez puis rouvrez la modification.', 409);
      const byId = new Map(previous.map(item => [Number(item.id), item]));
      for (const item of draft.items) if (item.id && !byId.has(item.id)) fail('Cet article n’appartient pas au bon.');
      const stockChanged = draft.items.length !== previous.length || draft.items.some(item => {
        const old = byId.get(item.id);
        return !old || !sameSku(item, old) || item.quantity !== Number(old.quantity) || item.is_indisponible !== Number(old.is_indisponible || 0);
      });
      const itemsChanged = stockChanged || draft.items.some(item => item.unit_price !== Number(byId.get(item.id)?.unit_price));
      if (itemsChanged && (order.payment_status === 'paid' || order.payment_method === 'card' || order.remise_earned_at)) {
        fail('Les articles d’une commande payée ou liée à un paiement carte sont verrouillés. Les coordonnées de livraison restent modifiables.', 409);
      }
      if (itemsChanged) {
        const [[credit]] = await connection.query("SELECT COUNT(*) count FROM avoirs_ecommerce WHERE ecommerce_order_id = ? AND statut <> 'Annulé'", [id]);
        if (Number(credit.count)) fail('Un avoir est lié à ce bon. Corrigez l’avoir avant les articles.', 409);
      }
      if (draft.delivery_method === 'pickup') {
        const [[pickup]] = await connection.query('SELECT id FROM ecommerce_pickup_locations WHERE id = ? AND is_active = 1', [draft.pickup_location_id]);
        if (!pickup) fail('Point de retrait introuvable ou inactif.');
      }
      const prepared = [];
      for (const item of draft.items) {
        const old = byId.get(item.id);
        if (old && !sameSku(item, old)) fail('Retirez l’ancienne ligne puis ajoutez le nouveau produit.');
        // No product replacement or stock roundtrip is needed for address-only edits.
        if (!itemsChanged && old) { prepared.push({ ...old, ...item, base_quantity: 0 }); continue; }
        const line = await loadOrderLine(connection, item);
        const { subtotal } = line;
        const remisePercent = Number(old?.remise_percent_applied || (Number(old?.subtotal) > 0 ? Number(old?.remise_amount || 0) / Number(old.subtotal) * 100 : 0));
        const lineUnchanged = old && item.unit_price === Number(old.unit_price) && item.quantity === Number(old.quantity);
        prepared.push({ ...line,
          remise_percent_applied: remisePercent, remise_amount: round(subtotal * remisePercent / 100),
          discount_percentage: lineUnchanged ? Number(old.discount_percentage || 0) : 0,
          discount_amount: lineUnchanged ? Number(old.discount_amount || 0) : 0 });
      }
      const subtotal = itemsChanged ? round(prepared.reduce((sum, item) => sum + item.subtotal, 0)) : Number(order.subtotal);
      const promo = Number(order.promo_discount_amount || 0);
      if (promo > subtotal) fail('Le sous-total ne couvre plus la réduction du code promo.');
      const total = round(subtotal + Number(order.tax_amount || 0) + draft.shipping_cost - promo);
      if (!Number.isFinite(total) || total > 1e8) fail('Montant total trop élevé.');
      if (total < Number(order.remise_used_amount || 0)) fail('Le total ne couvre plus le montant réglé par la remise client.');
      const totalChanged = Math.abs(total - Number(order.total_amount)) > 0.001;
      if (totalChanged && (order.payment_status === 'paid' || order.payment_method === 'card' || order.remise_earned_at)) fail('Le total d’une commande payée ou liée à un paiement carte ne peut pas changer.', 409);
      const solde = order.payment_method === 'solde' ? round(total - Number(order.remise_used_amount || 0)) : Number(order.solde_amount || 0);
      if (order.payment_method === 'solde' && totalChanged && order.user_id) {
        const [[contact]] = await connection.query('SELECT id, plafond, montant_garantie FROM contacts WHERE id = ? AND deleted_at IS NULL FOR UPDATE', [order.user_id]);
        if (!contact) fail('Client introuvable.');
        const credit = await getEcommerceCredit(connection, contact);
        if (projectEcommerceCredit(credit, solde - Number(order.solde_amount || 0)).exceeded) fail('La modification dépasse le plafond du client.', 409);
      }
      if (stockChanged) {
        await stock.restore(connection, id, { allocationsReady: true });
        if (snapshotEnabled) await connection.query('DELETE FROM ecommerce_order_item_snapshot_allocations WHERE order_id = ?', [id]);
      }
      if (itemsChanged) {
        const retained = new Set(prepared.filter(item => item.id).map(item => item.id));
        for (const old of previous) if (!retained.has(Number(old.id))) await connection.query('DELETE FROM ecommerce_order_items WHERE id = ? AND order_id = ?', [old.id, id]);
        for (const item of prepared) {
          const fields = ['product_id', 'variant_id', 'unit_id', 'product_name', 'product_name_ar', 'variant_name', 'variant_type', 'unit_name', 'unit_price', 'quantity', 'subtotal', 'discount_percentage', 'discount_amount', 'remise_percent_applied', 'remise_amount', 'is_indisponible'];
          const values = fields.map(field => item[field] ?? null);
          if (item.id) await connection.query(`UPDATE ecommerce_order_items SET ${fields.map(field => field + ' = ?').join(', ')} WHERE id = ? AND order_id = ?`, [...values, item.id, id]);
          else {
            const [result] = await connection.query(`INSERT INTO ecommerce_order_items (order_id, ${fields.join(', ')}) VALUES (${[id, ...values].map(() => '?').join(', ')})`, [id, ...values]);
            item.id = result.insertId;
          }
          if (stockChanged && !item.is_indisponible) await consumeLineStock(connection, stock, snapshotEnabled, id, item);
        }
      }
      const headerFields = ['customer_name', 'customer_phone', 'customer_email', 'shipping_address_line1', 'shipping_address_line2', 'shipping_city', 'shipping_state', 'shipping_postal_code', 'shipping_country', 'delivery_method', 'pickup_location_id', 'shipping_cost', 'admin_notes'];
      const updates = headerFields.map(field => `${field} = ?`), values = headerFields.map(field => draft[field]);
      updates.push('subtotal = ?', 'total_amount = ?', 'solde_amount = ?', 'is_solde = ?');
      values.push(subtotal, total, solde, order.payment_method === 'solde' && solde > 0 ? 1 : Number(order.is_solde || 0));
      if (itemsChanged) {
        updates.push('discount_amount = ?', 'remise_earned_amount = ?');
        values.push(round(prepared.reduce((sum, item) => sum + item.discount_amount, promo)), round(prepared.reduce((sum, item) => sum + item.remise_amount, 0)));
      }
      if (draft.shipping_address_line1 !== order.shipping_address_line1 || draft.shipping_city !== order.shipping_city) updates.push('shipping_lat = NULL', 'shipping_lng = NULL');
      await connection.query(`UPDATE ecommerce_orders SET ${updates.join(', ')}, updated_at = NOW() WHERE id = ?`, [...values, id]);
      await connection.query("INSERT INTO ecommerce_order_status_history (order_id, old_status, new_status, changed_by_type, notes, created_at) VALUES (?, ?, ?, 'admin', ?, NOW())", [id, order.status, order.status, `Bon modifié depuis le backoffice par employé #${req.user.id}`]);
      await connection.commit();
      res.json({ message: 'Bon e-commerce modifié.', order_id: id, total_amount: total });
      // The customer sees the change on their phone (app open or closed); never blocks the answer.
      if (order.user_id) {
        void import('./customerNotify.js').then(async ({ contactLocale, notifyCustomer, orderEditedMessage }) => {
          const locale = await contactLocale(order.user_id);
          await notifyCustomer(order.user_id, { kind: 'order', ...orderEditedMessage({ number: order.order_number || `#${id}`, total, locale }), href: `/orders/${id}`, data: { order_id: id } });
        }).catch((error) => console.warn('Order edit notification failed:', error?.message || error));
      }
    } catch (error) {
      if (connection) await connection.rollback();
      if (error.code === 'INSUFFICIENT_SNAPSHOT_STOCK') { error.status = 409; error.message = 'Stock insuffisant pour la quantité demandée.'; }
      if (error.status) res.status(error.status).json({ message: error.message });
      else next(error);
    } finally { connection?.release(); }
  };
}
