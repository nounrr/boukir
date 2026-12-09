import { resolveStockDisplayPrices } from '../../shared/stockDisplayPrices.js';
import { calculateSalePrice3 } from '../../shared/salePrice3.js';
import { stockSnapshotPriceEligibilitySql } from './stockSnapshotEligibility.js';

export const PRICE_ANOMALY_LABELS = Object.freeze({
  purchase_zero: 'Prix d’achat nul', cost_zero: 'Coût de revient nul',
  cost_below_purchase: 'Coût de revient inférieur au PA', wholesale_zero: 'Prix de gros nul',
  wholesale_below_purchase: 'Prix de gros inférieur au PA', sale_zero: 'PV1 nul',
  sale_below_purchase: 'PV1 inférieur au PA', sale2_below_purchase: 'PV2 inférieur au PA',
  sale3_below_purchase: 'PV3 inférieur au PA',
});
// Only the products of the Stock « Produits » tab: no services, no non-stockable items, no archives.
const NORMAL_PRODUCT_SQL='COALESCE(p.is_deleted,0)=0 AND COALESCE(p.est_service,0)=0 AND COALESCE(p.non_stockable,0)=0';

export function classifyPriceAnomalies(prices) {
  const pa=Number(prices.prix_achat)||0;
  const reasons=[];
  if(pa<=0)reasons.push('purchase_zero');
  for(const [field,zero,low]of [
    ['cout_revient','cost_zero','cost_below_purchase'],
    ['prix_gros','wholesale_zero','wholesale_below_purchase'],
    ['prix_vente','sale_zero','sale_below_purchase'],
  ]) {
    const value=Number(prices[field])||0;
    if(value<=0)reasons.push(zero);
    else if(pa>0&&value<pa-0.0000005)reasons.push(low);
  }
  for(const [field,code]of [['prix_vente_2','sale2_below_purchase'],['prix_vente_3','sale3_below_purchase']])
    if(Number(prices[field])>0&&pa>0&&Number(prices[field])<pa-0.0000005)reasons.push(code);
  return reasons;
}

function snapshotDisplay(snaps) {
  if(!snaps?.length)return {mode:'product',latest:null,rows:null,data:null};
  const positive=snaps.filter(row=>Number(row.quantite)>0);
  if(!positive.length)return {mode:'last_snapshot',latest:snaps[0],rows:null,data:snaps[0]};
  const uniform=positive.every(row=>['prix_achat','prix_vente','prix_vente_2'].every(field=>row[field]===positive[0][field]));
  if(positive.length===1||uniform)return {mode:positive.length===1?'single_positive':'uniform_positive',latest:snaps[0],rows:null,data:positive[0]};
  return {mode:'multi_different',latest:snaps[0],rows:positive,data:null};
}
const key=(product,variant)=>`${product}:${variant||0}`;

