import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizePurchaseCost} from './productCost.js';
test('all incoherent costs use their own known rate, including fractional purchases',()=>{
 assert.deepEqual(normalizePurchaseCost(9.319659,9.282,2),{cost:9.506052,percentage:2,repaired:true});
 assert.equal(normalizePurchaseCost(31.92,27.132,2).cost,32.5584);
 assert.equal(normalizePurchaseCost(100,0,2).cost,102);
});
test('negative or missing rates repair to purchase without inventing margin; valid costs are retained',()=>{
 assert.deepEqual(normalizePurchaseCost(100,90,-10),{cost:100,percentage:0,repaired:true});
 assert.equal(normalizePurchaseCost(100,90,null).cost,100);
 assert.deepEqual(normalizePurchaseCost(100,107,2),{cost:107,percentage:2,repaired:false});
 assert.equal(normalizePurchaseCost(0,0,2).cost,0);
});
