import pool from '../db/pool.js';
import { backfillPurchaseReviewMonth } from '../utils/purchasePriceReviewBackfill.js';

const args=process.argv.slice(2);
const monthIndex=args.indexOf('--month');
const month=monthIndex>=0?args[monthIndex+1]:null;
if(!month) {console.error('Usage: node backend/scripts/backfill-purchase-price-reviews.mjs --month AAAA-MM [--apply]');process.exitCode=1;await pool.end();}
else {
  let connection;
  try {
    connection=await pool.getConnection();
    console.log(JSON.stringify(await backfillPurchaseReviewMonth(connection,month,{apply:args.includes('--apply')})));
  } catch(error) {console.error(error.message);process.exitCode=1;}
  finally {connection?.release();await pool.end();}
}
