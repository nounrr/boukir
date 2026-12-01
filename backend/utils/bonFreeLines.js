import pool from '../db/pool.js';
import {computeMouvementCalc} from './mouvementCalc.js';

// Free lines deliberately live outside catalogue/stock item tables. They can
// never allocate a snapshot, restore a return quantity or create a product.
export const FREE_BON_TYPES=Object.freeze({commandes:'Commande',sorties:'Sortie',comptant:'Comptant',devis:'Devis',avoirs_client:'Avoir',avoirs_comptant:'AvoirComptant',avoirs_fournisseur:'AvoirFournisseur',avoirs_ecommerce:'AvoirEcommerce',bons_vehicule:'Vehicule'});
const TYPES=new Set(Object.values(FREE_BON_TYPES));
const failure=message=>Object.assign(new Error(message),{statusCode:400,httpStatus:400});
export async function ensureBonFreeLinesSchema(db=pool){
 await db.query(`CREATE TABLE IF NOT EXISTS bon_free_lines (
  bon_type VARCHAR(30) NOT NULL,bon_id INT NOT NULL,items_json JSON NOT NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY(bon_type,bon_id)
 ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
}
export function normalizeBonFreeLines(items){
 const lines=[];
 for(const item of items||[]){
  if(item?.line_mode!=='detail')continue;
  if(item.product_id||item.variant_id||item.unit_id||item.product_snapshot_id)throw failure('Une ligne libre ne peut pas être liée au catalogue ou au stock.');
  const designation=String(item.designation_custom??item.designation??'').trim();
  if(!['number','string'].includes(typeof item.quantite)||!['number','string'].includes(typeof item.prix_unitaire)||String(item.quantite).trim()===''||String(item.prix_unitaire).trim()==='')throw failure('Quantité et prix de ligne libre invalides.');
  const q=Number(item.quantite),p=Number(item.prix_unitaire);
  if(!designation||designation.length>1000||!Number.isFinite(q)||q<=0||q>=1e10||!Number.isFinite(p)||p<0||p>=1e12||q*p>=1e12)throw failure('Ligne libre invalide : désignation, quantité positive et prix positif ou nul requis.');
  lines.push({line_mode:'detail',product_id:null,variant_id:null,unit_id:null,product_snapshot_id:null,
   designation,designation_custom:designation,quantite:q,prix_unitaire:p,total:Number((q*p).toFixed(6)),
   prix_achat:0,cout_revient:0,prix_gros:0,remise_pourcentage:0,remise_montant:0,is_indisponible:0,unite:'pièce'});
 }
 if(lines.length>100)throw failure('Maximum 100 lignes libres par bon.');
 return lines;
}
export function prepareBonFreeLines(req,res,next){
 const match=req.path.match(/^\/api\/([^/]+)(?:\/(\d+))?\/?$/);
 const type=match&&FREE_BON_TYPES[match[1]];
 if(!type||!['POST','PUT','DELETE'].includes(req.method))return next();
 if(req.method==='DELETE'){req.freeBon={type,items:[],total:0};return next();}
 if(!Array.isArray(req.body?.items))return next();
 try{
  const lines=normalizeBonFreeLines(req.body.items);
  req.freeBon={type,items:lines,total:lines.reduce((sum,row)=>sum+row.total,0),replace:req.body.free_lines_version===1||lines.length>0};
  if(lines.length&&(!Number.isFinite(Number(req.body.montant_total))||Number(req.body.montant_total)+0.000001<req.freeBon.total))throw failure('Le montant du bon doit inclure le total des lignes libres.');
  req.body.items=req.body.items.filter(item=>item?.line_mode!=='detail');
  next();
 }catch(error){res.status(400).json({message:error.message});}
}
export async function saveBonFreeLines(db,type,id,req){
 if(!req.freeBon||req.freeBon.type!==type)return;
 if(!TYPES.has(type)||!Number.isSafeInteger(Number(id))||Number(id)<=0)throw failure('Identité du bon invalide.');
 const items=req.freeBon.items;
 if(req.method==='PUT'&&!items.length&&!req.freeBon.replace){
  const [[old]]=await db.query('SELECT bon_id FROM bon_free_lines WHERE bon_type=? AND bon_id=? FOR UPDATE',[type,id]);
  if(old)throw Object.assign(new Error('Ce bon contient des lignes libres. Actualisez l’application avant de le modifier.'),{statusCode:409,httpStatus:409});
 }
 if(req.user?.role==='ChefChauffeur'){
  const [[old]]=await db.query('SELECT items_json FROM bon_free_lines WHERE bon_type=? AND bon_id=? FOR UPDATE',[type,id]);
  const previous=old?parseItems(old.items_json):[];
  if(JSON.stringify(normalizeBonFreeLines(previous))!==JSON.stringify(normalizeBonFreeLines(items)))throw failure('Votre rôle ne peut pas modifier les lignes libres.');
 }
 if(!items.length){await db.query('DELETE FROM bon_free_lines WHERE bon_type=? AND bon_id=?',[type,id]);return;}
 await db.query('INSERT INTO bon_free_lines (bon_type,bon_id,items_json) VALUES (?,?,?) ON DUPLICATE KEY UPDATE items_json=VALUES(items_json)',[type,id,JSON.stringify(items)]);
 if(type==='AvoirEcommerce')await validateFreeEcommerceCredit(db,id);
}
export async function validateFreeEcommerceCredit(db,id){
 const [[free]]=await db.query("SELECT bon_id FROM bon_free_lines WHERE bon_type='AvoirEcommerce' AND bon_id=?",[id]);
 if(!free)return;
 const [[bon]]=await db.query('SELECT ecommerce_order_id,montant_total,statut FROM avoirs_ecommerce WHERE id=?',[id]);
 if(!bon||bon.statut==='Annulé')return;
 const [[order]]=await db.query('SELECT total_amount FROM ecommerce_orders WHERE id=? FOR UPDATE',[bon.ecommerce_order_id]);
 if(!order)throw failure('Une ligne libre d’avoir e-commerce nécessite une commande valide.');
 const [[other]]=await db.query("SELECT COALESCE(SUM(montant_total),0) total FROM avoirs_ecommerce WHERE ecommerce_order_id=? AND id<>? AND statut<>'Annulé'",[bon.ecommerce_order_id,id]);
 if(Number(other.total)+Number(bon.montant_total)>Number(order.total_amount)+0.000001)throw failure('Le total des avoirs dépasse le montant de la commande e-commerce.');
}
const parseItems=value=>typeof value==='string'?JSON.parse(value):value||[];
export async function copyBonFreeLines(db,sourceType,sourceId,type,id){
 const [[row]]=await db.query('SELECT items_json FROM bon_free_lines WHERE bon_type=? AND bon_id=?',[sourceType,sourceId]);
 if(row)await db.query('INSERT INTO bon_free_lines (bon_type,bon_id,items_json) VALUES (?,?,?) ON DUPLICATE KEY UPDATE items_json=VALUES(items_json)',[type,id,JSON.stringify(parseItems(row.items_json))]);
}
export async function enrichBonFreeLines(db,payload,defaultType){
 const groups=new Map();
 const keys={sorties:'Sortie',sortiesVendreFournisseur:'Sortie',commandes:'Commande',comptants:'Comptant',devis:'Devis',avoirsClient:'Avoir',avoirsClientVendreFournisseur:'Avoir',avoirsComptant:'AvoirComptant',avoirsFournisseur:'AvoirFournisseur',avoirsEcommerce:'AvoirEcommerce'};
 const containers=new Set(['data','history','historique','ledger','bons','documents','results','entries']);
 function visit(value,type){
  if(!value||typeof value!=='object')return;
  if(Array.isArray(value)){for(const row of value)visit(row,type);return;}
  if(['Client','Fournisseur'].includes(value.type))return;
  const alias={SortieVendreFournisseur:'Sortie',AvoirClientVendreFournisseur:'Avoir'};
  const ownType=alias[value.type]||(TYPES.has(value.type)?value.type:type);
  if(ownType&&Number(value.id)>0&&Object.hasOwn(value,'items')&&Object.hasOwn(value,'statut')){
   if(!groups.has(ownType))groups.set(ownType,[]);groups.get(ownType).push(value);
   return;
  }
  // Follow response containers, never arbitrary customer-entered JSON/metadata.
  for(const [key,nested] of Object.entries(value))if(keys[key]||containers.has(key))visit(nested,keys[key]||type);
 }
 visit(payload,defaultType);
 for(const [type,docs] of groups){
  const ids=[...new Set(docs.map(doc=>Number(doc.id)))];
  const [rows]=await db.query('SELECT bon_id,items_json FROM bon_free_lines WHERE bon_type=? AND bon_id IN (?)',[type,ids]);
  const byId=new Map(rows.map(row=>[Number(row.bon_id),parseItems(row.items_json)]));
  for(const doc of docs){
   const free=byId.get(Number(doc.id));if(!free?.length)continue;
   const previous=parseItems(doc.items).filter(item=>item?.line_mode!=='detail');
   doc.items=[...previous,...free.map((row,index)=>({...row,id:`free-${doc.id}-${index}`}))];
   if(doc.mouvement_calc)doc.mouvement_calc=computeMouvementCalc({type,items:doc.items});
   if(doc.calc){
    const extra=free.reduce((sum,row)=>sum+Number(row.total||0),0);
    doc.calc={...doc.calc,profitBon:Number(doc.calc.profitBon||0)+extra,
      marginPct:computeMouvementCalc({type,items:doc.items}).marginPct};
   }
  }
 }
 return payload;
}
export function bonFreeLineResponses(req,res,next){
 if(req.method!=='GET'||!req.path.startsWith('/api/'))return next();
 const type=FREE_BON_TYPES[req.path.split('/')[2]];
 if(!type&&!/^\/api\/(bons|contacts)\b/.test(req.path))return next();
 const json=res.json.bind(res);
 res.json=payload=>{
  if(res.statusCode>=400)return json(payload);
  enrichBonFreeLines(pool,payload,type).then(result=>json(result)).catch(next);
  return res;
 };
 next();
}
