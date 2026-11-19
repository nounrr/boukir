import test from 'node:test';
import assert from 'node:assert/strict';
import { canDeleteClient, canDeleteContact } from '../../shared/clientDeletionPermission.js';

test('only PDG or the designated employee receive the client delete option', () => {
 assert.equal(canDeleteClient({role:'PDG'}),true);
 for(const cin of ['K656197','k656197',' K656197 '])assert.equal(canDeleteClient({role:'ManagerPlus',cin}),true);
 for(const user of [null,{}, {role:'ManagerPlus',cin:'OTHER'}, {role:'Manager',cin:'OTHER'}, {role:'Client',cin:'K656197'}, {role:'PDG',type_compte:'client'}])assert.equal(canDeleteClient(user),false);
 assert.equal(canDeleteContact({role:'ManagerPlus',cin:'K656197'},'Client'),true);
 assert.equal(canDeleteContact({role:'ManagerPlus',cin:'K656197'},'Fournisseur'),false);
 assert.equal(canDeleteContact({role:'PDG'},'Fournisseur'),true);
});

test('actual delete handler enforces client-only delegation; tests use in-memory contacts', async () => {
 const {default:pool}=await import('../db/pool.js');
 const originalExecute=pool.execute,originalQuery=pool.query;
 let writes=[],contacts;
 pool.query=async()=>{throw new Error('Unexpected database query in isolated delete test');};
 pool.execute=async(sql,args)=>{
  if(/^SELECT id, type FROM contacts/.test(sql)){
   const contact=contacts.get(Number(args[0]));return [contact?[contact]:[]];
  }
  if(/^UPDATE contacts/.test(sql.trim())){
   const id=Number(args.at(-1));assert.ok(contacts.has(id));contacts.delete(id);writes.push({id,updatedBy:args[0]});return [{affectedRows:1}];
  }
  throw new Error('Unexpected SQL in isolated delete test');
 };
 try {
  const {default:router}=await import('./contacts.js');
  const route=router.stack.find(layer=>layer.route?.path==='/:id'&&layer.route.methods.delete);assert.ok(route);
  const handle=route.route.stack[0].handle;
  const invoke=async(user,id)=>{
   writes=[];contacts=new Map([[1,{id:1,type:'Client'}],[2,{id:2,type:'Fournisseur'}]]);
   const res={code:200,status(code){this.code=code;return this;},json(body){this.body=body;return this;},send(){return this;}};
   await handle({user,params:{id:String(id)},body:{updated_by:user?.id}},res);return res;
  };
  const delegate={id:36,role:'ManagerPlus',cin:'K656197'};
  assert.equal((await invoke(delegate,1)).code,204);assert.deepEqual(writes,[{id:1,updatedBy:36}]);
  assert.equal((await invoke(delegate,2)).code,403);assert.equal(writes.length,0);
  assert.equal((await invoke({id:7,role:'ManagerPlus',cin:'K601598'},1)).code,403);assert.equal(writes.length,0);
  assert.equal((await invoke(undefined,1)).code,403);assert.equal(writes.length,0);
  assert.equal((await invoke(delegate,999999999)).code,404);assert.equal(writes.length,0);
  assert.equal((await invoke({id:1,role:'PDG'},1)).code,204);assert.equal(writes.length,1);
  assert.equal((await invoke({id:1,role:'PDG'},2)).code,204);assert.equal(writes.length,1);
 } finally {pool.execute=originalExecute;pool.query=originalQuery;await pool.end();}
});
