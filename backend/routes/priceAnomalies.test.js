import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createPriceAnomaliesRouter } from './priceAnomalies.js';

test('price alerts enforce internal-price permission before querying and paginate filtered rows',async()=>{
  let queries=0;
  const db={query:async(sql)=>{
    queries++;
    if(sql.includes('FROM products p WHERE'))return [[{id:1,designation:'Écrou',prix_achat:0,cout_revient:0,prix_gros:0,prix_vente:10,prix_vente_2:0},{id:2,designation:'Vis',prix_achat:10,cout_revient:11,prix_gros:0,prix_vente:12,prix_vente_2:0}]];
    return [[]];
  }};
  const app=express();app.use((req,_res,next)=>{req.user=req.headers['x-allowed']==='1'?{role:'PDG'}:{role:'Employé'};next();});app.use('/alerts',createPriceAnomaliesRouter(db));
  const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
  const base='http://127.0.0.1:'+server.address().port;
  try {
    assert.equal((await fetch(base+'/alerts')).status,403);assert.equal(queries,0);
    assert.equal((await fetch(base+'/alerts?reason=bogus',{headers:{'x-allowed':'1'}})).status,400);assert.equal(queries,0);
    const response=await fetch(base+'/alerts?reason=wholesale_zero&limit=1&page=2',{headers:{'x-allowed':'1'}});
    assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');
    const result=await response.json();assert.equal(result.meta.total,2);assert.equal(result.data.length,1);assert.equal(result.data[0].product_id,2);assert.equal(result.summary.total,2);
    const search=await(await fetch(base+'/alerts?q=ecrou',{headers:{'x-allowed':'1'}})).json();assert.equal(search.meta.total,1);assert.equal(search.data[0].product_id,1);
  }finally{await new Promise(resolve=>server.close(resolve));}
});
