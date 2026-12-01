import type { CountFinalReport, CountSummaryItem } from '../store/api/inventoryCountingApi';
import { inventoryCountAmounts } from './inventoryCountAmounts';
import { BOUKIR_DOCUMENT_LOGO_URL } from '../../../shared/documentBranding.js';

const money = (value: number) => value.toLocaleString('fr-MA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const priceLabel = (value: number) => value.toLocaleString('fr-MA', { minimumFractionDigits: 2, maximumFractionDigits: 6 });
const quantity = (value: number) => value.toLocaleString('fr-MA', { maximumFractionDigits: 3 });
export const purchasePriceSourceLabel = (item: CountSummaryItem) => ({ snapshot: 'Snapshot', commande: 'Bon commande', product: 'Fiche produit' }[item.prix_achat_source || 'product']);

function element(tag: string, text = '', style = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  node.style.cssText = style;
  return node;
}

async function productImage(url: string): Promise<string | null> {
  try {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    const loaded = new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error('Image timeout')), 8000);
      image.onload = () => { window.clearTimeout(timer); resolve(); };
      image.onerror = () => { window.clearTimeout(timer); reject(new Error('Image unavailable')); };
    });
    image.src = url;
    await loaded;
    const canvas = document.createElement('canvas'); canvas.width = 144; canvas.height = 144;
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.fillStyle = '#ffffff'; context.fillRect(0, 0, 144, 144);
    const scale = Math.min(144 / image.naturalWidth, 144 / image.naturalHeight);
    const w = image.naturalWidth * scale, h = image.naturalHeight * scale;
    context.drawImage(image, (144 - w) / 2, (144 - h) / 2, w, h);
    return canvas.toDataURL('image/jpeg', 0.85);
  } catch { return null; }
}

