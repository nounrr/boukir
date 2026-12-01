import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeSalePublicationChoices,assertPublicationTargets,applySalePublicationChoices} from './salePricePublication.js';
test('publication choices are explicit booleans, restricted to corrected products and deduplicated by parent',()=>{
 const choice={product_id:1,ecom_published:true,expected_ecom_published:false};
 assert.deepEqual(normalizeSalePublicationChoices(undefined),[]);
 assert.deepEqual(normalizeSalePublicationChoices([choice,choice]),[choice]);
 for(const value of ['false',0,null]) assert.throws(()=>normalizeSalePublicationChoices([{...choice,ecom_published:value}]),{httpStatus:400});
 assert.throws(()=>normalizeSalePublicationChoices([choice,{...choice,ecom_published:false}]),{httpStatus:400});
 assert.throws(()=>assertPublicationTargets([choice],[2]),{httpStatus:400});
});
test('a concurrent publication change is rejected before any write',async()=>{
 await assert.rejects(applySalePublicationChoices({query:async sql=>{assert.match(sql,/^SELECT /);return [[{ecom_published:1}]];}},[{product_id:1,ecom_published:true,expected_ecom_published:false}],1),{httpStatus:409});
});
