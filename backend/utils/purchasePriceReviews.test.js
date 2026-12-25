import { ensurePriceAuthorizationSchema } from './bonExceptionAuthorization.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {validateReviewPrices,validateReviewSelection,sameCatalogPrices,decidePurchasePriceReviews,reviewPurchaseIsCurrent,automaticIncreasePrices} from './purchasePriceReviews.js';
import {purchaseReviewAccess} from '../routes/purchasePriceReviews.js';
import {backfillPurchaseReviewMonth,purchaseReviewMonthBounds} from './purchasePriceReviewBackfill.js';
import {loadPreviousReviewReference} from './purchasePriceReviews.js';

test('monthly import is bounded by document dates, including year rollover',()=>{
 assert.deepEqual(purchaseReviewMonthBounds('2026-11'),{start:'2026-11-01',end:'2026-12-01'});
 assert.deepEqual(purchaseReviewMonthBounds('2026-12'),{start:'2026-12-01',end:'2027-01-01'});
 for(const month of ['2026-00','2026-13','2026-1','2026-11-01','anything']) assert.throws(()=>purchaseReviewMonthBounds(month));
});

test('review 341 remains applicable after a repeat purchase at the same PA, but never after a different PA or a changed source',()=>{
 const review={bon_commande_id:5870,purchase_price:260};
 const lots=[{bon_commande_id:5878,prix_achat:260},{bon_commande_id:5870,prix_achat:260}];
 assert.equal(reviewPurchaseIsCurrent(review,lots),true);
 for(const price of [255,265])assert.equal(reviewPurchaseIsCurrent(review,[{...lots[0],prix_achat:price},lots[1]]),false);
 assert.equal(reviewPurchaseIsCurrent(review,[lots[0],{...lots[1],prix_achat:261}]),false);
 assert.equal(reviewPurchaseIsCurrent(review,[lots[0]]),false);
 assert.equal(reviewPurchaseIsCurrent(review,[]),false);
});

test('manual prices preserve zeros and reject blanks, nonfinite, negative or overflowing values',()=>{
 const p={sale_price:150,sale_price_2:140,cost_price:105,wholesale_price:120};
 assert.equal(validateReviewPrices(p,100).sale_percentage,50);
 assert.equal(validateReviewPrices({...p,sale_price_2:0},100).sale_price_2,0);
 for(const invalid of ['',null,false,[],NaN,Infinity,-1,1e12]) assert.throws(()=>validateReviewPrices({...p,cost_price:invalid},100));
 assert.throws(()=>validateReviewPrices({...p,sale_price:2000},100),/pourcentage/);
 assert.throws(()=>validateReviewSelection([{id:1,revision:1},{id:1,revision:1}]));
 assert.throws(()=>validateReviewSelection([]));
 assert.equal(sameCatalogPrices({prix_achat:0},{prix_achat:null}),false);
});

test('an automatic increase adds the purchase percentage and never lowers a catalogue price',()=>{
 const increase={purchase_price:120,sale_price:180,sale_price_2:0,cost_price:126,wholesale_price:138,cost_percentage:5};
 assert.deepEqual(automaticIncreasePrices(increase,{prix_vente:150,prix_vente_2:0,prix_gros:115}),{sale_price:180,sale_price_2:0,cost_price:126,wholesale_price:138});
 assert.deepEqual(automaticIncreasePrices(increase,{prix_vente:200,prix_vente_2:170,prix_gros:140}),{sale_price:200,sale_price_2:170,cost_price:126,wholesale_price:140});
 assert.equal(automaticIncreasePrices({...increase,cost_price:0,cost_percentage:0},{}).cost_price,122.4);
});

