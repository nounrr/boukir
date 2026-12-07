import express from 'express';
import pool from '../db/pool.js';
import { verifyToken } from '../middleware/auth.js';
import { canManageBon } from '../utils/permissions.js';
import { canViewInternalPrices } from '../utils/internalPricePermissions.js';
import { canAccessSalePriceCorrections, canValidateSalePriceCorrections } from '../utils/salePriceCorrectionPermissions.js';
import { decidePurchasePriceReviews, loadNewerDifferentPurchase, reviewResponse, validateReviewSelection } from '../utils/purchasePriceReviews.js';

export function purchaseReviewAccess(user) {
  const allowed = canViewInternalPrices(user) && (canManageBon('Commande',user?.role) || canAccessSalePriceCorrections(user));
  return {allowed,can_validate:allowed && canValidateSalePriceCorrections(user)};
}
const router=express.Router();
router.use(verifyToken);
router.get('/access',(req,res)=>res.json(purchaseReviewAccess(req.user)));
router.use((req,res,next)=>purchaseReviewAccess(req.user).allowed ? next() : res.status(403).json({message:'Accès aux prix internes et aux achats requis.'}));
router.get('/',async(req,res,next)=>{
  try {
    const page=Math.max(1,Math.min(100000,Number.parseInt(req.query.page,10)||1));
    const limit=Math.max(1,Math.min(100,Number.parseInt(req.query.limit,10)||25));
    const search=String(req.query.search||'').trim().slice(0,100);
    const status=req.query.status==='history' ? "r.status <> 'pending'" : `r.status='pending' AND NOT EXISTS (
      SELECT 1 FROM purchase_price_reviews newer WHERE newer.product_id=r.product_id
      AND newer.variant_key=r.variant_key AND newer.status='pending' AND newer.id>r.id)`;
    const where=`${status}${search ? " AND (p.designation LIKE ? OR CAST(r.product_id AS CHAR) LIKE ? OR CAST(r.bon_commande_id AS CHAR) LIKE ? OR pv.reference LIKE ?)" : ''}`;
    const params=search?Array(4).fill('%'+search.replace(/^CMD/i,'')+'%'):[];
    const joins=`FROM purchase_price_reviews r LEFT JOIN products p ON p.id=r.product_id
      LEFT JOIN product_variants pv ON pv.id=r.variant_id
      LEFT JOIN bons_commande bc ON bc.id=r.bon_commande_id
      LEFT JOIN product_snapshot latest ON latest.id=(
        SELECT recent.id FROM product_snapshot recent JOIN bons_commande recent_bon ON recent_bon.id=recent.bon_commande_id
        WHERE recent.product_id=r.product_id AND recent.variant_id <=> r.variant_id
          AND recent.en_validation=1 AND recent_bon.statut='Validé'
          ORDER BY COALESCE(recent_bon.date_creation, recent_bon.created_at) DESC, recent_bon.id DESC, recent.id DESC LIMIT 1)
      LEFT JOIN contacts c ON c.id=bc.fournisseur_id
      LEFT JOIN employees e ON e.id=r.decided_by`;
    const [[count]]=await pool.query(`SELECT COUNT(*) total ${joins} WHERE ${where}`,params);
    const [rows]=await pool.query(`SELECT r.*,p.designation,pv.variant_name variant_label,COALESCE(pv.reference,CAST(p.id AS CHAR)) reference,
      p.image_url,p.base_unit,bc.date_creation,c.nom_complet fournisseur_nom,e.nom_complet decided_by_name,
      latest.bon_commande_id latest_purchase_bon_id,latest.prix_achat latest_purchase_price,
      CASE WHEN COALESCE(bc.statut,'')<>'Validé' OR NOT EXISTS (SELECT 1 FROM product_snapshot own WHERE own.bon_commande_id=r.bon_commande_id
        AND own.product_id=r.product_id AND own.variant_id <=> r.variant_id AND own.en_validation=1 AND ABS(own.prix_achat-r.purchase_price)<=0.0000005) THEN 1 ELSE 0 END apply_blocked
      ${joins} WHERE ${where} ORDER BY r.id DESC LIMIT ? OFFSET ?`,[...params,limit,(page-1)*limit]);
    const data=rows.map(reviewResponse);
    // Pending only: tell the page, from the bons' dates, whether a later purchase really replaces this price.
    if (req.query.status!=='history') for (const row of data) {
      const newer=await loadNewerDifferentPurchase(pool,row.product_id,row.variant_id,row.bon_commande_id,row.purchase_price);
      row.newer_purchase=newer ? {bon_commande_id:Number(newer.bon_commande_id),numero:'CMD'+String(newer.bon_commande_id).padStart(2,'0'),purchase_price:Number(newer.prix_achat)} : null;
      // Blocked only when this bon is no longer valid, its own lot price changed, or a purchase dated after it has another price.
      if (newer) row.apply_blocked=1;
    }
    res.json({data,total:Number(count.total),page,limit});
  } catch(error) {next(error);}
});
for (const action of ['apply','dismiss']) {
  router.post('/'+action,async(req,res,next)=>{
    if (!purchaseReviewAccess(req.user).can_validate) return res.status(403).json({message:'Ces propositions doivent être validées par un responsable autorisé.'});
    let connection;
    try {
      validateReviewSelection(req.body?.items,action==='apply');
      connection=await pool.getConnection();await connection.beginTransaction();
      const count=await decidePurchasePriceReviews(connection,req.body.items,req.user.id,action==='apply',{allowWholesaleEdit:req.user.role==='PDG'});
      await connection.commit();res.json({success:true,count});
    } catch(error) {
      if(connection) await connection.rollback();
      if(error.statusCode) return res.status(error.statusCode).json({message:error.message,code:error.code,review_id:error.review_id,current_catalog_prices:error.current_catalog_prices});
      next(error);
    } finally {connection?.release();}
  });
}
export default router;
