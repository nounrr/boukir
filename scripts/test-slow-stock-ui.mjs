import {createServer} from 'vite';
import {MemoryRouter} from 'react-router-dom';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {Provider} from 'react-redux';
import {configureStore} from '@reduxjs/toolkit';
import assert from 'node:assert/strict';
globalThis.localStorage={getItem:()=>null,setItem(){},removeItem(){}};
const vite=await createServer({optimizeDeps:{noDiscovery:true,include:[]},server:{middlewareMode:true},appType:'custom'});
try {
 const {api}=await vite.ssrLoadModule('/src/store/api/apiSlice.ts');
 await vite.ssrLoadModule('/src/store/api/slowMovingStockApi.ts');
 const {default:Page}=await vite.ssrLoadModule('/src/pages/SlowMovingStockPage.tsx');
 const store=configureStore({reducer:{auth:()=>({user:{id:1,role:'PDG'},token:'fixture',isAuthenticated:true}),[api.reducerPath]:api.reducer},middleware:get=>get().concat(api.middleware)});
 await store.dispatch(api.util.upsertQueryData('getSlowMovingStock',{page:1,limit:20,q:undefined},{
  data:[{product_id:1,variant_id:null,product_reference:'1',designation:'FixtureStockAncien',stock_current:3,purchase_price:10,stock_purchase_value:30,sold_quantity:0,last_stock_at:'2026-01-01 09:00:00',base_unit:'pièce'}],
  settings:{lookbackMonths:4,salesThreshold:3,periodStart:'2026-07-20'},
  summary:{skuCount:25,productCount:25,totalStock:120,totalPurchaseValue:9876.5,zeroSalesCount:25},
  meta:{page:1,limit:20,total:25,totalPages:2}
 }));
 const markup=renderToStaticMarkup(React.createElement(Provider,{store},React.createElement(MemoryRouter,null,React.createElement(Page))));
 for(const label of ['FixtureStockAncien','Prix d’achat minimum','Prix d’achat maximum','au moins X mois','Dernier achat</th>','toutes les pages','9876','30,00']) {
  const normalized=markup.replace(/[\s\u202f\u00a0]/g,'');
  assert.ok(normalized.includes(label.replace(/\s/g,'')),label);
 }
 store.dispatch(api.util.resetApiState());
 console.log('SLOW_STOCK_UI_OK: price/date filters, line value and all-page summary render');
}finally{await vite.close();}
