import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyPriceAnomalies, loadPriceAnomalies } from './priceAnomalies.js';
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
    assert.match(sql,/cancelled_purchase\.statut = 'Annulé'/);
    return [[]];
  }};
  const result=await loadPriceAnomalies(db);
  assert.equal(result.summary.evaluated,2);assert.equal(result.summary.total,1);assert.equal(result.summary.variants,1);
  assert.equal(result.data[0].variant_id,10);assert.deepEqual(result.data[0].reasons,['cost_zero']);
});