test('purchase reviews do not bypass internal-price or employee validation restrictions',()=>{
 assert.deepEqual(purchaseReviewAccess({role:'PDG'}),{allowed:true,can_validate:true});
 assert.deepEqual(purchaseReviewAccess({role:'Manager',acces_prix_internes:1}),{allowed:true,can_validate:false});
 assert.deepEqual(purchaseReviewAccess({role:'ManagerPlus',cin:'K601598',acces_prix_internes:1,acces_correction_prix_vente:1}),{allowed:true,can_validate:false});
 assert.deepEqual(purchaseReviewAccess({role:'ManagerPlus',acces_prix_internes:0,acces_correction_prix_vente:1}),{allowed:false,can_validate:false});
});

test('changed catalogue can be deliberately acknowledged without bypassing revision or newer purchase checks', async()=>{
 const original={prix_achat:60,prix_vente:0,prix_vente_2:0,cout_revient:0,prix_gros:0};
 const current={...original,prix_vente:115};
 const row={id:342,revision:1,status:'pending',product_id:7735,variant_id:null,variant_key:0,bon_commande_id:5815,purchase_price:90,catalog_prices:JSON.stringify(original)};
 const writes=[];
 let newer=false;
 const db={async query(sql,params){
   if(sql.startsWith('SELECT DISTINCT')) return [[{bon_commande_id:5815}]];
   if(sql.startsWith('SELECT id FROM bons')) return [[{id:5815}]];
   if(sql.startsWith('SELECT * FROM purchase_price_reviews')) return [[row]];
   if(sql.startsWith('SELECT statut')) return [[{statut:'Validé'}]];
   if(sql.startsWith('SELECT * FROM products')) return [[{id:7735,...current}]];
   if(sql.startsWith('SELECT id, COALESCE(date_creation')) return [[{id:5815,bon_date:'2026-11-01'}]];
   if(sql.startsWith('SELECT ps.id,ps.prix_achat FROM product_snapshot ps')) return [[{id:1,prix_achat:90}]];
   if(sql.startsWith('SELECT ps.id, ps.prix_achat, ps.bon_commande_id')) return [newer?[{id:2,prix_achat:95,bon_commande_id:5816}]:[]];
   if(sql.startsWith('UPDATE')) {writes.push({sql,params});return [{affectedRows:1}];}
   throw new Error(sql);
 }};
 await assert.rejects(decidePurchasePriceReviews(db,[{id:342,revision:1,catalog_prices:{...current},prices:{sale_price:120,sale_price_2:110,cost_price:92,wholesale_price:91}}],1,true),{code:'REVIEW_PRICE_BELOW_COST'});
 assert.equal(writes.length,0);
 const item={id:342,revision:1,prices:{sale_price:120,sale_price_2:110,cost_price:92,wholesale_price:105}};
 await assert.rejects(decidePurchasePriceReviews(db,[item],1,true),error=>error.code==='CATALOG_PRICE_CONFLICT' && error.review_id===342 && error.current_catalog_prices.prix_vente===115);
 assert.equal(writes.length,0);
 const acknowledged={...item,catalog_prices:{...current}};
 current.prix_vente=116;
 await assert.rejects(decidePurchasePriceReviews(db,[acknowledged],1,true),{code:'CATALOG_PRICE_CONFLICT'});
 current.prix_vente=115;
 newer=true;
 await assert.rejects(decidePurchasePriceReviews(db,[acknowledged],1,true),{code:'PURCHASE_REVIEW_CONFLICT'});
 newer=false;
 await assert.rejects(decidePurchasePriceReviews(db,[{...acknowledged,revision:2}],1,true),{code:'PURCHASE_REVIEW_CONFLICT'});
 assert.equal(writes.length,0);
 assert.equal(await decidePurchasePriceReviews(db,[acknowledged],1,true),1);
 assert.deepEqual(writes[0].params.slice(0,5),[90,120,110,92,105]);
 assert.match(writes[1].sql,/WHERE bon_commande_id=\?/);
 assert.deepEqual(writes[1].params.slice(-3),[5815,7735,null]);
 writes.length=0;
 const hiddenGrossCatalog={...current};delete hiddenGrossCatalog.prix_gros;
 const limited={...acknowledged,catalog_prices:hiddenGrossCatalog,prices:{sale_price:121,sale_price_2:111,cost_price:93,wholesale_price:1}};
 assert.equal(await decidePurchasePriceReviews(db,[limited],2,true,{allowWholesaleEdit:false}),1);
 assert.doesNotMatch(writes[0].sql,/prix_gros=/);
 assert.doesNotMatch(writes[1].sql,/prix_gros=/);
 assert.deepEqual(writes[0].params.slice(0,6),[90,121,111,93,34.44,3.33]);

});

