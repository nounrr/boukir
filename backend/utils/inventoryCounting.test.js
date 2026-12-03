import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { parseCountCin,parseCountName,parseCountQuantity,parseCountEntry,hashCountToken,validCountToken,appendCountEntry,buildCountSearch,groupCountSummary,createCountSession,countBaseQuantity,loadCountUnits,changePublicCountEntry } from './inventoryCounting.js';
import { createInventoryCountRouters } from '../routes/inventoryCounting.js';

const token='a'.repeat(43), session={id:1,title:'Comptage test',token_hash:hashCountToken(token),is_closed:0};
const body=(patch={})=>({name:'Ali Test',product_id:7,variant_id:null,quantity:'2.5',request_key:'request-key-000001',...patch});
function fixture() {
 let entries=[],nextId=1,closed=false,currentHash=session.token_hash,rollback=0;
 const query=async(sql,params=[])=>{
  if(sql.startsWith('CREATE'))return [[]];
  if(sql.includes('information_schema.COLUMNS'))return [['unit_id','unit_name','unit_quantity','unit_factor'].map(name=>({name}))];
  if(sql.includes('FROM product_units WHERE id = ? AND product_id'))return [Number(params[0])===40&&Number(params[1])===7?[{id:40,unit_name:'Boîte de 12',conversion_factor:'12.0000'}]:[]];
  if(sql.includes('FROM products WHERE id = ? AND COALESCE(is_deleted'))return [Number(params[0])===7?[{id:7,base_unit:'pièce'}]:[]];
  if(sql.includes('FROM product_units') && sql.includes('ORDER BY conversion_factor'))return [Number(params[0])===7?[{id:40,unit_name:'Boîte de 12',conversion_factor:'12.0000'}]:[]];
  if(sql.includes('FROM inventory_count_sessions WHERE token_hash'))return [params[0]===currentHash?[{...session,is_closed:closed?1:0}]:[]];
  if(sql.includes('FROM inventory_count_sessions WHERE id = ? AND token_hash'))return [params[1]===currentHash?[{id:1,is_closed:closed?1:0}]:[]];
  if(sql.includes('FROM inventory_count_entries WHERE session_id = ? AND request_key'))return [entries.filter(row=>row.request_key===params[1])];
  if(sql.includes('FROM inventory_count_entries WHERE session_id = ? AND participant_key = ?')) return [entries.filter(row => row.session_id === params[0] && row.participant_key === params[1]).slice().reverse().map(row => ({ id: row.id, entity_key: row.entity_key, product_id: row.product_id, variant_id: row.variant_id, quantity: row.quantity, reference: row.reference, designation: row.product_label, variant_name: row.variant_label, name: row.participant_name }))];
  if(sql.includes('FROM inventory_count_entries WHERE session_id = ? AND id = ? AND participant_key')) return [entries.filter(row => row.session_id === params[0] && row.id === params[1] && row.participant_key === params[2])];
  if(sql.startsWith('UPDATE inventory_count_entries SET quantity')) { const row = entries.find(row => row.id === params[2] && row.session_id === params[3] && row.participant_key === params[4]); if(row){row.quantity=params[0];row.unit_quantity=params[1];}return [{affectedRows:row?1:0}]; }
  if(sql.startsWith('DELETE FROM inventory_count_entries')) { const index=entries.findIndex(row=>row.id===params[0] && row.session_id===params[1] && row.participant_key===params[2]); if(index>=0)entries.splice(index,1);return [{affectedRows:index>=0?1:0}]; }
  if(sql.includes('FROM products p WHERE p.id'))return [Number(params[0])===7?[{product_id:7,variant_id:null,designation:'Produit',reference:'P7'}]:[]];
  if(sql.includes('FROM product_variants pv JOIN products'))return [Number(params[0])===7&&Number(params[1])===3?[{product_id:7,variant_id:3,designation:'Produit',variant_name:'Rouge',reference:'V3'}]:[]];
  if(sql.startsWith('INSERT INTO inventory_count_entries')){
   const row={id:nextId++,session_id:params[0],product_id:params[1],variant_id:params[2],entity_key:params[3],participant_name:params[4],participant_key:params[5],quantity:params[6],product_label:params[7],variant_label:params[8],reference:params[9],request_key:params[10],unit_id:params[11]??null,unit_name:params[12]??null,unit_quantity:params[13]??null,unit_factor:params[14]??null};entries.push(row);return [{insertId:row.id}];
  }
  if(sql.includes('LEFT JOIN inventory_count_entries')&&sql.includes('WHERE s.id'))return [[{...session,is_closed:closed?1:0}]];
  if(sql.includes('LEFT JOIN inventory_count_entries'))return [[{...session,entry_count:entries.length,item_count:new Set(entries.map(row=>row.entity_key)).size,participant_count:new Set(entries.map(row=>row.participant_key)).size,total_quantity:entries.reduce((sum,row)=>sum+Number(row.quantity),0)}]];
  if(sql.startsWith('UPDATE inventory_count_sessions SET token_hash')){currentHash=params[0];return [{affectedRows:1}];}
  if(sql.startsWith('UPDATE inventory_count_sessions SET is_closed')){closed=Boolean(params[0]);return [{affectedRows:1}];}
  throw new Error('Unexpected fixture SQL: '+sql);
 };
 const conn={query,beginTransaction:async()=>{},commit:async()=>{},rollback:async()=>{rollback++;},release(){}};
 return {db:{query,getConnection:async()=>conn},entries,close:()=>{closed=true;},get rollback(){return rollback;}};
}
test('names and quantities are bounded, normalized and accept a zero count',()=>{
 assert.equal(parseCountName('  Ali   Test ').key,parseCountName('ali test').key);
 assert.equal(parseCountQuantity('0'),'0.000');assert.equal(parseCountQuantity('1,125'),'1.125');assert.equal(parseCountQuantity(2),'2.000');
 for(const value of ['-1','1.0001','1000000000','1e3','NaN',{},null])assert.throws(()=>parseCountQuantity(value));
 for(const value of ['', 'a', 'x'.repeat(101), 'Ali\nTest',{}])assert.throws(()=>parseCountName(value));
 assert.throws(()=>parseCountEntry(body({variant_id:0})));assert.throws(()=>parseCountEntry(body({product_id:true})));assert.throws(()=>parseCountEntry(body({request_key:'short'})));
 assert.equal(validCountToken(token),true);assert.equal(validCountToken('../bad'),false);
});
test('every intentional count is additive, while retries return the original entry',async()=>{
 const f=fixture();
 const first=await appendCountEntry(f.db,session,body());
 const retry=await appendCountEntry(f.db,session,body());
 assert.equal(retry.id,first.id);assert.equal(retry.replayed,true);assert.equal(f.entries.length,1);
 await appendCountEntry(f.db,session,body({quantity:'1',request_key:'request-key-000002'}));
 await appendCountEntry(f.db,session,body({name:'Sara Test',quantity:'3',request_key:'request-key-000003'}));
 await appendCountEntry(f.db,session,body({variant_id:3,quantity:'0',request_key:'request-key-000004'}));
 assert.equal(f.entries.length,4);assert.equal(f.entries[0].entity_key,f.entries[1].entity_key);assert.notEqual(f.entries[0].entity_key,f.entries[3].entity_key);
 assert.equal(f.entries.reduce((sum,row)=>sum+Number(row.quantity),0),6.5);
 await assert.rejects(appendCountEntry(f.db,session,body({quantity:'9'})),error=>error.status===409);
});
test('closed sessions, cross-product variants and removed products cannot receive new counts',async()=>{
 const f=fixture();await assert.rejects(appendCountEntry(f.db,session,body({product_id:8})),error=>error.status===404);
 await assert.rejects(appendCountEntry(f.db,session,body({variant_id:99})),error=>error.status===404);
 f.close();await assert.rejects(appendCountEntry(f.db,session,body()),error=>error.status===410);
 assert.equal(f.entries.length,0);assert.equal(f.rollback,3);
});
test('search includes products and variants without public stock, pricing or publication filters',()=>{
 const {union,params}=buildCountSearch('sika 20%');assert.match(union,/UNION ALL/);assert.match(union,/pv.variant_name/);assert.deepEqual(params,['%sika%','%20=%%','%sika%','%20=%%']);
 assert.doesNotMatch(union,/prix|stock_quantity|quantite|ecom_published|en_validation/);
 assert.throws(()=>buildCountSearch('x'.repeat(121)));
});
test('summary retains variant separation, same-name totals, decimals and zero quantities',()=>{
 const rows=[{entity_key:'p:7',product_id:7,variant_id:null,designation:'Produit',reference:'P7',name:'Ali',quantity:'3.500',entry_count:2},{entity_key:'p:7',product_id:7,variant_id:null,designation:'Produit',reference:'P7',name:'Sara',quantity:'3.000',entry_count:1},{entity_key:'p:7:v:3',product_id:7,variant_id:3,designation:'Produit',variant_name:'Rouge',reference:'V3',name:'Ali',quantity:'0.000',entry_count:1}];
 const items=groupCountSummary(rows);assert.equal(items.length,2);assert.equal(items[0].quantity,6.5);assert.equal(items[0].participants.length,2);assert.equal(items[1].quantity,0);assert.equal(items[1].entry_count,1);
});
test('new session returns a special link while storing only its hash',async()=>{
 let saved;
 const db={query:async(sql,params)=>{
  if(sql.startsWith('INSERT')){saved=params;return [{insertId:2}];}
  return [[{id:2,title:'Inventaire',is_closed:0}]];
 }};
 const result=await createCountSession(db,'Inventaire',1);const raw=result.url.split('/').at(-1);
 assert.ok(validCountToken(raw));assert.equal(saved[1],hashCountToken(raw));assert.notEqual(saved[1],raw);assert.match(result.url,/^https:\/\/boukirdiamond\.com\/fr\/comptage\//);
});
test('HTTP special link bypasses login only for bounded public counting, staff management is protected',async t=>{
 const f=fixture(),{publicRouter,adminRouter}=createInventoryCountRouters(f.db);
 const app=express();app.use(express.json());app.use('/public',publicRouter);
 app.use((req,_res,next)=>{if(req.headers['x-test-role'])req.user={id:1,role:req.headers['x-test-role'],_currentUserValidated:true};next();});app.use('/admin',adminRouter);
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));const url=`http://127.0.0.1:${server.address().port}`;
 assert.equal((await fetch(`${url}/public/unknown`)).status,404);
 const meta=await fetch(`${url}/public/${token}`);assert.equal(meta.status,200);assert.match(meta.headers.get('Cache-Control'),/no-store/);assert.deepEqual(await meta.json(),{session:{id:1,title:'Comptage test'}});
 const submit=()=>fetch(`${url}/public/${token}/entries`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body())});
 assert.equal((await submit()).status,201);assert.equal((await submit()).status,200);assert.equal(f.entries.length,1);
 assert.equal((await fetch(`${url}/admin/sessions`)).status,401);
 const rotate=role=>fetch(`${url}/admin/sessions/1/link`,{method:'POST',headers:{'x-test-role':role}});
 assert.equal((await rotate('Employé')).status,403);
 assert.equal((await rotate('ManagerPlus')).status,200);
 assert.equal((await fetch(`${url}/public/${token}`)).status,404);
});

