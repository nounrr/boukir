import test from 'node:test';
import assert from 'node:assert/strict';
import { canMarkClientTaoufik, parseClientTaoufik } from '../utils/clientTaoufik.js';

test('Taoufik accepts only real booleans or 0/1 and only employee identities', () => {
 for(const [value,want] of [[true,1],[false,0],[1,1],[0,0]])assert.equal(parseClientTaoufik(value),want);
 for(const value of ['false','true','1',null,2,{}])assert.throws(()=>parseClientTaoufik(value),error=>error.statusCode===400);
 assert.equal(canMarkClientTaoufik({role:'ManagerPlus'}),true);
 assert.equal(canMarkClientTaoufik({role:'Client',type_compte:'Client'}),false);
 assert.equal(canMarkClientTaoufik(undefined),false);
});

test('contact update toggles and persists only the Taoufik field; invalid changes write nothing', async () => {
 const {default:pool}=await import('../db/pool.js');const originalExecute=pool.execute;
 let contact,writes;
 pool.execute=async(sql,args)=>{
  if(sql.includes('INFORMATION_SCHEMA.COLUMNS'))return [[{cnt:1}]];
  if(sql.startsWith('SELECT id, type FROM contacts'))return [args[0]==='1'?[{id:1,type:contact.type}]:[]];
  if(sql.startsWith('UPDATE contacts SET ')){
   assert.match(sql,/client_taoufik = \?/);assert.doesNotMatch(sql,/solde =|plafond =|nom_complet =/);
   contact.client_taoufik=args[0];writes++;return [{affectedRows:1}];
  }
  if(sql.includes('FROM contacts c'))return [[{...contact,solde_cumule:125,cheques_echeanciers:0,plafond_echeance:null}]];
  throw new Error('Unexpected SQL in isolated Taoufik route test');
 };
 try {
  const {default:router}=await import('./contacts.js');const layer=router.stack.find(layer=>layer.route?.path==='/:id'&&layer.route.methods.put);assert.ok(layer);const handle=layer.route.stack[0].handle;
  const invoke=async(value,type='Client',user={id:1,role:'PDG'})=>{
   contact={id:1,type,nom_complet:'Client témoin',solde:125,client_taoufik:0};writes=0;
   const res={code:200,status(code){this.code=code;return this;},json(data){this.body=data;return this;}};
   await handle({params:{id:'1'},body:{client_taoufik:value,updated_by:user.id},user},res);return res;
  };
  for(const [value,want] of [[true,1],[false,0]]){const res=await invoke(value);assert.equal(res.code,200,JSON.stringify(res.body));assert.equal(res.body.client_taoufik,want);assert.equal(contact.solde,125);assert.equal(contact.nom_complet,'Client témoin');assert.equal(writes,1);}
  assert.equal((await invoke('false')).code,400);assert.equal(writes,0);
  assert.equal((await invoke(true,'Fournisseur')).code,400);assert.equal(writes,0);
  assert.equal((await invoke(true,'Client',{id:1,role:'Client',type_compte:'Client'})).code,403);assert.equal(writes,0);
 } finally {pool.execute=originalExecute;await pool.end();}
});

test('schema gives existing contacts a persistent unchecked default without changing balances', {skip:process.env.RUN_TAOUFIK_DB_TESTS!=='1'}, async()=>{
 const dotenv=await import('dotenv');dotenv.config({path:new URL('../.env',import.meta.url),quiet:true});dotenv.config({path:new URL('../../.env',import.meta.url),quiet:true});
 assert.ok(['localhost','127.0.0.1','::1'].includes(process.env.DB_HOST||'localhost'));
 const {default:mysql}=await import('mysql2/promise');const db=await mysql.createConnection({host:'127.0.0.1',port:Number(process.env.DB_PORT||3307),user:process.env.DB_USER||'root',password:process.env.DB_PASSWORD??'root',database:process.env.DB_NAME||'boukir3'});
 try {
  await db.query('CREATE TEMPORARY TABLE contacts (id INT PRIMARY KEY,solde DECIMAL(18,6))');await db.query('INSERT INTO contacts VALUES (1,125)');
  const {ensureClientTaoufikSchema}=await import('../db/ensureClientTaoufikSchema.js');await ensureClientTaoufikSchema(db);await ensureClientTaoufikSchema(db);
  let [[row]]=await db.query('SELECT * FROM contacts');assert.equal(row.client_taoufik,0);assert.equal(Number(row.solde),125);
  await db.query('UPDATE contacts SET client_taoufik=1 WHERE id=1');[[row]]=await db.query('SELECT * FROM contacts');assert.equal(row.client_taoufik,1);assert.equal(Number(row.solde),125);
  await db.query('UPDATE contacts SET client_taoufik=0 WHERE id=1');[[row]]=await db.query('SELECT * FROM contacts');assert.equal(row.client_taoufik,0);
 }finally{await db.end();}
});
