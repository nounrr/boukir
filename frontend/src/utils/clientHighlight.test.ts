import test from 'node:test';
import assert from 'node:assert/strict';
import { getClientHighlight, isClientTaoufik } from './clientHighlight.ts';

test('checked Taoufik clients are green on desktop, mobile and balance cells',()=>{
 for(const value of [true,1,'1']){
  const client={client_taoufik:value,bloque:1,ne_repond_pas:1};assert.equal(isClientTaoufik(client),true);
  const classes=getClientHighlight(client,true);assert.match(classes.row,/bg-green-100/);assert.match(classes.card,/bg-green-100/);assert.match(classes.total,/bg-green-100/);
 }
});
test('unchecking restores existing no-response, blocked and normal colours',()=>{
 assert.match(getClientHighlight({client_taoufik:false,ne_repond_pas:1}).row,/bg-orange-100/);
 assert.match(getClientHighlight({client_taoufik:0,bloque:1}).row,/bg-red-100/);
 assert.match(getClientHighlight({},true).row,/bg-indigo-50/);
 assert.equal(getClientHighlight({}).card,'border-gray-200 bg-white');
});
