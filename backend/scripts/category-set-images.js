// Sets category images from a folder of ready-made covers named cat-<id>.jpg (for categories whose products
// have no photo yet, e.g. covers generated as illustrations). The previous image of each category is saved
// in uploads/_category-covers-backups/, and the same --revert as category-covers.js puts it back.
//
//   node backend/scripts/category-set-images.js <folder> [--model=<label>]
//   npm run categories:covers -- --revert=<backup file>     -> undo
import fs from 'fs/promises';
import path from 'path';
import { randomUUID } from 'crypto';
import pool from '../db/pool.js';
import { UPLOADS_DIR } from '../utils/categoryCoverFromCatalog.js';

const [folder] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const modelArg = process.argv.find((a) => a.startsWith('--model='));
const model = modelArg ? modelArg.slice(8) : 'illustration';

async function main() {
  if (!folder) throw new Error('Usage: node backend/scripts/category-set-images.js <folder> [--model=<label>]');
  const files = (await fs.readdir(folder)).filter((f) => /^cat-\d+\.(jpe?g|png|webp)$/i.test(f));
  const coversDir = path.join(UPLOADS_DIR, 'categories');
  await fs.mkdir(coversDir, { recursive: true });
  const backup = [];

  for (const file of files) {
    const id = Number(file.match(/\d+/)[0]);
    const [[category]] = await pool.query('SELECT id, nom, image_url FROM categories WHERE id = ?', [id]);
    if (!category) {
      console.log(`- ${id}: unknown category, skipped`);
      continue;
    }
    const name = `cover-${id}-${randomUUID()}${path.extname(file).toLowerCase()}`;
    await fs.copyFile(path.join(folder, file), path.join(coversDir, name));
    await pool.query(
      `UPDATE categories SET image_url = ?, ai_image_model = ?, ai_image_quality = NULL, ai_image_cost_usd = 0, ai_image_cost_estimated = 0,
         updated_at = ? WHERE id = ?`,
      [`/uploads/categories/${name}`, model, new Date(), id]
    );
    backup.push({ id, nom: category.nom, previous_image_url: category.image_url });
    console.log(`+ ${id} ${category.nom}`);
  }

  if (backup.length) {
    const dir = path.join(UPLOADS_DIR, '_category-covers-backups');
    await fs.mkdir(dir, { recursive: true });
    const file = path.join(dir, `backup-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    await fs.writeFile(file, JSON.stringify(backup, null, 2));
    console.log(`\n${backup.length} images set. Undo: npm run categories:covers -- --revert=${file}`);
  } else {
    console.log('No cat-<id> image found in the folder.');
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => pool.end?.());
