import { syncPurchasePriceReviews } from './purchasePriceReviews.js';

export function purchaseReviewMonthBounds(month) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error('Mois attendu au format AAAA-MM.');
  const [year,n]=month.split('-').map(Number);
  return {start:month+'-01',end:n===12 ? `${year+1}-01-01` : `${year}-${String(n+1).padStart(2,'0')}-01`};
}

// Deliberately opt-in. Only the two proposal tables can be written by an import.
// Products, quantities, historical snapshots and existing decisions are preserved.
export async function backfillPurchaseReviewMonth(connection,month,{apply=false}={}) {
  const {start,end}=purchaseReviewMonthBounds(month);
  const db={query(sql,params) {
    if (/^\s*(INSERT|UPDATE|DELETE|REPLACE|ALTER|CREATE|DROP|TRUNCATE)\b/i.test(sql) &&
      !/^\s*(INSERT(?:\s+IGNORE)?\s+INTO|UPDATE)\s+purchase_price_review(?:_bons|s)\b/i.test(sql)) {
      throw new Error('Import refusé : écriture hors des tables de propositions.');
    }
    return connection.query(sql,params);
  }};
  await connection.beginTransaction();
  try {
    const [bons]=await db.query(`SELECT bc.id FROM bons_commande bc
      WHERE bc.statut='Validé' AND bc.date_creation>=? AND bc.date_creation<?
        AND NOT EXISTS (SELECT 1 FROM purchase_price_review_bons r WHERE r.bon_commande_id=bc.id)
      ORDER BY bc.id`,[start,end]);
    let enrolled=0,proposals=0;
    for (const {id} of bons) {
      const [eligible]=await db.query(`SELECT id FROM bons_commande WHERE id=? AND statut='Validé'
        AND date_creation>=? AND date_creation<? FOR UPDATE`,[id,start,end]);
      if (!eligible.length) continue;
      const [already]=await db.query('SELECT bon_commande_id FROM purchase_price_review_bons WHERE bon_commande_id=?',[id]);
      if(already.length) continue;
      await syncPurchasePriceReviews(db,id,{enroll:true});
      const [[count]]=await db.query('SELECT COUNT(*) total FROM purchase_price_reviews WHERE bon_commande_id=?',[id]);
      enrolled++;proposals+=Number(count.total);
    }
    if(apply) await connection.commit();else await connection.rollback();
    return {month,mode:apply?'applied':'preview',enrolled_bons:enrolled,created_proposals:proposals};
  } catch(error) {await connection.rollback();throw error;}
}
