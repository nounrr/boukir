import test from 'node:test';
import assert from 'node:assert/strict';
import {isOnlyBonReduction} from './bonReduction.js';

const old=[{product_id:1,variant_id:7,quantite:10,prix_unitaire:10},{product_id:2,quantite:5,prix_unitaire:20}];
const check=(items,extra={})=>isOnlyBonReduction({previousBon:{id:5,client_id:7,statut:'Validé',montant_total:200},clientId:7,amount:items.reduce((sum,i)=>sum+i.quantite*i.prix_unitaire,0),previousItems:old,items,status:'Validé',...extra});
test('quantities, prices and product removal can reduce an existing active bon',()=>{
  assert.equal(check([{...old[0],quantite:8},old[1]]),true);
  assert.equal(check([{...old[0],prix_unitaire:9},old[1]]),true);
  assert.equal(check([old[0]]),true);
  assert.equal(check([]),true);
  assert.equal(check([old[1],{...old[0],quantite:4},{...old[0],quantite:6}]),true);
});
test('an addition, a quantity increase or a price increase keeps normal controls even if net total decreases',()=>{
  assert.equal(check([{...old[0],quantite:11}]),false);
  assert.equal(check([{...old[0],quantite:1,prix_unitaire:11}]),false);
  assert.equal(check([{...old[0],quantite:1},{product_id:3,quantite:1,prix_unitaire:1}]),false);
  assert.equal(check([{...old[0],variant_id:8,quantite:1}]),false);
  assert.equal(check([{...old[0],unit_id:9,quantite:1}]),false);
});
test('a client change, creation, reactivation or increased ignored amount never qualifies',()=>{
  assert.equal(check([old[0]],{clientId:8}),false);
  assert.equal(check([old[0]],{previousBon:null}),false);
  assert.equal(check([old[0]],{previousBon:{id:5,client_id:7,statut:'Annulé',montant_total:200}}),false);
  assert.equal(check([old[0]],{amount:201}),false);
});
test('free lines and malformed quantities cannot conceal an addition',()=>{
  const free={line_mode:'detail',designation_custom:'Transport',quantite:1,prix_unitaire:30};
  assert.equal(check([old[0],free]),false);
  assert.equal(check([{...old[0],quantite:NaN}]),false);
  assert.equal(check([{...old[0],quantite:-1}]),false);
});
