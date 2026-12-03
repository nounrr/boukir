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
    const status=req.query.status==='history' ? "r.status <> 'pending'" : "r.status='pending'";
    const where=`${status}${search ? " AND (p.designation LIKE ? OR CAST(r.product_id AS CHAR) LIKE ? OR CAST(r.bon_commande_id AS CHAR) LIKE ? OR pv.reference LIKE ?)" : ''}`;
    const params=search?Array(4).fill('%'+search.replace(/^CMD/i,'')+'%'):[];
    const joins=`FROM purchase_price_reviews r LEFT JOIN products p ON p.id=r.product_id
      LEFT JOIN product_variants pv ON pv.id=r.variant_id
      LEFT JOIN bons_commande bc ON bc.id=r.bon_commande_id
      LEFT JOIN contacts c ON c.id=bc.fournisseur_id
      LEFT JOIN employees e ON e.id=r.decided_by`;
    const [[count]]=await pool.query(`SELECT COUNT(*) total ${joins} WHERE ${where}`,params);
    const [rows]=await pool.query(`SELECT r.*,p.designation,pv.variant_name variant_label,COALESCE(pv.reference,CAST(p.id AS CHAR)) reference,
      p.image_url,p.base_unit,bc.date_creation,c.nom_complet fournisseur_nom,e.nom_complet decided_by_name
      ${joins} WHERE ${where} ORDER BY r.id DESC LIMIT ? OFFSET ?`,[...params,limit,(page-1)*limit]);
    const data=rows.map(reviewResponse);
    // Pending only: tell the page, from the bons' dates, whether a later purchase really replaces this price.
    if (req.query.status!=='history') for (const row of data) {
      const newer=await loadNewerDifferentPurchase(pool,row.product_id,row.variant_id,row.bon_commande_id,row.purchase_price);
      row.newer_purchase=newer ? {bon_commande_id:Number(newer.bon_commande_id),numero:'CMD'+String(newer.bon_commande_id).padStart(2,'0'),purchase_price:Number(newer.prix_achat)} : null;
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
      const count=await decidePurchasePriceReviews(connection,req.body.items,req.user.id,action==='apply');
      await connection.commit();res.json({success:true,count});
    } catch(error) {
      if(connection) await connection.rollback();
      if(error.statusCode) return res.status(error.statusCode).json({message:error.message,code:error.code,review_id:error.review_id});
      next(error);
    } finally {connection?.release();}
  });
}
export default router;
