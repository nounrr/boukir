import type { CountFinalReport } from '../store/api/inventoryCountingApi';
import { inventoryCountAmounts } from './inventoryCountAmounts';
import { BOUKIR_DOCUMENT_LOGO_URL } from '../../../shared/documentBranding.js';

const money = (value: number) => value.toLocaleString('fr-MA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const price = (value: number) => value.toLocaleString('fr-MA', { minimumFractionDigits: 2, maximumFractionDigits: 6 });
const quantity = (value: number) => value.toLocaleString('fr-MA', { maximumFractionDigits: 3 });

export async function printInventoryCount(popup: Window, report: CountFinalReport, showPrices: boolean) {
  if (popup.closed) return;
  const doc = popup.document;
  doc.open();
  doc.write(`<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>Comptage inventaire</title>
    <style>
      *{box-sizing:border-box}body{margin:24px;font-family:Arial,sans-serif;color:#0f172a;font-size:12px}
      h1{font-size:22px;margin:8px 0}p{line-height:1.5}.brand{font-weight:bold;color:#4338ca}
      .meta{color:#475569;margin-bottom:20px;white-space:pre-line}.toolbar{display:flex;align-items:center;gap:16px;margin-bottom:24px}
      button{border:0;border-radius:6px;background:#4338ca;color:white;padding:10px 18px;font:inherit;cursor:pointer}
      table{width:100%;border-collapse:collapse;table-layout:fixed}th,td{padding:8px 6px;border-bottom:1px solid #cbd5e1;vertical-align:middle;overflow-wrap:anywhere}
      th{text-align:left;background:#eef2ff;font-size:11px}td img{width:54px;height:54px;object-fit:contain}
      .numeric{text-align:right;font-variant-numeric:tabular-nums}.variant{margin-top:4px;font-weight:bold;color:#4338ca}
      .missing{font-size:10px;color:#64748b}.total{text-align:right;font-weight:bold;margin-top:16px;padding:12px;background:#f8fafc}
      thead{display:table-header-group}tr{break-inside:avoid;page-break-inside:avoid}
      @page{size:A4 portrait;margin:12mm}@media print{body{margin:0}.toolbar{display:none}th{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
    </style></head><body></body></html>`);
  doc.close();
  doc.title = `Comptage #${report.session.id} - ${report.session.title}`;
  const node = (tag: string, text = '', className = '') => {
    const el = doc.createElement(tag); el.textContent = text; el.className = className; return el;
  };
  const toolbar = node('div', '', 'toolbar');
  const print = node('button', 'Imprimer'); print.setAttribute('type', 'button');
  print.addEventListener('click', () => { popup.focus(); popup.print(); });
  toolbar.append(print, node('span', 'Choisissez votre imprimante ou « Enregistrer en PDF ».'));
  const logo = doc.createElement('img');
  logo.src = BOUKIR_DOCUMENT_LOGO_URL; logo.alt = 'Boukir Diamond Construction';
  logo.style.cssText = 'display:block;width:96px;height:80px;object-fit:contain;margin-bottom:12px;';
  doc.body.append(toolbar, logo, node('h1', report.session.title));
  doc.body.append(node('p', `Comptage #${report.session.id} · ${report.session.is_closed ? 'Clôturé' : 'Ouvert - état actuel'}\nQuantités totales cumulées par produit / variante · ${new Date(report.generated_at).toLocaleString('fr-MA', { timeZone: 'Africa/Casablanca' })}`, 'meta'));
  const table = doc.createElement('table'), head = doc.createElement('thead'), body = doc.createElement('tbody');
  const header = doc.createElement('tr');
  const columns = [['Image', '62px'], ['Référence', '70px'], ['Produit / variante', ''], ['Quantité', '82px'], ...(showPrices ? [['Prix achat (DH)', '85px'], ['Montant (DH)', '90px'], ['Montant cumulé (DH)', '100px']] : [])];
  for (const [label, width] of columns) { const th = node('th', label); th.setAttribute('scope', 'col'); if (width) th.style.width = width; header.append(th); }
  head.append(header); table.append(head, body); doc.body.append(table);
  const amounts = inventoryCountAmounts(report.items);
  for (const [index, item] of report.items.entries()) {
    const line = amounts.rows[index];
    const row = doc.createElement('tr'), imageCell = node('td');
    if (item.image_url) {
      const image = doc.createElement('img'); image.alt = item.variant_name || item.designation; image.src = item.image_url;
      image.addEventListener('error', () => imageCell.replaceChildren(node('span', 'Sans image', 'missing')), { once: true });
      imageCell.append(image);
    } else imageCell.append(node('span', 'Sans image', 'missing'));
    const description = node('td', item.designation);
    if (item.variant_name) description.append(node('div', item.variant_name, 'variant'));
    row.append(imageCell, node('td', item.reference || String(item.product_id)), description,
      node('td', `${quantity(item.quantity)} ${item.base_unit || 'u'}`, 'numeric'));
    if (showPrices) row.append(node('td', item.prix_achat == null ? '—' : price(item.prix_achat), 'numeric'),
      node('td', line.amount == null ? '—' : money(line.amount), 'numeric'),
      node('td', `${money(line.cumulative)}${line.partial ? ' *' : ''}`, 'numeric'));
    body.append(row);
  }
  const { total, missing } = amounts;
  doc.body.append(node('p', `${report.items.length} produit(s) / variante(s)${showPrices ? ` · Total achat cumulé : ${money(total)} DH${missing ? ` · ${missing} article(s) sans prix` : ''}` : ''}`, 'total'));
  if (showPrices && missing) doc.body.append(node('p', '* Cumul partiel : les articles sans prix sont exclus.', 'missing'));
  // Wait for pictures before opening the print dialog. Keep the preview usable
  // if a file is missing or slow, with a bounded wait for the whole document.
  await Promise.all(Array.from(doc.images).map(image => new Promise<void>(resolve => {
    if (image.complete) return resolve();
    const timer = window.setTimeout(() => { if (!image.complete) image.parentElement?.replaceChildren(node('span', 'Image indisponible', 'missing')); resolve(); }, 10_000);
    const finish = () => { window.clearTimeout(timer); resolve(); };
    image.addEventListener('load', finish, { once: true }); image.addEventListener('error', finish, { once: true });
  })));
  await doc.fonts.ready;
  if (!popup.closed) { popup.focus(); popup.print(); }
}