test('final report exports every counted entity regardless of search/page and respects price access', async t => {
 const rows = Array.from({ length: 62 }, (_, i) => ({ entity_key: `p:${i+1}`, product_id: i+1, variant_id: null,
  designation: `Produit ${i+1}`, reference: String(i+1), name: 'Ali', quantity: '12.500', entry_count: 3 }));
 rows.push({ ...rows[0], name: 'Sara', quantity: '1.250', entry_count: 1 });
 let priceQueries = 0;
 const db = { query: async (sql) => {
  if (sql.startsWith('CREATE')) return [[]];
  if (sql.includes('information_schema.COLUMNS')) return [['unit_id','unit_name','unit_quantity','unit_factor'].map(name=>({name}))];
  if (sql.includes('LEFT JOIN inventory_count_entries')) return [[{ id: 5, title: 'Comptage complet', is_closed: 0 }]];
  if (sql.includes('SUM(quantity) AS quantity')) { assert.doesNotMatch(sql, /LIMIT|LIKE/); return [rows]; }
  if (sql.includes('SELECT DISTINCT entity_key')) {
   if (sql.includes('product_snapshot')) priceQueries++;
   return [rows.map(row => ({ entity_key: row.entity_key, image_url: '/uploads/test.jpg', base_unit: 'u',
    prix_achat: '0.000000', prix_achat_source: 'snapshot', prix_achat_source_id: 99 }))];
  }
  throw new Error('Unexpected SQL: '+sql);
 } };
 const { adminRouter } = createInventoryCountRouters(db), app=express();
 app.use((req,_res,next)=>{req.user={id:1,role:req.headers['x-role'],_currentUserValidated:true};next();});
 app.use('/admin',adminRouter);
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
 t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
 const url=`http://127.0.0.1:${server.address().port}/admin/sessions/5/final?q=missing&page=2`;
 const privileged=await fetch(url,{headers:{'x-role':'PDG'}}); assert.equal(privileged.status,200);
 const body=await privileged.json();assert.equal(body.items.length,62);assert.equal(body.items[0].quantity,13.75);assert.equal(body.items[0].participants.length,2);assert.equal(body.items[0].entry_count,4);
 assert.equal(body.items[0].prix_achat,0);assert.equal(body.items[0].image_url,'/uploads/test.jpg');
 const readonly=await (await fetch(url,{headers:{'x-role':'Employé'}})).json();
 assert.equal(readonly.items.length,62);assert.equal('prix_achat' in readonly.items[0],false);assert.equal(priceQueries,1);
});

