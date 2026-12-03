import test from 'node:test';
import assert from 'node:assert/strict';
import pool from '../db/pool.js';
import router from './products.js';

// Exercise the actual create/update handlers and their SQL payloads without
// writing any product or connecting to a business database.
test('product creation and edits persist calculated variant costs instead of zero placeholders', async t => {
  const originalQuery=pool.query;
  const originalGetConnection=pool.getConnection;
  let product;
  let variants=[];
  let productUpdate;
  function inserted(sql,values) {
    const columns=/INSERT INTO \w+\s*\(([^)]+)\)/.exec(sql)[1].split(',').map(name=>name.trim());
    return Object.fromEntries(columns.map((name,index)=>[name,values[index]]));
  }
  pool.query=async(sql,values=[])=>{
    if (/information_schema|SHOW COLUMNS/i.test(sql)) return [[{COLUMN_NAME:'exists',Field:'exists'}]];
    if (/INSERT INTO products\s/.test(sql)) {product={...inserted(sql,values),id:1};return [{insertId:1}];}
    if (/INSERT INTO product_variants\s/.test(sql)) {variants.push({...inserted(sql,values),id:variants.length+10});return [{insertId:variants.at(-1).id}];}
    if (/^UPDATE products SET/.test(sql)) {
      const fields=sql.slice('UPDATE products SET '.length,sql.indexOf(' WHERE id')).split(',').map(part=>part.trim().split(' = ')[0]);
      productUpdate=Object.fromEntries(fields.map((field,index)=>[field,values[index]]));return [{affectedRows:1}];
    }
    if (/SELECT.*FROM products WHERE id/s.test(sql)) return [[product]];
    if (/SELECT p\.\*, c\.nom/s.test(sql)) return [[product]];
    if (/SELECT .*FROM product_variants WHERE product_id/s.test(sql)) return [variants];
    if (/SELECT\s/i.test(sql)) return [[]];
    return [{affectedRows:1}];
  };
  pool.getConnection=async()=>({query:(...args)=>pool.query(...args),beginTransaction:async()=>{},commit:async()=>{},rollback:async()=>{},release(){}});
  const invoke=async(method,body,role='PDG')=>{
    const route=router.stack.find(layer=>layer.route?.path===(method==='post'?'/':'/:id')&&layer.route.methods[method]).route;
    let result;
    const response={status(){return this;},json(value){result=value;return this;}};
    await route.stack.at(-1).handle({body,params:{id:'1'},user:{id:1,role},files:undefined},response,error=>{throw error;});
    return result;
  };
  try {
    await t.test('new product variants use their own PA or parent PA with inherited cost and wholesale rates',async()=>{
      await invoke('post',{designation:'Test',prix_achat:100,cout_revient_pourcentage:2,prix_gros_pourcentage:15,has_variants:true,
        variants:[{variant_name:'Inherited',prix_achat:0,cout_revient:0,prix_gros:0},{variant_name:'Own PA',prix_achat:50,cout_revient:0,prix_gros:0,prix_vente:60,prix_vente_2:55}]});
      assert.equal(variants[0].prix_achat,100);assert.equal(variants[0].cout_revient,102);assert.equal(variants[0].prix_gros,115);
      assert.equal(variants[1].prix_achat,50);assert.equal(variants[1].cout_revient,51);assert.equal(variants[1].prix_gros,53.35);
    });
    await t.test('adding a variant while editing as an employee computes protected cost from its own PA',async()=>{
      variants=[];
      await invoke('put',{variants:[{variant_name:'New',prix_achat:40,cout_revient:0,prix_gros:0}]},'Employé');
      assert.equal(variants[0].prix_achat,40);assert.equal(variants[0].cout_revient,40.8);assert.equal(variants[0].prix_gros,46);
    });
    await t.test('editing any product repairs a stale cost with its own stored rate without granting arbitrary cost edits',async()=>{
      product={...product,prix_achat:120,cout_revient:102,cout_revient_pourcentage:2};
      await invoke('put',{designation:'Renamed',cout_revient:1,cout_revient_pourcentage:90},'Employé');
      assert.equal(productUpdate.cout_revient,122.4);
      assert.equal(productUpdate.cout_revient_pourcentage,2);
      product={...product,cout_revient:130};
      await invoke('put',{designation:'Renamed again'},'Employé');
      assert.equal(productUpdate.cout_revient,130);
    });
  } finally {
    pool.query=originalQuery;pool.getConnection=originalGetConnection;await pool.end();
  }
});
