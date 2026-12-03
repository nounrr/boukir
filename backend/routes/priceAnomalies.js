import { Router } from 'express';
import { canViewInternalPrices } from '../utils/internalPricePermissions.js';
import { loadPriceAnomalies, PRICE_ANOMALY_LABELS } from '../utils/priceAnomalies.js';

export function createPriceAnomaliesRouter(db) {
  const router=Router();
  router.get('/',async(req,res,next)=>{
    if(!canViewInternalPrices(req.user))return res.status(403).json({message:'Accès aux prix internes requis.'});
    try {
      const reason=String(req.query.reason||'');
      if(reason&&!Object.hasOwn(PRICE_ANOMALY_LABELS,reason))return res.status(400).json({message:'Type d’anomalie invalide.'});
      const page=Math.max(1,Math.min(1000000,parseInt(req.query.page)||1));
      const limit=Math.max(1,Math.min(100,parseInt(req.query.limit)||20));
      const normalize=value=>String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
      const q=normalize(String(req.query.q||'').trim().slice(0,150));
      const result=await loadPriceAnomalies(db);
      const rows=result.data.filter(row=>(!reason||row.reasons.includes(reason))&&(!q||normalize([row.product_id,row.reference,row.designation,row.variant_name].join(' ')).includes(q)));
      res.set('Cache-Control','no-store');
      res.json({summary:result.summary,labels:PRICE_ANOMALY_LABELS,data:rows.slice((page-1)*limit,page*limit),meta:{page,limit,total:rows.length,totalPages:Math.ceil(rows.length/limit)}});
    }catch(error){next(error);}
  });
  return router;
}