export async function loadPriceAnomalies(db) {
  const [products]=await db.query(`SELECT p.id,p.designation,p.reference_2,p.base_unit,p.prix_achat,p.cout_revient,p.prix_gros,p.prix_vente,p.prix_vente_2
    FROM products p WHERE ${NORMAL_PRODUCT_SQL} ORDER BY p.id DESC`);
  const [variants]=await db.query(`SELECT v.id,v.product_id,v.variant_name,v.reference,v.prix_achat,v.cout_revient,v.prix_gros,v.prix_vente,v.prix_vente_2
    FROM product_variants v JOIN products p ON p.id=v.product_id
    WHERE ${NORMAL_PRODUCT_SQL} AND COALESCE(v.is_deleted,0)=0 ORDER BY v.id DESC`);
  const [snapshots]=await db.query(`SELECT s.id,s.product_id,s.variant_id,s.prix_achat,s.cout_revient,s.prix_gros,s.prix_vente,s.prix_vente_2,s.quantite,s.created_at
    FROM product_snapshot s JOIN products p ON p.id=s.product_id
    WHERE ${NORMAL_PRODUCT_SQL} AND ${stockSnapshotPriceEligibilitySql('s')}
    ORDER BY s.created_at DESC,s.id DESC`);
  const [averages]=await db.query(`SELECT s.product_id,s.variant_id,
    SUM(COALESCE(ci.cout_revient, 0) * ci.quantite)/NULLIF(SUM(ci.quantite),0) AS average_cost
    FROM product_snapshot s JOIN products p ON p.id=s.product_id JOIN inventory_cost_quantities ci ON ci.product_snapshot_id = s.id
    WHERE ${NORMAL_PRODUCT_SQL} AND ${stockSnapshotPriceEligibilitySql('s')}
      AND ci.quantite IS NOT NULL AND ci.quantite<>0 AND s.cout_revient IS NOT NULL GROUP BY s.product_id,s.variant_id`);
  const grouped=new Map();const byProduct=new Map();
  for(const row of snapshots) {
    const id=key(row.product_id,row.variant_id);const list=grouped.get(id)||[];
    const converted={...row};for(const field of ['prix_achat','cout_revient','prix_gros','prix_vente','prix_vente_2','quantite'])converted[field]=row[field]==null?null:Number(row[field]);
    list.push(converted);grouped.set(id,list);
    const productRows=byProduct.get(Number(row.product_id))||[];productRows.push(converted);byProduct.set(Number(row.product_id),productRows);
  }
  const averageByKey=new Map(averages.filter(row=>row.average_cost!=null).map(row=>[key(row.product_id,row.variant_id),Number(row.average_cost)]));
  const parents=new Map(products.map(row=>[Number(row.id),row]));
  const entities=[...products.map(row=>({row,parent:row,variant:null})),...variants.map(row=>({row,parent:parents.get(Number(row.product_id)),variant:row}))];
  const summary={evaluated:entities.length,total:0,products:0,variants:0,counts:Object.fromEntries(Object.keys(PRICE_ANOMALY_LABELS).map(code=>[code,0]))};
  const data=[];
  for(const {row,parent,variant}of entities) {
    if(!parent)continue;
    const snaps=grouped.get(key(parent.id,variant?.id))||[];
    const historicalRows=variant?snaps:byProduct.get(Number(parent.id))||[];
    const oldestPrice=field=>[...historicalRows].filter(s=>Number(s[field])>0).sort((a,b)=>Number(Number(b.quantite)>0)-Number(Number(a.quantite)>0)||new Date(a.created_at)-new Date(b.created_at)||a.id-b.id)[0]?.[field]??null;
    const prices=resolveStockDisplayPrices({...row,snapshot_display:snapshotDisplay(snaps),cout_revient_moyen_snapshot:averageByKey.get(key(parent.id,variant?.id))??null,
      snapshot_prix_vente_old:oldestPrice('prix_vente'),snapshot_prix_vente_2_old:oldestPrice('prix_vente_2')});
    const normalized={prix_achat:Number(prices.prix_achat)||0,cout_revient:Number(prices.cout_revient)||0,prix_gros:Number(prices.prix_gros)||0,
      prix_vente:Number(prices.prix_vente)||0,prix_vente_2:Number(prices.prix_vente_2)||0,prix_vente_3:calculateSalePrice3(prices.prix_vente_2)};
    const reasons=classifyPriceAnomalies(normalized);if(!reasons.length)continue;
    summary.total++;summary[variant?'variants':'products']++;
    for(const code of reasons)summary.counts[code]++;
    data.push({product_id:Number(parent.id),variant_id:variant?Number(variant.id):null,designation:parent.designation,variant_name:variant?.variant_name??null,
      reference:String(variant?.reference||parent.reference_2||parent.id),base_unit:parent.base_unit,prices:normalized,reasons});
  }
  return {summary,data};
}

export const CORRECTABLE_PRICE_FIELDS = Object.freeze(['prix_achat','cout_revient','prix_gros','prix_vente','prix_vente_2']);
const PERCENT_FIELD = Object.freeze({cout_revient:'cout_revient_pourcentage',prix_gros:'prix_gros_pourcentage',prix_vente:'prix_vente_pourcentage'});
const correctionError=(message,status=400)=>Object.assign(new Error(message),{status});

