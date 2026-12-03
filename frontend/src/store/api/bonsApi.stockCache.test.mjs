import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { configureStore } from '@reduxjs/toolkit';
import { fileURLToPath } from 'node:url';

test('stock searches and product detail refresh after create, edit, status change and deletion for every destination', async t => {
  const storageDescriptor=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  Object.defineProperty(globalThis,'localStorage',{value:{getItem(){return null;}},configurable:true});
  t.after(()=>{if(storageDescriptor)Object.defineProperty(globalThis,'localStorage',storageDescriptor);else delete globalThis.localStorage;});
  const NativeRequest=globalThis.Request;
  globalThis.Request=class extends NativeRequest{
    constructor(input,options){super(typeof input==='string'&&input.startsWith('/')?'http://stock-test.local'+input:input,options);}
  };
  t.after(()=>{globalThis.Request=NativeRequest;});
  t.mock.method(globalThis,'fetch',async()=>new Response(JSON.stringify({id:50,success:true}),{status:200,headers:{'Content-Type':'application/json'}}));
  const bundle=await build({entryPoints:[fileURLToPath(new URL('./bonsApi.ts',import.meta.url))],bundle:true,write:false,platform:'node',format:'esm',target:'node22'});
  const {bonsApi:api}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
  let searches=0,details=0;
  api.injectEndpoints({endpoints:builder=>({
    testStock:builder.query({queryFn:async()=>({data:++searches}),providesTags:['Product'],keepUnusedDataFor:0}),
    testProduct:builder.query({queryFn:async()=>({data:++details}),providesTags:[{type:'Product',id:8144}],keepUnusedDataFor:0}),
  })});
  const store=configureStore({reducer:{[api.reducerPath]:api.reducer},middleware:getDefault=>getDefault().concat(api.middleware)});
  t.after(()=>store.dispatch(api.util.resetApiState()));
  await Promise.all([store.dispatch(api.endpoints.testStock.initiate()).unwrap(),store.dispatch(api.endpoints.testProduct.initiate()).unwrap()]);
  for(const type of ['Commande','Sortie','Comptant','Avoir','AvoirFournisseur','AvoirComptant']){
    for(const [operation,arg] of [
      ['createBon',{type,items:[]}],['updateBon',{id:50,type,items:[]}],
      ['updateBonStatus',{id:50,type,statut:'Annulé'}],['deleteBon',{id:50,type}],
    ]){
      const before={searches,details};
      await store.dispatch(api.endpoints[operation].initiate(arg)).unwrap();
      await new Promise(resolve=>setImmediate(resolve));
      assert.ok(searches>before.searches,`${type}/${operation}: general stock cache stays stale`);
      assert.ok(details>before.details,`${type}/${operation}: product detail stays stale`);
    }
  }
});
