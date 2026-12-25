// "Lignes détail" (typed by hand, no catalogue product) live in bon_free_lines,
// outside the item tables. They count in the turnover like any other line, but
// never in the mouvement: their profit is always 0.
const number = (prefix, id) => `${prefix}${String(id).padStart(2, '0')}`;

export const DETAIL_LINE_DOCUMENTS = Object.freeze({
  Sortie: { table: 'bons_sortie', contact: 'COALESCE(cf.nom_complet, cc.nom_complet)', client: 'client_id', fournisseur: 'fournisseur_id',
    label: bon => bon.supplier ? 'Vente Fournisseur' : 'Sortie', numero: bon => number(bon.supplier ? 'SORF' : 'SOR', bon.id) },
  Comptant: { table: 'bons_comptant', contact: 'COALESCE(cc.nom_complet, h.client_nom)', client: 'client_id',
    label: () => 'Comptant', numero: bon => number('COM', bon.id) },
  Commande: { table: 'bons_commande', contact: 'cf.nom_complet', fournisseur: 'fournisseur_id',
    label: () => 'Commande', numero: bon => number('CMD', bon.id) },
  Avoir: { table: 'avoirs_client', contact: 'COALESCE(cf.nom_complet, cc.nom_complet)', client: 'client_id', fournisseur: 'fournisseur_id',
    label: bon => bon.supplier ? 'Avoir Vente Fournisseur' : 'Avoir', numero: bon => number(bon.supplier ? 'AVVF' : 'AVC', bon.id) },
  AvoirComptant: { table: 'avoirs_comptant', contact: 'h.client_nom',
    label: () => 'Avoir', numero: bon => number('AVCC', bon.id) },
  AvoirFournisseur: { table: 'avoirs_fournisseur', contact: 'cf.nom_complet', fournisseur: 'fournisseur_id',
    label: () => 'Avoir Fournisseur', numero: bon => number('AVF', bon.id) },
  AvoirEcommerce: { table: 'avoirs_ecommerce', contact: 'h.customer_name',
    label: () => 'Avoir Ecommerce', numero: bon => bon.order_number || number('AWE', bon.id) },
});

/**
 * Bons of the given types that carry detail lines, one entry per bon.
 * `where` is a trusted SQL fragment on the header alias `h`.
 */
export async function getBonsWithDetailLines(db, types, { where = '', params = [] } = {}) {
  const result = [];
  for (const type of types) {
    const doc = DETAIL_LINE_DOCUMENTS[type];
    const [rows] = await db.query(`
      SELECT h.*, DATE_FORMAT(h.date_creation, '%Y-%m-%d') AS day, ${doc.contact} AS contact_nom, bf.items_json
      FROM bon_free_lines bf
      JOIN ${doc.table} h ON h.id = bf.bon_id
      LEFT JOIN contacts cc ON cc.id = ${doc.client ? `h.${doc.client}` : 'NULL'}
      LEFT JOIN contacts cf ON cf.id = ${doc.fournisseur ? `h.${doc.fournisseur}` : 'NULL'}
      WHERE bf.bon_type = ? ${where}
    `, [type, ...params]);
    for (const row of rows) {
      const lines = (typeof row.items_json === 'string' ? JSON.parse(row.items_json) : row.items_json || [])
        .map(line => ({ ...line, total: Number(line.total ?? Number(line.quantite) * Number(line.prix_unitaire)) || 0 }));
      if (!lines.length) continue;
      const bon = { ...row, supplier: Number(row.vendre_au_fournisseur || 0) === 1 };
      result.push({
        type, id: Number(row.id), day: row.day, date_creation: row.date_creation, statut: row.statut,
        // Commandes have always been counted whatever this flag says.
        notCalculated: type !== 'Commande' && Number(row.isNotCalculated || 0) === 1,
        supplier: bon.supplier, client_id: row.client_id ?? null, fournisseur_id: row.fournisseur_id ?? null,
        contact_nom: row.contact_nom || '', montant_total: row.montant_total,
        label: doc.label(bon), numero: doc.numero(bon),
        lines, total: lines.reduce((sum, line) => sum + line.total, 0),
      });
    }
  }
  return result;
}
