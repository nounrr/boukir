import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyPriceAnomalies, correctPriceAnomaly, loadPriceAnomalies, parsePriceCorrection } from './priceAnomalies.js';
import { resolveStockDisplayPrices } from '../../shared/stockDisplayPrices.js';

test('zero costs, below-purchase prices and optional sale prices follow the requested rules',()=>{
  assert.deepEqual(classifyPriceAnomalies({prix_achat:100,cout_revient:0,prix_gros:90,prix_vente:0,prix_vente_2:0,prix_vente_3:0}),['cost_zero','wholesale_below_purchase','sale_zero']);
  assert.deepEqual(classifyPriceAnomalies({prix_achat:100,cout_revient:99,prix_gros:0,prix_vente:95,prix_vente_2:99,prix_vente_3:96.03}),['cost_below_purchase','wholesale_zero','sale_below_purchase','sale2_below_purchase','sale3_below_purchase']);
  assert.deepEqual(classifyPriceAnomalies({prix_achat:100,cout_revient:102,prix_gros:115,prix_vente:120,prix_vente_2:0,prix_vente_3:0}),[]);
});
test('Stock display uses latest PA, average cost and oldest positive lot prices in mixed mode',()=>{
  const older={id:1,created_at:'2026-01-01',prix_achat:80,prix_gros:92,cout_revient:81.6,prix_vente:100,prix_vente_2:95,quantite:4};
  const latest={...older,id:2,created_at:'2026-02-01',prix_achat:100,prix_gros:115,prix_vente:120};
  const prices=resolveStockDisplayPrices({prix_achat:1,cout_revient:1,prix_gros:1,snapshot_display:{mode:'multi_different',latest,rows:[latest,older]},cout_revient_moyen_snapshot:90});
  assert.equal(prices.prix_achat,100);assert.equal(prices.cout_revient,90);assert.equal(prices.prix_gros,92);assert.equal(prices.prix_vente,100);
});
test('alert loader shares Stock resolution and distinguishes product from variant without leaking cancelled lots',async()=>{
  const p={id:1,designation:'Peinture',prix_achat:100,cout_revient:102,prix_gros:115,prix_vente:120,prix_vente_2:0};
  const v={...p,id:10,product_id:1,variant_name:'Rouge',prix_achat:50,cout_revient:0};
  let query=0;
  const db={query:async(sql)=>{
    query++;
    if(query===1)return [[p]];
    if(query===2)return [[v]];
    assert.match(sql,/unvalidated_purchase\.statut <> 'Validé'/);
    return [[]];
  }};
  const result=await loadPriceAnomalies(db);
  assert.equal(result.summary.evaluated,2);assert.equal(result.summary.total,1);assert.equal(result.summary.variants,1);
  assert.equal(result.data[0].variant_id,10);assert.deepEqual(result.data[0].reasons,['cost_zero']);
});

test('only normal products are checked: no archives, services or non-stockable items',async()=>{
  const statements=[];
  await loadPriceAnomalies({query:async sql=>{statements.push(sql);return [[]];}});
  for(const sql of statements.slice(0,2))for(const column of ['is_deleted','est_service','non_stockable'])assert.ok(sql.includes(`COALESCE(p.${column},0)=0`),column);
});
test('a correction accepts only the five Stock prices as positive numbers',()=>{
  assert.deepEqual(parsePriceCorrection({variant_id:null,prices:{prix_vente:'25,5',prix_gros:0,prix_vente_3:9,cout_revient:''}}),{prices:{prix_vente:25.5,prix_gros:0},variantId:null});
  assert.equal(parsePriceCorrection({variant_id:'7',prices:{prix_achat:3}}).variantId,7);
  for(const body of [{prices:{}},{prices:{prix_vente:-1}},{prices:{prix_vente:'abc'}},{prices:{prix_vente:2e9}},{prices:{prix_vente:1},variant_id:-3}])
    assert.throws(()=>parsePriceCorrection(body),error=>error.status===400,JSON.stringify(body));
});
function correctionDb({product=true,anomalies=[]}={}) {
  const statements=[];let committed=false,rolledBack=false,released=false;
  const connection={
    beginTransaction:async()=>{},commit:async()=>{committed=true;},rollback:async()=>{rolledBack=true;},release:()=>{released=true;},
    query:async(sql,params)=>{
      statements.push({sql,params});
      if(sql.includes('SELECT p.id FROM products'))return [[product?{id:6}:undefined].filter(Boolean)];
      if(sql.includes('SELECT ps.id'))return [[{id:30,prix_achat:20},{id:20,prix_achat:0},{id:10,prix_achat:18}]];
      return [{affectedRows:1}];
    },
  };
  let loads=0;
  const db={getConnection:async()=>connection,query:async()=>{loads++;return loads===1?[anomalies]:[[]];}};
  return {db,statements,state:()=>({committed,rolledBack,released})};
}
test('a correction writes the product and its lots where Stock reads them, then checks the line again',async()=>{
  const {db,statements,state}=correctionDb();
  const result=await correctPriceAnomaly(db,6,{prices:{prix_achat:21,prix_vente:25,prix_vente_2:30},variantId:null});
  assert.deepEqual(result,{fixed:true,row:null});
  assert.deepEqual(state(),{committed:true,rolledBack:false,released:true});
  const writes=statements.filter(({sql})=>sql.startsWith('UPDATE'));
  assert.match(writes[0].sql,/^UPDATE products SET prix_achat=\?/);assert.deepEqual(writes[0].params,[21,6]);
  assert.match(writes[1].sql,/prix_vente_pourcentage=CASE WHEN COALESCE\(prix_achat,0\)>0/);assert.match(writes[1].sql,/prix_vente_3=\?/);
  assert.deepEqual(writes[1].params,[25,25,30,29.1,6]);
  // The purchase price goes to the latest lot and to the lot without one, not to the older priced lot.
  assert.deepEqual(writes[2].params,[21,[30,20]]);
  assert.match(writes[3].sql,/^UPDATE product_snapshot SET prix_vente=\?/);assert.deepEqual(writes[3].params.at(-1),[30,20,10]);
  const lotQuery=statements.find(({sql})=>sql.includes('SELECT ps.id'));
  assert.match(lotQuery.sql,/variant_id <=> \?/);assert.match(lotQuery.sql,/unvalidated_purchase/);
});
test('a correction refuses products that are not normal products and writes nothing',async()=>{
  const {db,statements,state}=correctionDb({product:false});
  await assert.rejects(correctPriceAnomaly(db,6,{prices:{prix_vente:25},variantId:null}),error=>error.status===404);
  assert.equal(statements.filter(({sql})=>sql.startsWith('UPDATE')).length,0);
  assert.deepEqual(state(),{committed:false,rolledBack:true,released:true});
});