export async function generateInventoryCountPdf(report: CountFinalReport, showPrices: boolean): Promise<Blob> {
  const [{ default: JsPDF }, { default: html2canvas }] = await Promise.all([import('jspdf'), import('html2canvas')]);
  const pdf = new JsPDF({ unit: 'mm', format: 'a4', compress: true });
  const holder = element('div', '', 'position:fixed;left:-12000px;top:0;width:794px;background:#fff;color:#0f172a;font-family:Arial,sans-serif;');
  document.body.appendChild(holder);
  const images = new Map<string, string | null>();
  const urls = [...new Set(report.items.map(item => item.image_url).filter((url): url is string => Boolean(url)))];
  try {
    // Bound decoding and network concurrency for large full-session exports.
    for (let offset = 0; offset < urls.length; offset += 6) {
      await Promise.all(urls.slice(offset, offset + 6).map(async url => images.set(url, await productImage(url))));
    }
    let pageNumber = 0;
    let page = element('div'), body = element('tbody'), table = document.createElement('table');
    const makePage = () => {
      page = element('div', '', 'box-sizing:border-box;width:794px;height:1123px;padding:32px;background:white;');
      holder.replaceChildren(page);
      const logo = document.createElement('img');
      logo.src = BOUKIR_DOCUMENT_LOGO_URL; logo.alt = 'Boukir Diamond Construction';
      logo.style.cssText = 'display:block;width:96px;height:80px;object-fit:contain;margin:0 0 10px;';
      page.append(logo);
      page.append(element('h1', report.session.title, 'font-size:22px;line-height:28px;margin:0 0 8px;overflow-wrap:anywhere;'));
      const date = new Date(report.generated_at).toLocaleString('fr-MA', { timeZone: 'Africa/Casablanca' });
      page.append(element('p', `Quantités finales par produit / variante · ${report.session.is_closed ? 'Comptage clôturé' : 'Comptage ouvert - état actuel'}\nÉdité le ${date}`, 'white-space:pre-line;font-size:11px;color:#475569;line-height:17px;margin:0 0 18px;'));
      table = document.createElement('table'); table.style.cssText = 'width:100%;border-collapse:collapse;table-layout:fixed;font-size:12px;';
      const head = document.createElement('thead'), tr = document.createElement('tr');
      const columns = [['Image', '60px'], ['Référence', '65px'], ['Produit / variante', ''], ['Quantité', '70px'], ...(showPrices ? [['Prix achat (DH)', '75px'], ['Montant (DH)', '85px'], ['Montant cumulé (DH)', '95px']] : [])];
      for (const [label, width] of columns) tr.append(element('th', label, `padding:9px 6px;background:#eef2ff;border-bottom:1px solid #c7d2fe;text-align:left;font-size:11px;${width ? `width:${width};` : ''}`));
      head.append(tr); table.append(head); body = document.createElement('tbody'); table.append(body); page.append(table);
    };
    const capture = async () => {
      // Wait for the already embedded data images to finish decoding.
      await Promise.all(Array.from(page.querySelectorAll('img')).map(img => img.decode().catch(() => {})));
      const footer = element('p', `Comptage #${report.session.id} · Page ${pageNumber + 1}`, 'position:absolute;bottom:20px;left:32px;font-size:10px;color:#64748b;margin:0;');
      page.style.position = 'relative'; page.append(footer);
      const canvas = await html2canvas(page, { scale: 1.5, useCORS: true, backgroundColor: '#ffffff', logging: false,
        scrollX: 0, scrollY: 0, windowWidth: 794, windowHeight: 1123,
        onclone: (_document, cloned) => {
          // Capture in page coordinates regardless of the app's scroll position
          // or the offscreen container's position in the live document.
          const parent = cloned.parentElement;
          if (parent) { parent.style.position = 'absolute'; parent.style.left = '0'; parent.style.top = '0'; }
        },
      });
      if (pageNumber++) pdf.addPage();
      pdf.addImage(canvas.toDataURL('image/jpeg', 0.9), 'JPEG', 0, 0, 210, 297, undefined, 'FAST');
    };
    makePage();
    const amounts = inventoryCountAmounts(report.items);
    for (const [index, item] of report.items.entries()) {
      const line = amounts.rows[index];
      const row = document.createElement('tr');
      const addCell = (text = '', style = '') => { const td = element('td', text, `padding:8px 6px;border-bottom:1px solid #e2e8f0;vertical-align:middle;overflow-wrap:anywhere;${style}`); row.append(td); return td; };
      const imageCell = addCell('', 'text-align:center;');
      const data = item.image_url ? images.get(item.image_url) : null;
      if (data) { const image = document.createElement('img'); image.src = data; image.style.cssText = 'width:50px;height:50px;object-fit:contain;'; imageCell.append(image); }
      else imageCell.append(element('span', 'Sans image', 'font-size:9px;color:#94a3b8;'));
      addCell(item.reference || String(item.product_id), 'font-size:11px;');
      const description = addCell(item.designation, 'line-height:17px;');
      if (item.variant_name) description.append(element('div', item.variant_name, 'font-weight:bold;color:#4338ca;margin-top:4px;'));
      addCell(`${quantity(item.quantity)} ${item.base_unit || 'u'}`, 'text-align:right;font-weight:bold;');
      if (showPrices) {
        const price = addCell(item.prix_achat == null ? '—' : priceLabel(item.prix_achat), 'text-align:right;');
        if (item.prix_achat != null) price.append(element('div', purchasePriceSourceLabel(item), 'font-size:8px;color:#64748b;margin-top:3px;'));
        addCell(line.amount == null ? '—' : money(line.amount), 'text-align:right;');
        addCell(`${money(line.cumulative)}${line.partial ? ' *' : ''}`, 'text-align:right;font-weight:bold;');
      }
      body.append(row);
      if (table.offsetTop + table.offsetHeight > 1010 && body.children.length > 1) {
        row.remove(); await capture(); makePage(); body.append(row);
      }
    }
    const { total, missing } = amounts;
    const summary = element('div', `${report.items.length} produit(s) / variante(s)${showPrices ? ` · Valorisation : ${money(total)} DH${missing ? ` · ${missing} article(s) sans prix\n* Cumul partiel : les articles sans prix sont exclus.` : ''}` : ''}`, 'padding:14px 8px;font-size:12px;font-weight:bold;text-align:right;background:#f8fafc;margin-top:12px;white-space:pre-line;');
    page.append(summary);
    if (summary.offsetTop + summary.offsetHeight > 1040) { summary.remove(); await capture(); makePage(); page.append(summary); }
    await capture();
    return pdf.output('blob');
  } finally { holder.remove(); }
}