/** Validates a correction: only the five Stock prices, as numbers from 0 to 1 000 000 000 DH. */
export function parsePriceCorrection(body) {
  const prices={};
  for(const field of CORRECTABLE_PRICE_FIELDS) {
    const raw=body?.prices?.[field];
    if(raw===undefined||raw===null||raw==='')continue;
    const value=Number(String(raw).replace(',','.'));
    if(!Number.isFinite(value)||value<0||value>1e9)throw correctionError('Prix invalide : saisissez un nombre positif.');
    prices[field]=Math.round(value*1e6)/1e6;
  }
  if(!Object.keys(prices).length)throw correctionError('Aucun prix à corriger.');
  const variantId=body?.variant_id==null||body.variant_id===''?null:Number(body.variant_id);
  if(variantId!==null&&!(Number.isInteger(variantId)&&variantId>0))throw correctionError('Variante invalide.');
  return {prices,variantId};
}

// A percentage follows its price from the row's own purchase price, as in the product form.
const percentSql=field=>`CASE WHEN COALESCE(prix_achat,0)>0 THEN LEAST(999.99,GREATEST(-999.99,ROUND((?/prix_achat-1)*100,2))) ELSE ${field} END`;
function priceAssignments(prices) {
  const sets=[];const params=[];
  for(const [field,value] of Object.entries(prices)) {
    if(field==='prix_achat')continue;
    sets.push(`${field}=?`);params.push(value);
    if(PERCENT_FIELD[field]){sets.push(`${PERCENT_FIELD[field]}=${percentSql(PERCENT_FIELD[field])}`);params.push(value);}
    if(field==='prix_vente_2'){sets.push('prix_vente_3=?');params.push(calculateSalePrice3(value));}
  }
  return {sets,params};
}

/**
 * Writes a price correction where Stock reads it, so the line stops being an anomaly:
 * the product (or variant), and its purchase lots not belonging to a cancelled purchase.
 * The purchase price goes to the latest lot and to lots without one; other prices go to every lot.
 */
export async function correctPriceAnomaly(db,productId,{prices,variantId}) {
  const id=Number(productId);
  if(!(Number.isInteger(id)&&id>0))throw correctionError('Produit invalide.');
  const connection=await db.getConnection();
  try {
    await connection.beginTransaction();
    const [[product]]=await connection.query(`SELECT p.id FROM products p WHERE p.id=? AND ${NORMAL_PRODUCT_SQL} FOR UPDATE`,[id]);
    if(!product)throw correctionError('Produit introuvable, archivé, service ou non stockable.',404);
    if(variantId!==null){
      const [[variant]]=await connection.query('SELECT id FROM product_variants WHERE id=? AND product_id=? AND COALESCE(is_deleted,0)=0 FOR UPDATE',[variantId,id]);
      if(!variant)throw correctionError('Variante introuvable.',404);
    }
    const table=variantId===null?'products':'product_variants';const rowId=variantId===null?id:variantId;
    // The purchase price first: the percentages below follow the corrected purchase price.
    if(prices.prix_achat!==undefined)await connection.query(`UPDATE ${table} SET prix_achat=?, updated_at=NOW() WHERE id=?`,[prices.prix_achat,rowId]);
    const own=priceAssignments(prices);
    if(own.sets.length)await connection.query(`UPDATE ${table} SET ${own.sets.join(', ')}, updated_at=NOW() WHERE id=?`,[...own.params,rowId]);
    const [lots]=await connection.query(`SELECT ps.id,ps.prix_achat FROM product_snapshot ps WHERE ps.product_id=? AND ps.variant_id <=> ?
      AND ${stockSnapshotPriceEligibilitySql('ps')} ORDER BY ps.created_at DESC,ps.id DESC FOR UPDATE`,[id,variantId]);
    if(lots.length){
      const lotIds=lots.map(lot=>Number(lot.id));
      if(prices.prix_achat!==undefined){
        const target=lots.filter((lot,index)=>index===0||!(Number(lot.prix_achat)>0)).map(lot=>Number(lot.id));
        await connection.query('UPDATE product_snapshot SET prix_achat=? WHERE id IN (?)',[prices.prix_achat,target]);
      }
      const lotPrices=priceAssignments(prices);
      if(lotPrices.sets.length)await connection.query(`UPDATE product_snapshot SET ${lotPrices.sets.join(', ')} WHERE id IN (?)`,[...lotPrices.params,lotIds]);
    }
    await connection.commit();
  } catch(error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  const {data}=await loadPriceAnomalies(db);
  const row=data.find(item=>item.product_id===id&&(item.variant_id??null)===variantId)??null;
  return {fixed:!row,row};
}
