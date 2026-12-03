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

test('a correction needs internal prices, and cost or wholesale prices need the purchase-history permission',async()=>{
  const writes=[];
  const connection={beginTransaction:async()=>{},commit:async()=>{},rollback:async()=>{},release:()=>{},
    query:async(sql,params)=>{if(sql.startsWith('UPDATE'))writes.push({sql,params});return sql.includes('SELECT p.id FROM products')?[[{id:6}]]:[[]];}};
  const db={getConnection:async()=>connection,query:async(sql)=>{
    if(sql.startsWith('SHOW COLUMNS'))return [[{Field:'acces_modif_prix_historique_achat'}]];
    if(sql.includes('FROM employees'))return [[{role:'Employé',acces_prix_internes:1,acces_modif_prix_historique_achat:0}]];
    return [[]];
  }};
  const users={none:{role:'Employé',id:4},internal:{role:'Employé',id:5,acces_prix_internes:1},pdg:{role:'PDG',id:1}};
  const app=express();app.use(express.json());app.use((req,_res,next)=>{req.user=users[req.headers['x-user']];next();});app.use('/alerts',createPriceAnomaliesRouter(db));
  const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
  const base='http://127.0.0.1:'+server.address().port;
  const patch=(user,body,id=6)=>fetch(`${base}/alerts/${id}`,{method:'PATCH',headers:{'content-type':'application/json','x-user':user},body:JSON.stringify(body)});
  try {
    assert.equal((await patch('none',{prices:{prix_vente:25}})).status,403);
    assert.equal((await patch('internal',{prices:{prix_gros:25}})).status,403);
    assert.equal((await patch('internal',{prices:{prix_vente:-2}})).status,400);
    assert.equal((await patch('internal',{prices:{prix_vente:25}},'abc')).status,400);
    assert.equal(writes.length,0);
    const sale=await patch('internal',{variant_id:null,prices:{prix_vente:25}});
    assert.equal(sale.status,200);assert.deepEqual(await sale.json(),{fixed:true,row:null});
    const cost=await patch('pdg',{prices:{cout_revient:21,prix_gros:23}});
    assert.equal(cost.status,200);
    assert.ok(writes.some(({sql})=>/cout_revient=\?.*prix_gros=\?/.test(sql)));
  }finally{await new Promise(resolve=>server.close(resolve));}
});