test('real SQL and HTTP purchase lifecycle: validation raises the prices, then each increase is checked once', {skip:process.env.RUN_DB_TESTS!=='1'}, async()=>{
 const {default:pool}=await import('../db/pool.js');
 const {ensurePurchasePriceReviewSchema}=await import('../db/ensurePurchasePriceReviewSchema.js');
 const {ensureSalePrice3Schema}=await import('../db/ensureSalePrice3Schema.js');
 const {default:express}=await import('express');
 const {default:reviewRouter}=await import('../routes/purchasePriceReviews.js');
 const connection=await pool.getConnection();
 const [[{originalDb}]]=await connection.query('SELECT DATABASE() originalDb');
 const fixtureDb='boukir_review_test_'+Date.now();
 assert.match(fixtureDb,/^boukir_review_test_\d+$/);
 const saved={query:pool.query,execute:pool.execute,getConnection:pool.getConnection};
 let server;
 try {
  await connection.query('CREATE DATABASE `'+fixtureDb+'`');
  const tables=['products','product_variants','product_units','product_snapshot','bons_commande','commande_items','contacts','vehicules','livraisons','employees',
   'sortie_items','comptant_items','ecommerce_order_items','ecommerce_order_item_snapshot_allocations','avoir_client_items','avoir_comptant_items','avoir_fournisseur_items','avoir_ecommerce_items',
   'inventory_count_stock_baselines','inventory_count_stock_runs','bon_free_lines','employee_bon_authorization_events'];
  for(const table of tables) await connection.query(`CREATE TABLE \`${fixtureDb}\`.\`${table}\` LIKE \`${originalDb}\`.\`${table}\``);
  await connection.query('USE `'+fixtureDb+'`');
  await ensurePurchasePriceReviewSchema(connection);await ensureSalePrice3Schema(connection);await ensurePriceAuthorizationSchema(connection);
  pool.query=connection.query.bind(connection);pool.execute=connection.execute.bind(connection);
  pool.getConnection=async()=>({query:connection.query.bind(connection),execute:connection.execute.bind(connection),beginTransaction:connection.beginTransaction.bind(connection),commit:connection.commit.bind(connection),rollback:connection.rollback.bind(connection),release(){}});
  const {default:commandesRouter}=await import('../routes/commandes.js');
  // Route-level harness: authentication is supplied as already validated by the app.
  const app=express();app.use(express.json());
  app.use((req,res,next)=>{req.user={_currentUserValidated:true,id:1,role:req.headers['x-role']||'PDG',cin:req.headers['x-cin']||'',acces_prix_internes:1,acces_correction_prix_vente:1};next();});
  app.use('/commandes',commandesRouter);app.use('/reviews',reviewRouter);
  app.use((error,req,res,next)=>res.status(500).json({message:error.message}));
  server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
  const base='http://127.0.0.1:'+server.address().port;
  const call=async(path,method='GET',body,headers={})=>{
   const res=await fetch(base+path,{method,headers:{'Content-Type':'application/json',...headers},body:body===undefined?undefined:JSON.stringify(body)});
   const data=await res.json();return {status:res.status,data};
  };
  const ok=async(path,method,body,headers)=>{const r=await call(path,method,body,headers);assert.ok(r.status<300,JSON.stringify(r));return r.data;};
  await connection.query("INSERT INTO products (id,designation,prix_achat,prix_vente,prix_vente_2,cout_revient,prix_gros,cout_revient_pourcentage,prix_gros_pourcentage,prix_vente_pourcentage) VALUES (1,'Fixture',100,150,140,105,120,5,20,50),(2,'Parent',999,999,999,999,999,0,0,0)");
  await connection.query("INSERT INTO product_variants (id,product_id,variant_name,reference,prix_achat,prix_vente,prix_vente_2,cout_revient,prix_gros,stock_quantity) VALUES (7,2,'Fixture variant','V7',2,3,2.8,2.1,2.4,0)");
  await connection.query("INSERT INTO product_units (id,product_id,unit_name,conversion_factor,is_default) VALUES (9,2,'Pack',50,0)");
  const payload=(price=120,status='En attente',product=1,variant=null,unit=null)=>({date_creation:'2026-11-19',montant_total:price,statut:status,created_by:1,items:[{product_id:product,variant_id:variant,unit_id:unit,quantite:1,prix_unitaire:price,total:price}]});
  const prices=async(id=1)=>{const [[r]]=await connection.query('SELECT prix_achat,prix_vente,prix_vente_2,cout_revient,prix_gros,prix_vente_3 FROM products WHERE id=?',[id]);return Object.fromEntries(Object.entries(r).map(([k,v])=>[k,Number(v)]));};
  const original=await prices();
  assert.equal((await call('/commandes','POST',payload(120,'Validé',1,null,9))).status,400);
  assert.deepEqual(await prices(),original);
  // A historical validated bon is not enrolled merely because it is edited.
  await connection.query("INSERT INTO bons_commande (id,date_creation,montant_total,statut,created_by) VALUES (80,'2026-11-18',100,'Validé',1)");
  await connection.query('INSERT INTO commande_items (bon_commande_id,product_id,quantite,prix_unitaire,total) VALUES (80,1,1,100,100)');
  await connection.query('INSERT INTO product_snapshot (product_id,prix_achat,prix_vente,prix_vente_2,cout_revient,prix_gros,quantite,bon_commande_id,en_validation) VALUES (1,100,150,140,105,120,1,80,1)');
  await ok('/commandes/80','PUT',payload(110,'Validé'));
  assert.equal((await ok('/reviews')).total,0);
  const draft=await ok('/commandes','POST',payload());
  assert.deepEqual(await prices(),original);assert.equal((await ok('/reviews')).total,0);
  await ok(`/commandes/${draft.id}/statut`,'PATCH',{statut:'Validé'});
  const close=(actual,expected)=>{for(const [key,value] of Object.entries(expected)) assert.ok(Math.abs(actual[key]-value)<0.006,`${key}: ${actual[key]} != ${value}`);};
  // 110 → 120: PV1, PV2 and wholesale +9.09 %; the old cost was below the purchase price, so it is repaired.
  close(await prices(),{prix_achat:120,prix_vente:163.6364,prix_vente_2:152.7273,prix_gros:130.9091,cout_revient:122.4});
  let pending=(await ok('/reviews')).data;assert.equal(pending.length,1);
  let row=pending[0];assert.equal(Number(row.purchase_price),120);assert.equal(Number(row.previous_purchase_price),110);
  const [[lot]]=await connection.query('SELECT * FROM product_snapshot WHERE bon_commande_id=?',[draft.id]);
  close(lot,{prix_achat:120,prix_vente:163.6364,cout_revient:122.4,prix_gros:130.9091});
  assert.equal(row.auto_applied,true);assert.equal(Number(row.previous_sale_price),150);assert.equal(Number(row.previous_wholesale_price),120);
  const raised=await prices();
  await ok(`/commandes/${draft.id}/statut`,'PATCH',{statut:'Validé'});
  assert.equal((await ok('/reviews')).total,1);
  const selection={items:[{id:Number(row.id),revision:row.revision,prices:{sale_price:190,sale_price_2:180,cost_price:130,wholesale_price:150}}]};
  assert.equal((await call('/reviews/apply','POST',selection,{'x-cin':'K601598','x-role':'ManagerPlus'})).status,403);
  assert.equal((await call('/reviews/apply','POST',{items:[{...selection.items[0],prices:{...selection.items[0].prices,cost_price:''}}]})).status,400);
  assert.equal((await call('/reviews/apply','POST',{items:[{...selection.items[0],prices:{...selection.items[0].prices,wholesale_price:129}}]})).status,400);
  assert.deepEqual(await prices(),raised);
  await ok('/reviews/apply','POST',selection);
  assert.equal((await call('/reviews/apply','POST',selection)).status,409);
  const after=await prices();assert.equal(after.prix_achat,120);assert.equal(after.prix_vente,190);assert.equal(after.prix_vente_3,174.6);
  const [[oldLot]]=await connection.query('SELECT prix_vente,cout_revient FROM product_snapshot WHERE bon_commande_id=80');
  assert.equal(Number(oldLot.prix_vente),150);assert.equal(Number(oldLot.cout_revient),105);
  const [[appliedLot]]=await connection.query('SELECT prix_vente,cout_revient,prix_vente_3 FROM product_snapshot WHERE bon_commande_id=?',[draft.id]);
  assert.equal(Number(appliedLot.prix_vente),190);assert.equal(Number(appliedLot.cout_revient),130);assert.equal(Number(appliedLot.prix_vente_3),174.6);
  // Direct validation and alternate units produce a pending variant-only proposal.
  const variant=await ok('/commandes','POST',payload(150,'Validé',2,7,9));
  row=(await ok('/reviews')).data[0];assert.equal(Number(row.purchase_price),3);assert.equal(Number(row.previous_purchase_price),2);
  const [[parent]]=await connection.query('SELECT prix_achat FROM products WHERE id=2');assert.equal(Number(parent.prix_achat),999);
  await ok('/reviews/apply','POST',{items:[{id:Number(row.id),revision:row.revision,prices:{sale_price:4.5,sale_price_2:4.2,cost_price:3.15,wholesale_price:3.6}}]});
  const [[v]]=await connection.query('SELECT prix_achat,prix_vente,prix_vente_3 FROM product_variants WHERE id=7');
  assert.equal(Number(v.prix_achat),3);assert.equal(Number(v.prix_vente),4.5);assert.equal(Number(v.prix_vente_3),4.074);
  const [[unchangedParent]]=await connection.query('SELECT prix_achat FROM products WHERE id=2');assert.equal(Number(unchangedParent.prix_achat),999);
  const next=await ok('/commandes','POST',payload(150,'En attente'));
  await ok(`/commandes/${next.id}`,'PUT',payload(150,'Validé'));
  row=(await ok('/reviews')).data[0];assert.equal(Number(row.bon_commande_id),next.id);
  // Editing purchase price invalidates the old selection and recalculates a proposal.
  await ok(`/commandes/${next.id}`,'PUT',payload(160,'Validé'));
  assert.equal((await call('/reviews/apply','POST',{items:[{id:Number(row.id),revision:row.revision,prices:selection.items[0].prices}]})).status,409);
  row=(await ok('/reviews')).data[0];assert.equal(Number(row.purchase_price),160);
  close(await prices(),{prix_achat:160,prix_vente:253.3333,prix_vente_2:240,cout_revient:173.3333,prix_gros:200});
  // Saving the same purchase again changes nothing.
  const beforeResave=await prices();await ok(`/commandes/${next.id}`,'PUT',payload(160,'Validé'));
  assert.deepEqual(await prices(),beforeResave);assert.equal((await ok('/reviews')).data[0].id,row.id);
  await ok(`/commandes/${next.id}/statut`,'PATCH',{statut:'Annulé'});
  assert.equal((await ok('/reviews')).total,0);
  assert.deepEqual(await prices(),after,'cancelling an unchecked purchase restores the previous prices');
  await ok(`/commandes/${next.id}/statut`,'PATCH',{statut:'Validé'});
  assert.equal((await ok('/reviews')).total,1);
  row=(await ok('/reviews')).data[0];
  await ok('/reviews/dismiss','POST',{items:[{id:Number(row.id),revision:row.revision}]});
  assert.equal((await ok('/reviews')).total,0);assert.deepEqual(await prices(),beforeResave,'ignoring keeps the raised prices');
  // A later validated purchase prevents an older proposal from overwriting prices.
  const earlier=await ok('/commandes','POST',payload(200,'Validé'));
  const earlierRow=(await ok('/reviews')).data[0];
  const later=await ok('/commandes','POST',payload(220,'Validé'));
  const laterRow=(await ok('/reviews')).data[0];
  const decision=r=>({id:Number(r.id),revision:r.revision,prices:{sale_price:300,sale_price_2:280,cost_price:230,wholesale_price:260}});
  assert.equal((await call('/reviews/apply','POST',{items:[decision(earlierRow)]})).status,409);
  // Catalogue changes also require a fresh, deliberate review rather than silently overwriting them.
  const {prix_vente:raisedPv}=await prices();
  await connection.query('UPDATE products SET prix_vente=prix_vente+1 WHERE id=1');
  assert.equal((await call('/reviews/apply','POST',{items:[decision(laterRow)]})).status,409);
  await connection.query('UPDATE products SET prix_vente=? WHERE id=1',[raisedPv]);
  await ok('/reviews/apply','POST',{items:[decision(laterRow)]});
  const [[superseded]]=await connection.query('SELECT status FROM purchase_price_reviews WHERE id=?',[earlierRow.id]);
  assert.equal(superseded.status,'superseded');
  assert.equal((await prices()).prix_vente,300);
  const removed=await ok('/commandes','POST',payload(240,'Validé'));
  await ok('/commandes/'+removed.id,'DELETE');assert.equal((await ok('/reviews')).total,0);
  assert.equal((await prices()).prix_vente,300);assert.equal((await prices()).prix_achat,220);
  // A PV or a wholesale price below cost blocks validation for everyone, however it is requested.
  await connection.query("INSERT INTO products (id,designation,prix_achat,prix_vente,prix_vente_2,cout_revient,prix_gros) VALUES (3,'Bas',100,150,140,105,90),(4,'Sans PV',100,0,0,105,120)");
  for(const [product,label] of [[3,'prix gros'],[4,'PV1']]) {
   for(const role of ['PDG','ManagerPlus']) {
    const refused=await call('/commandes','POST',payload(100,'Validé',product),{'x-role':role});
    assert.equal(refused.status,409);assert.ok(refused.data.message.includes(label),refused.data.message);
    assert.equal(/105/.test(refused.data.message),role==='PDG','only the PDG sees amounts');
   }
  }
  const waiting=await ok('/commandes','POST',payload(100,'En attente',3));
  assert.equal((await call(`/commandes/${waiting.id}/statut`,'PATCH',{statut:'Validé'})).status,409);
  assert.equal((await call(`/commandes/${waiting.id}`,'PUT',payload(100,'Validé',3))).status,409);
  const [[still]]=await connection.query('SELECT statut FROM bons_commande WHERE id=?',[waiting.id]);assert.equal(still.statut,'En attente');
  // Once the product is corrected the same bon validates, and its own lot follows.
  await connection.query('UPDATE products SET prix_gros=115 WHERE id=3');
  await ok(`/commandes/${waiting.id}/statut`,'PATCH',{statut:'Validé'});
  const [[fixedLot]]=await connection.query('SELECT prix_gros FROM product_snapshot WHERE bon_commande_id=?',[waiting.id]);assert.equal(Number(fixedLot.prix_gros),115);
  // First purchase ever: the catalogue is the reference, including after an edit.
  await connection.query("INSERT INTO products (id,designation,prix_achat,prix_vente,prix_vente_2,cout_revient,prix_gros) VALUES (5,'Premier',100,150,140,105,120)");
  const first=await ok('/commandes','POST',payload(150,'Validé',5));
  close(await prices(5),{prix_achat:150,prix_vente:225,prix_vente_2:210,cout_revient:157.5,prix_gros:180});
  await ok(`/commandes/${first.id}`,'PUT',payload(120,'Validé',5));
  close(await prices(5),{prix_achat:120,prix_vente:180,prix_vente_2:168,cout_revient:126,prix_gros:144});
  await ok(`/commandes/${first.id}/statut`,'PATCH',{statut:'En attente'});
  close(await prices(5),{prix_achat:100,prix_vente:150,prix_vente_2:140,cout_revient:105,prix_gros:120});
  const preceding=await loadPreviousReviewReference(connection,1,null,draft.id,{prix_achat:999});
  assert.equal(Number(preceding.prix_achat),110,'an old bon must not use a newer snapshot as its reference');
  await connection.query("INSERT INTO bons_commande (id,date_creation,montant_total,statut,created_by) VALUES (900,'2026-11-15',5,'Validé',1),(901,'2026-10-31',4,'Validé',1),(902,'2026-12-01',9,'Validé',1)");
  await connection.query('INSERT INTO commande_items (bon_commande_id,product_id,variant_id,quantite,prix_unitaire,total) VALUES (900,2,7,1,5,5),(901,2,7,1,4,4)');
  await connection.query('INSERT INTO product_snapshot (product_id,variant_id,prix_achat,prix_vente,prix_vente_2,cout_revient,prix_gros,quantite,bon_commande_id,en_validation) VALUES (2,7,5,4.5,4.2,3.15,3.6,1,900,1),(2,7,4,4.5,4.2,3.15,3.6,1,901,1)');
  const businessState=async()=>JSON.stringify(await Promise.all(['products','product_variants','product_snapshot'].map(async table=>(await connection.query(`SELECT * FROM ${table} ORDER BY id`))[0])));
  const beforeImport=await businessState();
  const dryRun=await backfillPurchaseReviewMonth(connection,'2026-11');
  assert.equal(dryRun.created_proposals,1);assert.equal((await ok('/reviews')).total,0);
  const imported=await backfillPurchaseReviewMonth(connection,'2026-11',{apply:true});
  assert.equal(imported.created_proposals,1);assert.equal(await businessState(),beforeImport);
  const importedRow=(await ok('/reviews')).data[0];assert.equal(Number(importedRow.bon_commande_id),900);
  // Bon 901 is dated before bon 900 (even though its lot was saved later): it is the preceding purchase.
  assert.equal(Number(importedRow.previous_purchase_price),4);assert.equal(Number(importedRow.purchase_price),5);
  const [[outOfMonth]]=await connection.query('SELECT COUNT(*) total FROM purchase_price_review_bons WHERE bon_commande_id IN (901,902)');
  assert.equal(Number(outOfMonth.total),0);
  const repeated=await backfillPurchaseReviewMonth(connection,'2026-11',{apply:true});
  assert.equal(repeated.created_proposals,0);assert.equal(repeated.enrolled_bons,0);
  assert.equal((await ok('/reviews')).total,1);
 } finally {
  if(server) await new Promise(resolve=>server.close(resolve));
  Object.assign(pool,saved);
  await connection.rollback();await connection.query('USE `'+originalDb+'`');
  await connection.query('DROP DATABASE IF EXISTS `'+fixtureDb+'`');
  connection.release();await pool.end();
 }
});
