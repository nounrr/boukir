import test from 'node:test';
import assert from 'node:assert/strict';
import {salePublicationChoices} from './salePricePublication.ts';
test('publication payload preserves defaults and shares one choice across variants',()=>{
 const rows=[{product_id:1,ecom_published:false},{product_id:1,ecom_published:false},{product_id:2,ecom_published:true}];
 assert.deepEqual(salePublicationChoices(rows,{}),[]);
 assert.deepEqual(salePublicationChoices(rows,{1:true,2:false,99:true}),[
  {product_id:1,ecom_published:true,expected_ecom_published:false},
  {product_id:2,ecom_published:false,expected_ecom_published:true}]);
 assert.deepEqual(salePublicationChoices(rows,{1:false,2:true}),[]);
});
