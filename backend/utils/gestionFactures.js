export const DOCUMENT_TYPES = Object.freeze({
  achat: { prefix: 'FA', contact: 'fournisseur', stock: 1 },
  vente: { prefix: 'FV', contact: 'client', stock: -1 },
  avoir_achat: { prefix: 'AA', contact: 'fournisseur', stock: -1, source: 'achat' },
  avoir_vente: { prefix: 'AV', contact: 'client', stock: 1, source: 'vente' },
  livraison: { prefix: 'BL', contact: 'client', stock: 0 },
  devis: { prefix: 'DV', contact: 'client', stock: 0 },
});
export function fail(message, status = 400) { throw Object.assign(new Error(message), { status }); }
export function positiveId(value, label = 'Identifiant') {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n <= 0) fail(`${label} invalide.`);
  return n;
}
export function text(value, max = 255, required = false, label = 'Texte') {
  const s = String(value ?? '').trim();
  if (s.length > max || (required && !s)) fail(`${label} ${!s ? 'requis' : 'trop long'}.`);
  return s;
}
export function decimal(value, { min = 0, max = 999999999, scale = 4, label = 'Montant' } = {}) {
  const s = String(value ?? '').trim().replace(',', '.');
  if (!/^\d+(?:\.\d+)?$/.test(s)) fail(`${label} invalide.`);
  const n = Number(s);
  if (!Number.isFinite(n) || n < min || n > max || s.split('.')[1]?.length > scale) fail(`${label} invalide (maximum ${scale} décimales).`);
  return n;
}
export function dateOnly(value, required = true) {
  if (!required && !value) return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) fail('Date invalide.');
  return value;
}
const round = n => Math.round((n + Number.EPSILON) * 100) / 100;
// Integer arithmetic avoids 1.005 rounding and keeps header totals equal to printed lines.
export function lineAmounts({ quantite, prix_unitaire, remise_pct, tva_pct }) {
  const q = BigInt(Math.round(quantite * 10000)), price = BigInt(Math.round(prix_unitaire * 10000));
  const discount = BigInt(Math.round(remise_pct * 100)), tax = BigInt(Math.round(tva_pct * 100));
  const divide = (n, d) => (n + d / 2n) / d;
  const cents = divide(q * price * (10000n - discount), 10000000000n);
  const taxCents = divide(cents * tax, 10000n);
  return { total_ht: Number(cents) / 100, total_tva: Number(taxCents) / 100, total_ttc: Number(cents + taxCents) / 100 };
}
export function parseSociete(body = {}) {
  const result = {};
  const labels = { raison_sociale: 'Raison sociale', adresse: 'Adresse', ville: 'Ville', if_fiscal: 'Identifiant fiscal', taxe_professionnelle: 'Taxe professionnelle', rc: 'Registre de commerce', rc_ville: 'Ville du registre de commerce' };
  for (const [k, label] of Object.entries(labels)) result[k] = text(body[k], k === 'adresse' ? 1000 : 200, true, label);
  result.ice = text(body.ice, 15, true, 'ICE');
  if (!/^\d{15}$/.test(result.ice)) fail('L’ICE doit contenir 15 chiffres.');
  for (const k of ['forme_juridique', 'cnss', 'telephone', 'email', 'rib', 'site_web']) result[k] = text(body[k], 200);
  if (result.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(result.email)) fail('Adresse e-mail invalide.');
  result.capital = body.capital === '' || body.capital == null ? null : decimal(body.capital, { scale: 2, label: 'Capital' });
  result.logo_data_url = text(body.logo_data_url, 900000);
  if (result.logo_data_url && !/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(result.logo_data_url)) fail('Logo PNG ou JPEG requis.');
  return result;
}
export function parseContact(body = {}) {
  if (!['client', 'fournisseur'].includes(body.type)) fail('Type de contact invalide.');
  const result = { type: body.type, nom: text(body.nom, 200, true, 'Nom'), adresse: text(body.adresse, 1000, true, 'Adresse'), professionnel: body.professionnel === true || body.professionnel === 1 || body.professionnel === '1' ? 1 : 0 };
  for (const k of ['ice', 'if_fiscal', 'taxe_professionnelle', 'rc', 'rc_ville', 'telephone', 'email']) result[k] = text(body[k], 200);
  if ((result.ice && !/^\d{15}$/.test(result.ice)) || (result.professionnel && !result.ice)) fail('ICE professionnel requis : 15 chiffres.');
  if (result.type === 'fournisseur' && result.professionnel && (!result.if_fiscal || !result.taxe_professionnelle)) fail('Renseignez l’IF et la taxe professionnelle du fournisseur professionnel.');
  if (result.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(result.email)) fail('Adresse e-mail invalide.');
  return result;
}
export function parseDocument(body = {}) {
  if (!Object.hasOwn(DOCUMENT_TYPES, body.type)) fail('Type de document invalide.');
  const doc = { type: body.type, contact_id: positiveId(body.contact_id, 'Contact'), date_document: dateOnly(body.date_document), date_echeance: dateOnly(body.date_echeance, false), source_document_id: body.source_document_id ? positiveId(body.source_document_id) : null };
  if (doc.date_echeance && doc.date_echeance < doc.date_document) fail('L’échéance doit suivre la date du document.');
  for (const k of ['mode_paiement', 'reference_externe']) doc[k] = text(body[k], 200);
  for (const k of ['notes', 'conditions', 'motif_exoneration']) doc[k] = text(body[k], 5000);
  if (DOCUMENT_TYPES[doc.type].source && !doc.source_document_id) fail('Choisissez la facture d’origine de l’avoir.');
  if (!Array.isArray(body.items) || !body.items.length || body.items.length > 300) fail('Saisissez entre 1 et 300 lignes.');
  doc.items = body.items.map(row => {
    const item = { product_id: positiveId(row.product_id, 'Produit'), variant_id: row.variant_id ? positiveId(row.variant_id) : null, unit_id: row.unit_id ? positiveId(row.unit_id) : null, source_item_id: row.source_item_id ? positiveId(row.source_item_id) : null,
      designation: text(row.designation, 1000, true, 'Désignation'), reference_impression: text(row.reference_impression, 100, true, 'Référence imprimée'),
      quantite: decimal(row.quantite, { min: 0.0001, max: 99999999, label: 'Quantité' }), prix_unitaire: decimal(row.prix_unitaire, { label: 'Prix unitaire' }),
      remise_pct: decimal(row.remise_pct ?? 0, { max: 100, scale: 2, label: 'Remise' }), tva_pct: decimal(row.tva_pct ?? 20, { max: 100, scale: 2, label: 'TVA' }) };
    return { ...item, ...lineAmounts(item) };
  });
  for (const k of ['total_ht', 'total_tva', 'total_ttc']) {
    doc[k] = round(doc.items.reduce((sum, row) => sum + row[k], 0));
    if (doc[k] >= 1e12) fail('Total du document trop élevé.');
  }
  return doc;
}
export function assertSource(doc, source, sourceItems, usedQuantities = new Map()) {
  const kind = DOCUMENT_TYPES[doc.type];
  if (!source || source.statut !== 'valide' || Number(source.contact_id) !== Number(doc.contact_id)) fail('Document d’origine validé du même tiers requis.');
  if (kind.source) {
    if (source.type !== kind.source) fail('Type de facture d’origine incompatible.');
    const requested = new Map();
    for (const item of doc.items) {
      const original = sourceItems.find(row => Number(row.id) === Number(item.source_item_id));
      if (!original || ['product_id', 'variant_id', 'unit_id'].some(k => Number(original[k] || 0) !== Number(item[k] || 0)) || ['prix_unitaire', 'remise_pct', 'tva_pct'].some(k => Math.abs(Number(original[k]) - Number(item[k])) > 1e-7)) fail('L’avoir doit reprendre les produits, unités, prix, remises et TVA de la facture d’origine.');
      const qty = (requested.get(Number(original.id)) || 0) + Number(item.quantite);
      requested.set(Number(original.id), qty);
      if (qty + Number(usedQuantities.get(Number(original.id)) || 0) > Number(original.quantite) + 1e-8) fail('La quantité cumulée des avoirs dépasse la facture d’origine.');
    }
  } else if (doc.type !== 'vente' || !['livraison', 'devis'].includes(source.type)) fail('Seule une facture de vente peut reprendre un devis ou un bon de livraison.');
}
