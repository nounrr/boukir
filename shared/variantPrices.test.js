import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveVariantPrices, cappedWholesalePrice } from './variantPrices.js';

test('hidden wholesale prices cannot be overwritten by a non-PDG variant edit', () => {
  const existing = { prix_achat: 100, prix_gros: 127, prix_gros_pourcentage: 27 };
  const result = resolveVariantPrices({ prix_achat: 120, prix_gros: 1, prix_gros_pourcentage: 1 }, {}, { existing, canEditWholesale: false });
  assert.equal(result.prix_gros, 127);
  assert.equal(result.prix_gros_pourcentage, 27);
});

test('stale variant costs are repaired even for protected edits, while valid custom costs remain protected',()=>{
 const old={prix_achat:120,cout_revient:102,cout_revient_pourcentage:2};
 const result=resolveVariantPrices({...old,cout_revient:1},{},{existing:old,canEditCost:false});
 assert.equal(result.cout_revient,122.4);assert.equal(result.cout_revient_pourcentage,2);
 assert.equal(resolveVariantPrices({prix_achat:120,cout_revient:102,cout_revient_pourcentage:2},{}).cout_revient,122.4);
});

const parent = { prix_achat: 100, cout_revient_pourcentage: 2, prix_gros_pourcentage: 15 };
test('new variant with zero placeholders inherits purchase price and calculates its own amounts', () => {
  assert.deepEqual(resolveVariantPrices({ prix_achat:0, cout_revient:0, cout_revient_pourcentage:0, prix_gros:0, prix_gros_pourcentage:0 }, parent),
    { prix_achat:100, cout_revient:102, cout_revient_pourcentage:2, prix_gros:115, prix_gros_pourcentage:15 });
});
test('variant purchase price takes precedence over parent and uses inherited rates', () => {
  const prices = resolveVariantPrices({ prix_achat:50, cout_revient:0, prix_gros:0 }, parent);
  assert.equal(prices.cout_revient,51);
  assert.equal(prices.prix_gros,57.5);
});
test('positive custom amounts survive and percentages agree with the amounts', () => {
  const prices = resolveVariantPrices({ prix_achat:50, cout_revient:55, prix_gros:60 }, parent);
  assert.equal(prices.cout_revient,55); assert.equal(prices.cout_revient_pourcentage,10);
  assert.equal(prices.prix_gros,60); assert.equal(prices.prix_gros_pourcentage,20);
});
test('missing wholesale is capped by PV1, PV2 and derived PV3, ignoring zero sale prices', () => {
  assert.equal(cappedWholesalePrice(100,110,105),101.85);
  assert.equal(cappedWholesalePrice(100,90,0),90);
  assert.equal(cappedWholesalePrice(100,0,0),115);
  assert.equal(cappedWholesalePrice(1,0,0.000001),0.000001);
});
test('employee repairs use stored rates while coherent custom costs stay protected', () => {
  const existing={prix_achat:50,cout_revient:54,cout_revient_pourcentage:8};
  const old = resolveVariantPrices({prix_achat:60,cout_revient:999},parent,{existing,canEditCost:false});
  assert.equal(old.cout_revient,64.8); assert.equal(old.cout_revient_pourcentage,8);
  assert.equal(resolveVariantPrices({prix_achat:60,cout_revient:999},parent,{existing:{...existing,cout_revient:70},canEditCost:false}).cout_revient,70);
  const added = resolveVariantPrices({prix_achat:60,cout_revient:0},parent,{canEditCost:false});
  assert.equal(added.cout_revient,61.2);
  const repaired = resolveVariantPrices({prix_achat:60,cout_revient:999},parent,{existing:{prix_achat:0,cout_revient:0,cout_revient_pourcentage:0},canEditCost:false});
  assert.equal(repaired.cout_revient,61.2);
});
test('services and products without any known purchase price do not get invented costs', () => {
  assert.equal(resolveVariantPrices({},{}).cout_revient,0);
  const prices=resolveVariantPrices({},parent,{isService:true});
  assert.equal(prices.prix_achat,0);assert.equal(prices.cout_revient,0);assert.equal(prices.prix_gros,0);
});
test('fractional base prices retain six decimal precision', () => {
  assert.equal(resolveVariantPrices({prix_achat:0.00001},parent).cout_revient,0.00001);
  assert.equal(cappedWholesalePrice(0.00001,0,0),0.000012);
});
