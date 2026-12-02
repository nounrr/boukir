import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import express from 'express';
import pool from '../db/pool.js';
import mysql from 'mysql2/promise';

test('every duplication destination changes catalogue and displayed lot stock by the same quantity',
  { skip: process.env.RUN_DUPLICATION_DB_TESTS !== '1', timeout: 240000 }, async () => {
  let connection=await pool.getConnection();
  const [[{sourceDb}]]=await connection.query('SELECT DATABASE() sourceDb');
  assert.match(sourceDb,/^[a-zA-Z0-9_]+$/);
  if(process.env.DUPLICATION_SQL_SOCKET){
    connection.release();
    connection=await mysql.createConnection({socketPath:process.env.DUPLICATION_SQL_SOCKET,user:'root',database:sourceDb});
  }
  const fixture='boukir_duplication_test_'+Date.now();
  assert.match(fixture,/^boukir_duplication_test_\d+$/);
  const saved={query:pool.query,execute:pool.execute,getConnection:pool.getConnection};
  const report=[];let server;let fixtureCreated=false;
  try {
    // LIKE clones schema, never business rows or triggers. Every route below
    // uses only this dedicated database, including its startup schema checks.
    const [tables]=await connection.query("SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA=? AND TABLE_TYPE='BASE TABLE'",[sourceDb]);
    await connection.query('CREATE DATABASE `'+fixture+'`');
    fixtureCreated=true;
    for(const {TABLE_NAME:table} of tables) {
      assert.match(table,/^[a-zA-Z0-9_]+$/);
      await connection.query(`CREATE TABLE \`${fixture}\`.\`${table}\` LIKE \`${sourceDb}\`.\`${table}\``);
    }
    await connection.query('USE `'+fixture+'`');
    pool.query=connection.query.bind(connection);pool.execute=connection.execute.bind(connection);
    pool.getConnection=async()=>({query:connection.query.bind(connection),execute:connection.execute.bind(connection),beginTransaction:connection.beginTransaction.bind(connection),commit:connection.commit.bind(connection),rollback:connection.rollback.bind(connection),release(){}});
    const routes={Commande:'commandes',Sortie:'sorties',Comptant:'comptant',Avoir:'avoirs_client',AvoirFournisseur:'avoirs_fournisseur',AvoirComptant:'avoirs_comptant',Devis:'devis'};
    const app=express();app.use(express.json());app.use((req,_res,next)=>{req.user={_currentUserValidated:true,id:1,role:req.get('x-test-role')||'PDG'};next();});
    for(const [type,path] of Object.entries(routes)) {
      const {default:router}=await import('./'+path+'.js');app.use('/'+path,router);
    }
    app.use((error,_req,res,_next)=>res.status(500).json({message:error.message}));
    server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
    const call=async(type,method,body,id='',role='PDG',expectedSuccess=true)=>{
      const response=await fetch(`http://127.0.0.1:${server.address().port}/${routes[type]}${id?'/'+id:''}`,{
        method,headers:{'Content-Type':'application/json','x-test-role':role},body:body===undefined?undefined:JSON.stringify(body),
      });
      const data=await response.json();
      if(expectedSuccess)assert.ok(response.ok,`${type} ${method}: ${JSON.stringify(data)}`);
      else {assert.equal(response.status,403,JSON.stringify(data));assert.equal(data.code,'BON_EXCEPTION_AUTHORIZATION_REQUIRED');}
      return data;
    };
    let sequence=0;
    const seed=async()=>{
      const product=++sequence,variant=1000+sequence;
      await connection.query("INSERT INTO products (id,designation,quantite,prix_achat,prix_vente,prix_vente_2,cout_revient,prix_gros,has_variants,is_obligatoire_variant) VALUES (?, 'Fixture base',1000,5,10,9,5.1,6,0,0),(?,'Fixture variant',0,5,10,9,5.1,6,1,1)",[product,product+10000]);
      await connection.query("INSERT INTO product_variants (id,product_id,variant_name,reference,stock_quantity,prix_achat,prix_vente,prix_vente_2,cout_revient,prix_gros) VALUES (?,?,'Variant',?,1000,5,10,9,5.1,6)",[variant,product+10000,'Fixture'+variant]);
      await connection.query('INSERT INTO product_snapshot (product_id,variant_id,prix_achat,prix_vente,prix_vente_2,cout_revient,prix_gros,quantite,en_validation) VALUES (?,NULL,5,10,9,5.1,6,1000,1),(?,?,5,10,9,5.1,6,1000,1)',[product,product+10000,variant]);
      return [{product_id:product,variant_id:null,quantite:10,prix_unitaire:10,total:100},{product_id:product+10000,variant_id:variant,quantite:4,prix_unitaire:10,total:40}];
    };
    const stock=async(items)=>{
      const values=[];
      for(const item of items){
        const [[row]]=await connection.query(item.variant_id?'SELECT stock_quantity qty FROM product_variants WHERE id=?':'SELECT quantite qty FROM products WHERE id=?',[item.variant_id||item.product_id]);
        const [[lots]]=await connection.query(`SELECT SUM(ps.quantite) qty FROM product_snapshot ps WHERE ps.product_id=? AND ps.variant_id <=> ? AND NOT EXISTS (SELECT 1 FROM bons_commande bc WHERE bc.id=ps.bon_commande_id AND bc.statut='Annulé')`,[item.product_id,item.variant_id]);
        values.push({catalogue:Number(row.qty),display:Number(lots.qty ?? row.qty)});
      }return values;
    };
    const payload=(type,items,extra={})=>({date_creation:'2026-12-02',client_id:1,fournisseur_id:1,client_nom:'Fixture',mode_paiement:'Espèces',montant_total:items.reduce((sum,i)=>sum+Number(i.total),0),statut:'En attente',created_by:1,items,...extra});
    const targets=['Commande','Sortie','Comptant','Avoir','AvoirFournisseur','AvoirComptant'];
    const sign={Commande:1,Sortie:-1,Comptant:-1,Avoir:1,AvoirFournisseur:-1,AvoirComptant:1,Devis:0};
    for(const sourceType of Object.keys(routes)){
      const items=await seed();const source=await call(sourceType,'POST',payload(sourceType,items));
      const sourceId=source.id||source.data?.id;assert.ok(sourceId,JSON.stringify(source));
      const detail=await call(sourceType,'GET',undefined,sourceId);
      const copied=detail.items;assert.ok(copied?.length);
      for(const target of targets){
        const before=await stock(items);
        const duplicateItems=copied.map(item=>({...item,remise_pourcentage:0,remise_montant:0}));
        await call(target,'POST',payload(target,duplicateItems,{allocate_stock_snapshots:true,duplicate_source_type:sourceType}));
        const after=await stock(items);
        for(let i=0;i<items.length;i++){
          const expected=sign[target]*items[i].quantite;
          assert.equal(after[i].catalogue-before[i].catalogue,expected,`${sourceType} → ${target}: catalogue ${i}`);
          assert.equal(after[i].display-before[i].display,expected,`${sourceType} → ${target}: displayed lots ${i}`);
        }
        report.push({source:sourceType,target,catalogue:'passed',displayedLots:'passed'});
      }
      const unchanged=await call(sourceType,'GET',undefined,sourceId);
      assert.deepEqual(unchanged.items.map(i=>Number(i.quantite)),copied.map(i=>Number(i.quantite)),'Source quantities stay unchanged');
      console.log('MATRIX_ROW_PASSED',sourceType);
    }
    // First incoming lot must preserve the catalogue balance for both products
    // and variants, including when a duplicate contains two identical lines.
    for (const target of ['Commande', 'Avoir', 'AvoirComptant']) {
      const items = await seed();
      await connection.query('DELETE FROM product_snapshot WHERE product_id IN (?)', [items.map(item => item.product_id)]);
      const before = await stock(items);
      await call(target, 'POST', payload(target, [...items, ...items], { allocate_stock_snapshots: true }));
      const after = await stock(items);
      for (const [index, item] of items.entries()) {
        const expected = before[index].display + 2 * item.quantite;
        assert.deepEqual(after[index], { catalogue: expected, display: expected }, target + ' opening stock');
      }
    }
    // Partial duplication and cancelled destinations are separate stock cases.
    for(const target of targets){
      const items=(await seed()).slice(0,1);const before=await stock(items);
      await call(target,'POST',payload(target,items,{allocate_stock_snapshots:true,statut:'Annulé'}));
      assert.deepEqual(await stock(items),before,target+' cancelled');
      await call(target,'POST',payload(target,items,{allocate_stock_snapshots:true}));
      const after=await stock(items);
      assert.equal(after[0].display-before[0].display,sign[target]*10,target+' partial');
    }
    // Purchase lines store quantities in the selected unit; sale/return lines
    // store base quantities. Two packs of five must move ten units.
    const unitItems=(await seed()).slice(0,1);
    const [unit]=await connection.query("INSERT INTO product_units (product_id,unit_name,conversion_factor,is_default) VALUES (?,'Pack',5,0)",[unitItems[0].product_id]);
    const packs=[{...unitItems[0],unit_id:unit.insertId,quantite:2,prix_unitaire:50,total:100}];
    const purchase=await call('Commande','POST',payload('Commande',packs));
    const purchaseDetail=await call('Commande','GET',undefined,purchase.id);
    for(const target of targets.filter(type=>type!=='Commande')){
      const before=await stock(unitItems);
      await call(target,'POST',payload(target,purchaseDetail.items,{allocate_stock_snapshots:true,duplicate_source_type:'Commande'}));
      const after=await stock(unitItems);
      assert.equal(after[0].catalogue-before[0].catalogue,sign[target]*10,`${target}: purchase unit conversion`);
      assert.equal(after[0].display-before[0].display,sign[target]*10,`${target}: lot unit conversion`);
    }
    const quoteItems=await seed();const quote=await call('Devis','POST',payload('Devis',quoteItems));
    for(const target of ['Sortie','Comptant','Commande']){
      const before=await stock(quoteItems);
      const response=await fetch(`http://127.0.0.1:${server.address().port}/devis/${quote.id}/transform`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({target_type:target,client_id:1,fournisseur_id:1,created_by:1})});
      assert.equal(response.status,200,JSON.stringify(await response.json()));
      const after=await stock(quoteItems);
      for(let i=0;i<quoteItems.length;i++){
        assert.equal(after[i].catalogue-before[i].catalogue,sign[target]*quoteItems[i].quantite,`${target}: quote transformation`);
        assert.equal(after[i].display-before[i].display,sign[target]*quoteItems[i].quantite,`${target}: quote transformation lots`);
      }
    }
    // Pending purchase lots count in displayed stock, so duplication consumes
    // them too; validating or editing that purchase must preserve consumption.
    const pendingItems=(await seed()).slice(0,1);
    const pending=await call('Commande','POST',payload('Commande',pendingItems));
    const pendingDetail=await call('Commande','GET',undefined,pending.id);
    const beforePendingSale=await stock(pendingItems);
    const sale=await call('Comptant','POST',payload('Comptant',[{...pendingDetail.items[0],quantite:4,total:40}],{allocate_stock_snapshots:true,duplicate_source_type:'Commande'}));
    const saleDetail=await call('Comptant','GET',undefined,sale.id);
    assert.equal(Number(saleDetail.items[0].product_snapshot_id),Number(pendingDetail.items[0].product_snapshot_id));
    const afterPendingSale=await stock(pendingItems);
    assert.equal(afterPendingSale[0].display,beforePendingSale[0].display-4);
    await call('Commande','PATCH',{statut:'Validé'},pending.id+'/statut');
    assert.deepEqual(await stock(pendingItems),afterPendingSale,'validation must not restore consumed stock');
    const reducedPurchase=[{...pendingItems[0],quantite:8,total:80}];
    await call('Commande','PUT',payload('Commande',reducedPurchase,{statut:'Validé'}),pending.id);
    const afterPurchaseEdit=await stock(pendingItems);
    assert.equal(afterPurchaseEdit[0].catalogue,afterPendingSale[0].catalogue-2);
    assert.equal(afterPurchaseEdit[0].display,afterPendingSale[0].display-2);
    await connection.query("INSERT INTO contacts (id,nom_complet,type,solde,plafond) VALUES (798,'Fixture over limit','Client',10000,100)");
    for(const type of ['Sortie','Comptant']){
      for(const change of ['quantity','price','remove','add','increaseQuantity','increasePrice']){
        const items=await seed();const created=await call(type,'POST',payload(type,items,{client_id:798,allocate_stock_snapshots:true}));
        const original=await call(type,'GET',undefined,created.id);
        let next=original.items.map(item=>({...item}));
        if(change==='quantity')next[0].quantite=8;
        if(change==='price')next[0].prix_unitaire=9;
        if(change==='remove')next=next.slice(0,1);
        if(change==='add')next=[{...next[0],quantite:1},{...(await seed())[0],quantite:1}];
        if(change==='increaseQuantity')next=[{...next[0],quantite:11}];
        if(change==='increasePrice')next=[{...next[0],quantite:1,prix_unitaire:11}];
        next=next.map(item=>({...item,total:Number(item.quantite)*Number(item.prix_unitaire)}));
        const reduction=['quantity','price','remove'].includes(change);
        await call(type,'PUT',payload(type,next,{client_id:798,mode_paiement:'Espèces'}),created.id,'Employé',reduction);
        const after=await call(type,'GET',undefined,created.id);
        assert.equal(Number(after.montant_total),reduction?next.reduce((sum,item)=>sum+item.total,0):Number(original.montant_total),`${type}: ${change}`);
      }
    }
    if(process.env.DUPLICATION_REPORT_FILE)await fs.writeFile(process.env.DUPLICATION_REPORT_FILE,JSON.stringify({cases:report.length,matrix:report,cancelled:targets.length,partial:targets.length,units:5,transformations:3,pendingPurchaseLifecycle:3,creditReductions:6,creditIncreasesBlocked:6},null,2));
    console.log('SQL_DUPLICATION_MATRIX',report.length,'combinations passed; 6 cancelled, 6 partial, 5 unit, 3 transformation and 12 credit-edit cases passed');
  } catch(error) {
    console.error('MATRIX_FAILURE',error.message);throw error;
  } finally {
    if(server)await new Promise(resolve=>server.close(resolve));
    Object.assign(pool,saved);
    await connection.rollback();await connection.query('USE `'+sourceDb.replaceAll('`','``')+'`');
    assert.match(fixture,/^boukir_duplication_test_\d+$/);
    if(fixtureCreated)await connection.query('DROP DATABASE IF EXISTS `'+fixture+'`');
    if(process.env.DUPLICATION_SQL_SOCKET)await connection.end();else connection.release();
    await pool.end();
  }
});
