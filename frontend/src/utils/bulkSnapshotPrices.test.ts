import test from 'node:test';
import assert from 'node:assert/strict';
import { bulkSnapshotPrices, serializeSnapshotPriceValue } from './bulkSnapshotPrices.ts';
const rows=[{id:1,prix_achat:100,cout_revient:102,cout_revient_pourcentage:2,prix_gros:115,prix_gros_pourcentage:15,prix_vente:150,prix_vente_2:140,quantite:4},
  {id:2,prix_achat:200,cout_revient:204,cout_revient_pourcentage:2,prix_gros:230,prix_gros_pourcentage:15,prix_vente:300,prix_vente_2:280,quantite:0}];
test('copying a price also updates each lot percentage and includes exhausted lots',()=>{
  const result=bulkSnapshotPrices(rows,rows[0],'prix_gros',{1:{prix_gros:'120'},99:{prix_vente:77}},true);
  assert.equal(result[1].prix_gros,'120');assert.equal(result[1].prix_gros_pourcentage,'20');
  assert.equal(result[2].prix_gros,'120');assert.equal(result[2].prix_gros_pourcentage,'-40');
  assert.deepEqual(result[99],{prix_vente:77});assert.equal(result[2].quantite,undefined);
});
test('copying a cost percentage recalculates the amount using each lot PA',()=>{
  const result=bulkSnapshotPrices(rows,rows[0],'cout_revient_pourcentage',{},true);
  assert.equal(result[1].cout_revient,'102');assert.equal(result[2].cout_revient,'204');
});
test('PV3 copies PV2 without writing the generated PV3 field',()=>{
  const result=bulkSnapshotPrices(rows,rows[0],'prix_vente_3',{1:{prix_vente_2:'123.45'}},true);
  assert.equal(result[2].prix_vente_2,'123.45');assert.equal(result[2].prix_vente_3,undefined);
});
test('permissions and scoped rows prevent edits to protected fields or sibling histories',()=>{
  const before={3:{prix_gros:33}};
  assert.equal(bulkSnapshotPrices(rows,rows[0],'cout_revient',before,false),before);
  assert.equal(bulkSnapshotPrices(rows,rows[0],'quantite',before,true),before);
  const result=bulkSnapshotPrices([rows[0]],rows[0],'prix_vente',before,false);
  assert.equal(result[2],undefined);assert.deepEqual(result[3],before[3]);
});
test('negative linked percentages survive serialization and currency remains nonnegative',()=>{
  assert.equal(serializeSnapshotPriceValue('prix_gros_pourcentage','-40'),-40);
  assert.equal(serializeSnapshotPriceValue('prix_gros','-40'),0);
});
