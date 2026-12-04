import { Router } from 'express';
import { canViewInternalPrices } from '../utils/internalPricePermissions.js';
import { correctPriceAnomaly, loadPriceAnomalies, parsePriceCorrection, PRICE_ANOMALY_LABELS } from '../utils/priceAnomalies.js';
import { PURCHASE_HISTORY_PRICE_COLUMN, canEditPurchaseHistoryPrices, ensurePurchaseHistoryPricePermissionSchema } from '../utils/purchaseHistoryPricePermissions.js';

// Coût de revient and prix gros follow the purchase-history permission of the product form.
async function canEditCostWholesale(db,user) {
  if(user?.role==='PDG')return true;
  if(!canViewInternalPrices(user)||!user?.id)return false;
  await ensurePurchaseHistoryPricePermissionSchema(db);
  const [[row]]=await db.query(`SELECT role, acces_prix_internes, ${PURCHASE_HISTORY_PRICE_COLUMN} FROM employees WHERE id = ? AND deleted_at IS NULL LIMIT 1`,[user.id]);
  return canEditPurchaseHistoryPrices(row?{...row,type_compte:user.type_compte}:null);
}

export function createPriceAnomaliesRouter(db) {
  const router=Router();
  router.get('/',async(req,res,next)=>{
    if(!canViewInternalPrices(req.user))return res.status(403).json({message:'Accès aux prix internes requis.'});
    try {
      const reason=String(req.query.reason||'');
      if(reason&&!Object.hasOwn(PRICE_ANOMALY_LABELS,reason))return res.status(400).json({message:'Type d’anomalie invalide.'});
      const page=Math.max(1,Math.min(1000000,parseInt(req.query.page)||1));
      const limit=Math.max(1,Math.min(100,parseInt(req.query.limit)||20));
      const normalize=value=>String(value||'').normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase();
      const q=normalize(String(req.query.q||'').trim().slice(0,150));
      const result=await loadPriceAnomalies(db);
      const rows=result.data.filter(row=>(!reason||row.reasons.includes(reason))&&(!q||normalize([row.product_id,row.reference,row.designation,row.variant_name].join(' ')).includes(q)));
      res.set('Cache-Control','no-store');
      res.json({summary:result.summary,labels:PRICE_ANOMALY_LABELS,can_edit_cost_wholesale:await canEditCostWholesale(db,req.user),
        data:rows.slice((page-1)*limit,page*limit),meta:{page,limit,total:rows.length,totalPages:Math.ceil(rows.length/limit)}});
    }catch(error){next(error);}
  });
  // Correct one anomaly line from the dashboard, then say whether it is still an anomaly.
  router.patch('/:productId',async(req,res,next)=>{
    if(!canViewInternalPrices(req.user))return res.status(403).json({message:'Accès aux prix internes requis.'});
    try {
      const correction=parsePriceCorrection(req.body);
      if((correction.prices.cout_revient!==undefined||correction.prices.prix_gros!==undefined)&&!await canEditCostWholesale(db,req.user))
        return res.status(403).json({message:'Autorisation requise pour modifier le coût de revient et le prix gros.'});
      res.set('Cache-Control','no-store');
      res.json(await correctPriceAnomaly(db,req.params.productId,correction));
    }catch(error){
      if(error?.status)return res.status(error.status).json({message:error.message});
      next(error);
    }
  });
  return router;
}
