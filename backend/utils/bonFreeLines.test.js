import test from 'node:test';import assert from 'node:assert/strict';
import {normalizeBonFreeLines,prepareBonFreeLines,ensureBonFreeLinesSchema,saveBonFreeLines,enrichBonFreeLines,copyBonFreeLines} from './bonFreeLines.js';
const free=(q=2,p=15)=>({line_mode:'detail',designation_custom:'Prestation libre',quantite:q,prix_unitaire:p,product_id:null});
test('free line validation strips stock identity and uses quantity times price',()=>{
 assert.equal(normalizeBonFreeLines([free()])[0].total,30);
 for(const bad of [{...free(),product_id:1},{...free(),unit_id:1},free(0),free(true),free(1,-1),{...free(),designation_custom:''}])assert.throws(()=>normalizeBonFreeLines([bad]));
 const req={path:'/api/sorties',method:'POST',body:{montant_total:40,items:[{product_id:1,quantite:1},free()]}};prepareBonFreeLines(req,{status(){assert.fail();}},()=>{});
 assert.equal(req.body.items.length,1);assert.equal(req.freeBon.total,30);assert.equal(req.freeBon.items[0].product_snapshot_id,null);
});
test('response enrichment cannot resolve bon identities from arbitrary customer metadata',async()=>{
 let calls=0;
 const db={query:async(sql,params)=>{calls++;assert.deepEqual(params,['Sortie',[1]]);return [[]];}};
 await enrichBonFreeLines(db,{data:[{type:'Sortie',id:1,statut:'En attente',items:[]}],comment:{type:'Commande',id:99,statut:'Validé',items:[]}},undefined);
 assert.equal(calls,1);
});
test('free lines survive every bon route without catalogue stock writes',{skip:process.env.RUN_FREE_LINE_DB_TESTS!=='1'},async()=>{
 const {default:mysql}=await import('mysql2/promise');const {readFile}=await import('node:fs/promises');const {gunzipSync}=await import('node:zlib');
 const fixtureDb='boukir_free_lines_test_'+Date.now();assert.match(fixtureDb,/^boukir_free_lines_test_\d+$/);
 const c=await mysql.createConnection({host:'127.0.0.1',port:3307,user:'root',password:process.env.TEST_DB_PASSWORD,database:'boukir',multipleStatements:true});
 const {default:pool}=await import('../db/pool.js');const saved={query:pool.query,execute:pool.execute,getConnection:pool.getConnection};let server;
 try{
  await c.query('CREATE DATABASE `'+fixtureDb+'`');await c.query('USE `'+fixtureDb+'`');
  try{await c.query(gunzipSync(await readFile(process.env.FREE_LINE_SCHEMA)).toString());}catch(e){throw new Error(e.message);}
  await ensureBonFreeLinesSchema(c);
  async function fixture(table,overrides){const [columns]=await c.query('SHOW COLUMNS FROM '+table);const values={...overrides};for(const col of columns){if(col.Null==='YES'||col.Default!=null||col.Extra.includes('auto_increment')||col.Extra.includes('GENERATED')||col.Field in values)continue;values[col.Field]=col.Type.startsWith('enum')?col.Type.match(/'([^']*)'/)[1]:/date|time/.test(col.Type)?'2026-11-20':/int|decimal|float|double/.test(col.Type)?0:'fixture';}await c.query('INSERT INTO '+table+' SET ?',values);}
  await c.query('SET FOREIGN_KEY_CHECKS=0');await fixture('employees',{id:1,cin:'TEST',nom_complet:'Test',role:'PDG',password:'fixture'});await fixture('contacts',{id:1,type:'Client',nom_complet:'Client'});await fixture('contacts',{id:2,type:'Fournisseur',nom_complet:'Fournisseur'});await fixture('vehicules',{id:1,nom:'Test'});await fixture('products',{id:1,designation:'Stock fixture',quantite:100,prix_achat:10,cout_revient:11,prix_vente:20});await fixture('ecommerce_orders',{id:1,user_id:1,order_number:'TEST',total_amount:1000});await c.query('SET FOREIGN_KEY_CHECKS=1');
  pool.query=c.query.bind(c);pool.execute=c.execute.bind(c);pool.getConnection=async()=>({query:c.query.bind(c),execute:c.execute.bind(c),beginTransaction:c.beginTransaction.bind(c),commit:c.commit.bind(c),rollback:c.rollback.bind(c),release(){}});
  const {default:express}=await import('express');const {bonFreeLineResponses}=await import('./bonFreeLines.js');const app=express();app.use(express.json());app.use((req,res,next)=>{req.user={id:1,role:req.headers['x-role']||'PDG',_currentUserValidated:true};next();});app.use(prepareBonFreeLines);app.use(bonFreeLineResponses);
  const config=[['sorties','Sortie'],['comptant','Comptant'],['commandes','Commande'],['devis','Devis'],['avoirs_client','Avoir'],['avoirs_comptant','AvoirComptant'],['avoirs_fournisseur','AvoirFournisseur'],['avoirs_ecommerce','AvoirEcommerce'],['bons_vehicule','Vehicule']];
  for(const [route] of config){const {default:router}=await import('../routes/'+route+'.js');app.use('/api/'+route,router);}
  app.use((err,req,res,next)=>res.status(500).json({message:err.message}));
  server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});const base='http://127.0.0.1:'+server.address().port;
  const call=async(path,method='GET',body)=>{const r=await fetch(base+'/api/'+path,{method,headers:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const data=await r.json();assert.ok(r.status<300,path+' '+JSON.stringify(data));return data;};
  const payload=(q=2,p=15)=>({free_lines_version:1,date_creation:'2026-11-20',created_by:1,client_id:1,client_nom:'Client',fournisseur_id:2,vehicule_id:1,montant_total:q*p,statut:'En attente',non_paye:true,reste:q*p,mode_paiement:'Espèces',ecommerce_order_id:1,order_number:'TEST',customer_name:'Client',items:[free(q,p)]});
  for(const [route,type] of config){
   const created=await call(route,'POST',payload());assert.ok(created.id,route+' has id');
   let doc=await call(route+'/'+created.id);let items=typeof doc.items==='string'?JSON.parse(doc.items):doc.items;
   assert.equal(items.length,1,route);assert.equal(items[0].designation_custom,'Prestation libre');assert.equal(items[0].product_id,null);assert.equal(Number(doc.montant_total),30);
   await call(route+'/'+created.id,'PUT',payload(3,23));doc=await call(route+'/'+created.id);items=typeof doc.items==='string'?JSON.parse(doc.items):doc.items;
   assert.equal(Number(doc.montant_total),69,route+' total after editing');assert.equal(Number(items[0].total),69);assert.equal(Number(items[0].quantite),3);
   const [[stock]]=await c.query('SELECT quantite FROM products WHERE id=1');assert.equal(Number(stock.quantite),100,route+' must not change stock');
   console.log('FREE_LINE_HTTP_OK',type);
   if(type==='Devis'){
    for(const target of ['sortie','commande','comptant']){
     const converted=await call(route+'/'+created.id+'/transform','POST',{target_type:target,created_by:1,client_id:1,fournisseur_id:2});
     const targetRoute=target==='sortie'?'sorties':target==='commande'?'commandes':'comptant';
     const copied=await call(targetRoute+'/'+converted.id);const copiedItems=typeof copied.items==='string'?JSON.parse(copied.items):copied.items;
     assert.equal(copiedItems.length,1);assert.equal(copiedItems[0].designation_custom,'Prestation libre');assert.equal(Number(copied.montant_total),69);
    }
   }
  }
  for(const [route,multiplier,p] of [['sorties',-1,20],['comptant',-1,20],['commandes',1,10]]){
   const mixed=payload();mixed.items.push({product_id:1,variant_id:null,unit_id:null,quantite:1,prix_unitaire:p,total:p,remise_montant:0,remise_pourcentage:0});mixed.montant_total=30+p;mixed.reste=30+p;
   const created=await call(route,'POST',mixed);const doc=await call(route+'/'+created.id);const rows=typeof doc.items==='string'?JSON.parse(doc.items):doc.items;
   assert.equal(rows.length,2);assert.equal(Number(doc.montant_total),30+p);
   const [[stock]]=await c.query('SELECT quantite FROM products WHERE id=1');assert.equal(Number(stock.quantite),100+multiplier);
   if(route==='commandes'){
    await call(route+'/'+created.id,'PUT',{...mixed,items:[mixed.items[1]],montant_total:p});
    const removed=await call(route+'/'+created.id);assert.equal((typeof removed.items==='string'?JSON.parse(removed.items):removed.items).length,1);
    assert.equal(Number(removed.montant_total),p);
   }
   if(route==='sorties'){
    const chefBody={...mixed,items:[free(),{...mixed.items[1],quantite:2,total:2*p}],montant_total:30+2*p};
    const sendChef=body=>fetch(base+'/api/'+route+'/'+created.id,{method:'PUT',headers:{'Content-Type':'application/json','x-role':'ChefChauffeur'},body:JSON.stringify(body)});
    const edited=await sendChef(chefBody);assert.equal(edited.status,200,await edited.text());
    const rejected=await sendChef({...chefBody,items:[free(3),chefBody.items[1]],montant_total:45+2*p});assert.ok(rejected.status>=400);
    const unchanged=await call(route+'/'+created.id);assert.equal(Number(unchanged.montant_total),30+2*p);
   }
   await call(route+'/'+created.id,'DELETE');
   const [[reset]]=await c.query('SELECT quantite FROM products WHERE id=1');assert.equal(Number(reset.quantite),100);
  }
  const [[before]]=await c.query('SELECT COUNT(*) total FROM avoirs_ecommerce');
  const overCredit=await fetch(base+'/api/avoirs_ecommerce',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload(1,2000))});assert.equal(overCredit.status,400);
  const [[after]]=await c.query('SELECT COUNT(*) total FROM avoirs_ecommerce');assert.equal(Number(after.total),Number(before.total),'over-credit failure must roll back the header and free lines');
 }finally{if(server)await new Promise(r=>server.close(r));Object.assign(pool,saved);await c.rollback();await c.query('USE boukir');await c.query('DROP DATABASE IF EXISTS `'+fixtureDb+'`');await c.end();await pool.end();}
});
