import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateSalePrice3 } from '../../shared/salePrice3.js';
import { convertStockUnitPrices } from '../../frontend/src/utils/stockUnitPrices.ts';
import { ensureSalePrice3Schema, SALE_PRICE_3_TABLES } from './ensureSalePrice3Schema.js';

test('PV3 is PV2 minus exactly 3%, rounded to six decimals', () => {
 for (const [pv2,pv3] of [[100,97],[99.99,96.9903],[0,0],[0.005,0.00485],[0.00005,0.000049],[123.456789,119.753085],['1,5',1.455],[null,0],['',0]]) assert.equal(calculateSalePrice3(pv2),pv3,String(pv2));
 const converted = convertStockUnitPrices({prix_achat:10,prix_vente:30,prix_vente_2:20},7,150);
 assert.equal(converted.prix_vente,150);assert.equal(converted.prix_vente_2,140);assert.equal(converted.prix_vente_3,135.8);
});

test('MySQL generates PV3 for old rows, inserts, PV2 edits and unit conversion', { skip:process.env.RUN_PV3_DB_TESTS!=='1' }, async () => {
 const dotenv=await import('dotenv');dotenv.config({path:new URL('../.env',import.meta.url),quiet:true});dotenv.config({path:new URL('../../.env',import.meta.url),quiet:true});
 assert.ok(['localhost','127.0.0.1','::1'].includes(process.env.DB_HOST||'localhost'));
 const {default:mysql}=await import('mysql2/promise');
 const db=await mysql.createConnection({host:'127.0.0.1',port:Number(process.env.DB_PORT||3307),user:process.env.DB_USER||'root',password:process.env.DB_PASSWORD??'root'});
 const schema=`test_pv3_${Date.now()}`;
 try {
  await db.query(`CREATE DATABASE ${schema}`);await db.query(`USE ${schema}`);
  for(const table of SALE_PRICE_3_TABLES){
   await db.query(`CREATE TABLE ${table} (id INT PRIMARY KEY,prix_vente DECIMAL(18,6),prix_vente_2 DECIMAL(18,6),quantite DECIMAL(24,12))`);
   await db.query(`INSERT INTO ${table} VALUES (1,150,100,7)`);
  }
  await ensureSalePrice3Schema(db);await ensureSalePrice3Schema(db);
  for(const table of SALE_PRICE_3_TABLES){
   const [[old]]=await db.query(`SELECT * FROM ${table} WHERE id=1`);assert.equal(Number(old.prix_vente_3),97);assert.equal(Number(old.prix_vente),150);assert.equal(Number(old.quantite),7);
   for(const [index,value] of [0,99.99,0.005,0.00005,123.456789,null].entries()){
    await db.query(`INSERT INTO ${table} (id,prix_vente,prix_vente_2,quantite) VALUES (?,200,?,3)`,[index+2,value]);
    const [[row]]=await db.query(`SELECT prix_vente_2,prix_vente_3 FROM ${table} WHERE id=?`,[index+2]);assert.equal(Number(row.prix_vente_3),calculateSalePrice3(row.prix_vente_2));
   }
   await db.query(`UPDATE ${table} SET prix_vente_2=200 WHERE id=1`);
   let [[row]]=await db.query(`SELECT * FROM ${table} WHERE id=1`);assert.equal(Number(row.prix_vente_3),194);
   await db.query(`UPDATE ${table} SET prix_vente_2=prix_vente_2*7,quantite=quantite/7 WHERE id=1`);
   [[row]]=await db.query(`SELECT * FROM ${table} WHERE id=1`);assert.equal(Number(row.prix_vente_3),1358);assert.equal(Number(row.quantite),1);
   await assert.rejects(db.query(`UPDATE ${table} SET prix_vente_3=1 WHERE id=1`),error=>error.errno===3105||error.code==='ER_NON_DEFAULT_VALUE_FOR_GENERATED_COLUMN');
  }
 } finally {await db.query(`DROP DATABASE IF EXISTS ${schema}`);await db.end();}
});
