import test from 'node:test';
import assert from 'node:assert/strict';
import { getStockVariantCostFields } from './stockVariantCosts.ts';
import { convertStockUnitPrices } from './stockUnitPrices.ts';

test('3375 and 1863 use their own cost, not parent 3380 cost', () => {
 const parent={cout_revient:2958,prix_gros:3100,cout_revient_pourcentage:2,prix_gros_pourcentage:7};
 const variants=[{reference:'3375',prix_achat:6,cout_revient:6.12,prix_gros:7,cout_revient_pourcentage:2,prix_gros_pourcentage:16.67},{reference:'1863',prix_achat:75,cout_revient:76.5,prix_gros:83,cout_revient_pourcentage:2,prix_gros_pourcentage:10.67}];
 for(const variant of variants){
  const row={...parent,...variant,...getStockVariantCostFields(variant)};
  assert.equal(row.cout_revient,variant.prix_achat*1.02);
  assert.notEqual(row.cout_revient,parent.cout_revient);
  assert.equal(row.prix_gros,variant.prix_gros);
  const pack=convertStockUnitPrices(row,1),piece=convertStockUnitPrices(row,0.01);
  assert.equal(pack.cout_revient,variant.cout_revient);
  assert.ok(Math.abs(Number(piece.cout_revient)-variant.cout_revient/100)<1e-10);
  assert.equal(pack.prix_gros,variant.prix_gros);
 }
});

test('zero or missing variant costs cannot fall through to the parent cost', () => {
 assert.deepEqual(getStockVariantCostFields({cout_revient:0,prix_gros:0}),{cout_revient:0,prix_gros:0,cout_revient_pourcentage:0,prix_gros_pourcentage:0});
 assert.equal(getStockVariantCostFields({}).cout_revient,0);
 assert.equal(getStockVariantCostFields({cout_revient:'6.120000'}).cout_revient,6.12);
});
