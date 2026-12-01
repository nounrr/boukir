import test from 'node:test';import assert from 'node:assert/strict';
import {canUseEmployeeBons,employeeBonInput} from './employeeBons.js';
import {PAGE_PERMISSION_GROUPS,parsePagePermissionUpdate} from './pagePermissionsRegistry.js';
test('employee bon access is independent and statuses cannot be forged',()=>{
 assert.equal(canUseEmployeeBons({role:'PDG'}),true);assert.equal(canUseEmployeeBons({role:'ManagerPlus'}),false);
 assert.equal(canUseEmployeeBons({role:'Employé',acces_bons_employes:1}),true);assert.equal(canUseEmployeeBons({role:'PDG',type_compte:'Client'}),false);
 assert.equal(employeeBonInput({employe_id:1,montant:10,statut:'Validé'},{role:'ManagerPlus'}).status,'En attente');
 for(const amount of [0,-1,Infinity,'',null,false])assert.throws(()=>employeeBonInput({employe_id:1,montant:amount},{role:'PDG'}));
 assert.ok(PAGE_PERMISSION_GROUPS.some(g=>g.key==='employee_bons'));
 assert.equal(parsePagePermissionUpdate({permissions:{'employee_bons.view':true}},{role:'Employé'}).valid,true);
});
test('employee bon accepts calendar dates and keeps the default for older clients',()=>{
 const input={employe_id:1,montant:10};const user={role:'PDG'};
 for(const date of ['2026-11-30','2024-02-29','1000-01-01','9999-12-31'])assert.equal(employeeBonInput({...input,date_bon:date},user).createdAt,date+' 00:00:00');
 for(const date of ['', '2026-02-29','2026-04-31','2026-13-01','2026-00-10','2026-12-00','2026-1-01','2026-12-01T12:00:00Z','0999-12-31',42,{}])assert.throws(()=>employeeBonInput({...input,date_bon:date},user),{statusCode:400,message:'Date du bon invalide.'});
 assert.equal(employeeBonInput(input,user).createdAt,null);
});

test('HTTP bon writes the existing salary table once and enforces permission',{skip:process.env.RUN_DB_TESTS!=='1'},async()=>{
 const {default:pool}=await import('../db/pool.js');assert.ok(['localhost','127.0.0.1','::1'].includes(process.env.DB_HOST||'localhost'));
 const c=await pool.getConnection();const saved={query:pool.query,getConnection:pool.getConnection};let server;
 try{
 await c.query('CREATE TEMPORARY TABLE employees (id INT PRIMARY KEY,nom_complet VARCHAR(100),cin VARCHAR(40),role VARCHAR(40),acces_bons_employes INT,deleted_at DATETIME NULL)');
 await c.query('CREATE TEMPORARY TABLE employe_salaire (id INT AUTO_INCREMENT PRIMARY KEY,employe_id INT,montant DECIMAL(18,6),note TEXT,statut VARCHAR(30),created_by INT,updated_by INT,created_at DATETIME,updated_at DATETIME)');
 await c.query("INSERT INTO employees VALUES (1,'PDG','A','PDG',0,NULL),(2,'Autorisé','B','Employé',1,NULL),(3,'Refusé','C','ManagerPlus',0,NULL),(4,'Archivé','D','Employé',0,NOW())");
 pool.query=c.query.bind(c);pool.getConnection=async()=>({query:c.query.bind(c),beginTransaction:c.beginTransaction.bind(c),commit:c.commit.bind(c),rollback:c.rollback.bind(c),release(){}});
 const {default:express}=await import('express');const {default:router}=await import('../routes/employeeBons.js');const app=express();app.use(express.json());app.use((req,res,next)=>{const id=Number(req.headers['x-id']||1);req.user={id,role:id===1?'PDG':'Employé',_currentUserValidated:true};next();});app.use(router);
 server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});const url='http://127.0.0.1:'+server.address().port;
 const post=async(id,body)=>{const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json','x-id':String(id)},body:JSON.stringify(body)});return {status:r.status,data:await r.json()};};
 assert.equal((await post(3,{employe_id:2,montant:100})).status,403);
 assert.equal((await post(1,{employe_id:4,montant:100})).status,404);
 const first=await post(1,{employe_id:2,montant:100,note:'Test',date_bon:'2024-02-29'});assert.equal(first.status,201);assert.equal(first.data.statut,'Validé');
 const second=await post(2,{employe_id:2,montant:20,statut:'Validé',created_by:1});assert.equal(second.status,201);assert.equal(second.data.statut,'En attente');
 const [rows]=await c.query('SELECT * FROM employe_salaire ORDER BY id');assert.equal(rows.length,2);assert.equal(rows[1].created_by,2);assert.equal(Number(rows[1].montant),20);
 const [[dated]]=await c.query("SELECT DATE_FORMAT(created_at,'%Y-%m-%d') AS date_bon FROM employe_salaire WHERE id=?",[first.data.id]);assert.equal(dated.date_bon,'2024-02-29');
 }finally{if(server)await new Promise(r=>server.close(r));Object.assign(pool,saved);await c.query('DROP TEMPORARY TABLE IF EXISTS employe_salaire,employees');c.release();await pool.end();}
});
