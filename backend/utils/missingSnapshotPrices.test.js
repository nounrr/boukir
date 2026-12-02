import test from 'node:test';
import assert from 'node:assert/strict';
import { fillMissingSnapshotPrices } from './missingSnapshotPrices.js';

test('purchase lot uses its own base PA and caps missing wholesale without changing purchase or sale fields', async () => {
  const writes=[];
  const db={query:async(sql,params)=>{
    if(sql.startsWith('SELECT')){
      assert.match(sql,/ps\.prix_achat > 0/);assert.match(sql,/COALESCE\(p.est_service, 0\) = 0/);assert.deepEqual(params,[7]);
      return [[{id:3,prix_achat:50,cout_revient:0,cout_revient_pourcentage:0,prix_gros:0,prix_vente:80,prix_vente_2:55,parent_cost_percentage:2}]];
    }
    assert.doesNotMatch(sql,/SET\s+prix_achat|prix_vente\s*=|quantite\s*=/);writes.push(params);return [{affectedRows:1}];
  }};
  assert.equal(await fillMissingSnapshotPrices(db,7),1);
  assert.deepEqual(writes,[[51,2,53.35,6.7,3,7]]);
});
test('known lot cost and its percentage survive a missing-wholesale repair',async()=>{
  const db={query:async(sql,params)=>{
    if(sql.startsWith('SELECT'))return [[{id:3,prix_achat:50,cout_revient:54,cout_revient_pourcentage:8,prix_gros:0,prix_vente:80,prix_vente_2:0,parent_cost_percentage:2}]];
    assert.deepEqual(params,[54,8,57.5,15,3,7]);return [{affectedRows:1}];
  }};
  await fillMissingSnapshotPrices(db,7);
});

test('repairing a stale cost also repairs its negative descriptive percentage',async()=>{
 const db={query:async(sql,params)=>{
  if(sql.startsWith('SELECT'))return [[{id:3,prix_achat:50,cout_revient:40,cout_revient_pourcentage:-20,prix_gros:0,prix_vente:80,prix_vente_2:0,parent_cost_percentage:2}]];
  assert.equal(params[0],51);assert.equal(params[1],2);return [{affectedRows:1}];
 }};
 await fillMissingSnapshotPrices(db,7);
});