test('CIN normalizes identity independently of name, and rejects malformed identities', () => {
 assert.equal(parseCountCin(' ab12345 ').key, parseCountCin('AB12345').key);
 assert.notEqual(parseCountCin('AB12345').key, parseCountCin('AB12346').key);
 assert.equal(parseCountEntry(body({ cin: 'AB12345' })).participant.key, parseCountEntry(body({ cin: 'ab12345', name: 'Autre nom' })).participant.key);
 for(const cin of ['', null, {}, 'A', 'AB 123', 'AB/123', 'X'.repeat(21)]) assert.throws(() => parseCountCin(cin));
});

test('returning by CIN restores full personal history, edits/deletes only owned entries and updates totals', async t => {
 const f=fixture(), {publicRouter, adminRouter}=createInventoryCountRouters(f.db), app=express();
 app.use(express.json());app.use('/public',publicRouter);
 app.use((req,_res,next)=>{ req.user={id:1,role:'PDG',_currentUserValidated:true};next(); });app.use('/admin',adminRouter);
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
 t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
 const base=`http://127.0.0.1:${server.address().port}`;
 const send=(path,method,body)=>fetch(`${base}/public/${token}${path}`,{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 const first=await (await send('/entries','POST',body({cin:'AB12345'}))).json();
 await send('/entries','POST',body({cin:'AB12345',quantity:'1.25',variant_id:3,request_key:'request-key-second'}));
 const other=await (await send('/entries','POST',body({cin:'CD98765',request_key:'request-key-other'}))).json();
 let history=await (await send('/history','POST',{cin:' ab12345 '})).json();
 assert.equal(history.entries.length,2);assert.ok(history.entries.every(row=>row.name==='Ali Test'));
 assert.ok(history.entries.every(row=>!('participant_key' in row))); // no identity hashes in public responses
 assert.equal((await send(`/entries/${other.id}`,'PATCH',{cin:'AB12345',quantity:'9'})).status,404);
 assert.equal((await send(`/entries/${other.id}`,'DELETE',{cin:'AB12345'})).status,404);
 assert.equal((await send(`/entries/${first.id}`,'PATCH',{cin:'AB12345',quantity:'-1'})).status,400);
 const edited=await send(`/entries/${first.id}`,'PATCH',{cin:'AB12345',quantity:'0'});assert.equal(edited.status,200);
 history=await (await send('/history','POST',{cin:'AB12345'})).json();assert.equal(history.entries.find(row=>row.id===first.id).quantity,0);
 assert.equal((await send(`/entries/${first.id}`,'DELETE',{cin:'AB12345'})).status,200);
 history=await (await send('/history','POST',{cin:'AB12345'})).json();assert.equal(history.entries.length,1);
 const stats=await (await fetch(`${base}/admin/sessions`)).json();assert.equal(stats.sessions[0].total_quantity,3.75);assert.equal(stats.sessions[0].entry_count,2);
 f.close();
 assert.equal((await send(`/entries/${other.id}`,'DELETE',{cin:'CD98765'})).status,410);
});

test('a count typed in a box or a pack is converted to the base unit and keeps what was typed',async()=>{
 const f=fixture();
 assert.deepEqual(await loadCountUnits(f.db,7),{base_unit:'pièce',units:[{id:null,name:'pièce',factor:1},{id:40,name:'Boîte de 12',factor:12}]});
 const boxes=await appendCountEntry(f.db,session,body({quantity:'3',unit_id:40,request_key:'request-key-unit-01'}));
 assert.equal(boxes.quantity,36);assert.equal(boxes.unit_name,'Boîte de 12');assert.equal(boxes.unit_quantity,3);
 assert.equal(f.entries[0].quantity,'36.000');assert.equal(f.entries[0].unit_quantity,'3.000');assert.equal(f.entries[0].unit_factor,12);
 const retry=await appendCountEntry(f.db,session,body({quantity:'3',unit_id:40,request_key:'request-key-unit-01'}));
 assert.equal(retry.replayed,true);assert.equal(f.entries.length,1);
 await assert.rejects(appendCountEntry(f.db,session,body({quantity:'3',request_key:'request-key-unit-01'})),error=>error.status===409);
 await assert.rejects(appendCountEntry(f.db,session,body({quantity:'3',unit_id:41,request_key:'request-key-unit-02'})),error=>error.status===404);
 const pieces=await appendCountEntry(f.db,session,body({quantity:'5',request_key:'request-key-unit-03'}));
 assert.equal(pieces.quantity,5);assert.equal(pieces.unit_name,null);
 assert.equal(countBaseQuantity('2.5',12),'30.000');assert.equal(countBaseQuantity('0.333',3),'0.999');
});

test('count units are the product base unit and its own units, each offered once', async () => {
 const queries=[];
 const db={async query(sql,params){queries.push({sql,params});
  if(sql.includes('FROM products'))return [[{id:5476,base_unit:'u'}]];
  return [[{id:15,unit_name:'pakiya 200PCS',conversion_factor:'200.0000'},{id:16,unit_name:' Pakiya 200pcs',conversion_factor:'200.0000'},{id:17,unit_name:'U',conversion_factor:'1.0000'}]];
 }};
 assert.deepEqual(await loadCountUnits(db,5476),{base_unit:'u',units:[{id:null,name:'u',factor:1},{id:15,name:'pakiya 200PCS',factor:200}]});
 assert.ok(queries.every(({params})=>params[0]===5476),'only the chosen product is read');
});
