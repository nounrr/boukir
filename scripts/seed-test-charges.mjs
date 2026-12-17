// Données de test LOCALES pour la page Charges.
//   node scripts/seed-test-charges.mjs            -> crée / recrée les données
//   node scripts/seed-test-charges.mjs --delete   -> les supprime
import 'dotenv/config';
import mysql from 'mysql2/promise';
import bcrypt from 'bcryptjs';

export const TEST_PASSWORD = 'Test-e14a583bee!';
export const TEST_ACCOUNTS = [
  { cin: 'TESTCOM1', nom: 'TEST Commercial', role: 'Commercial', charges: 0 },
  { cin: 'TESTCHG1', nom: 'TEST Employé Charges', role: 'Employé', charges: 1 },
];

// [compte de charge, [[jours avant aujourd'hui, [[désignation, quantité, prix]]]]]
const CHARGES = [
  ['TEST Charge Transport', [
    [0, [['Gasoil camion', 40, 14.5], ['Péage autoroute', 2, 35]]],
    [1, [['Réparation pneu', 1, 150]]],
    [9, [['Vidange camion', 1, 600]]],
  ]],
  ['TEST Charge Dépôt', [
    [0, [['Ruban adhésif', 12, 8], ['Sacs de manutention', 50, 2.5], ['Gants de travail', 6, 15]]],
    [10, [['Cadenas', 3, 45]]],
  ]],
  ['TEST Charge Bureau', [
    [1, [['Rame de papier A4', 5, 42], ['Cartouche imprimante', 1, 280]]],
  ]],
];

const env = process.env;
if (!['localhost', '127.0.0.1', '::1'].includes(env.DB_HOST)) {
  throw new Error('Refusé : ce script ne tourne que sur une base locale.');
}
const db = await mysql.createConnection({
  host: env.DB_HOST, port: Number(env.DB_PORT), user: env.DB_USER, password: env.DB_PASSWORD, database: env.DB_NAME,
  ssl: { rejectUnauthorized: false },
});

const pad = n => String(n).padStart(2, '0');
const now = new Date();
const dateAgo = days => {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - days);
  // Les bons « de la semaine » ne doivent pas tomber avant lundi.
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
  if (days < 7 && d < monday) d.setTime(monday.getTime());
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} 10:00:00`;
};

await db.beginTransaction();
const names = CHARGES.map(([name]) => name);
await db.query('DELETE i FROM charge_items i JOIN bons_charge b ON b.id = i.bon_charge_id JOIN contacts c ON c.id = b.client_id WHERE c.nom_complet IN (?) AND c.is_charge = 1', [names]);
await db.query('DELETE b FROM bons_charge b JOIN contacts c ON c.id = b.client_id WHERE c.nom_complet IN (?) AND c.is_charge = 1', [names]);
await db.query('DELETE FROM contacts WHERE nom_complet IN (?) AND is_charge = 1', [names]);

if (process.argv.includes('--delete')) {
  await db.query('UPDATE employees SET deleted_at = NOW() WHERE cin IN (?)', [TEST_ACCOUNTS.map(a => a.cin)]);
} else {
  const hash = await bcrypt.hash(TEST_PASSWORD, 10);
  for (const a of TEST_ACCOUNTS) {
    const [[found]] = await db.query('SELECT id FROM employees WHERE cin = ?', [a.cin]);
    const values = [a.nom, a.role, hash, a.charges];
    if (found) await db.query('UPDATE employees SET nom_complet = ?, role = ?, password = ?, acces_page_charges = ?, password_changed_at = NOW(), password_change_required_week_start = NULL, deleted_at = NULL WHERE id = ?', [...values, found.id]);
    else await db.query('INSERT INTO employees (nom_complet, role, password, acces_page_charges, password_changed_at, date_embauche, cin) VALUES (?, ?, ?, ?, NOW(), CURDATE(), ?)', [...values, a.cin]);
  }
  for (const [name, bons] of CHARGES) {
    const [contact] = await db.query("INSERT INTO contacts (nom_complet, type, is_charge, solde) VALUES (?, 'Client', 1, 0)", [name]);
    for (const [days, items] of bons) {
      const total = items.reduce((sum, [, q, p]) => sum + q * p, 0);
      const [bon] = await db.query("INSERT INTO bons_charge (date_creation, client_id, montant_total, statut, observations) VALUES (?, ?, ?, 'Validé', 'TEST')", [dateAgo(days), contact.insertId, total]);
      for (const [designation, q, p] of items) {
        await db.query('INSERT INTO charge_items (bon_charge_id, designation_custom, quantite, prix_unitaire, total) VALUES (?, ?, ?, ?, ?)', [bon.insertId, designation, q, p, q * p]);
      }
    }
  }
}
// Le bon « TEST Charge Bureau » appartient au commercial de test : c'est le seul qu'il doit voir.
await db.query("UPDATE bons_charge b JOIN contacts c ON c.id = b.client_id JOIN employees e ON e.cin = 'TESTCOM1' SET b.created_by = e.id WHERE c.nom_complet = 'TEST Charge Bureau' AND c.is_charge = 1");
// Client commercial du commercial de test, avec un bon commercial (BCL) et un avoir.
await db.query("DELETE b FROM bons_sortie b JOIN contacts c ON c.id = b.client_id WHERE c.nom_complet = 'TEST Client Commercial'");
await db.query("DELETE a FROM avoirs_client a JOIN contacts c ON c.id = a.client_id WHERE c.nom_complet = 'TEST Client Commercial'");
await db.query("DELETE FROM contacts WHERE nom_complet = 'TEST Client Commercial'");
if (!process.argv.includes('--delete')) {
  const [[com]] = await db.query("SELECT id FROM employees WHERE cin = 'TESTCOM1'");
  const [[pdg]] = await db.query("SELECT id FROM employees WHERE role = 'PDG' AND deleted_at IS NULL ORDER BY id LIMIT 1");
  const [client] = await db.query("INSERT INTO contacts (nom_complet, type, is_commercial, commercial_id, created_by, solde) VALUES ('TEST Client Commercial', 'Client', 1, ?, ?, 0)", [com.id, pdg.id]);
  await db.query("INSERT INTO bons_sortie (date_creation, client_id, montant_total, statut, is_commercial, commercial_id, created_by) VALUES (NOW(), ?, 750, 'En attente', 1, ?, ?)", [client.insertId, com.id, pdg.id]);
  await db.query("INSERT INTO avoirs_client (date_creation, client_id, montant_total, statut, created_by) VALUES (NOW(), ?, 120, 'En attente', ?)", [client.insertId, com.id]);
}
await db.commit();
await db.end();
console.log('OK');
