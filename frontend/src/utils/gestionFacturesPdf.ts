import { INVOICE_LABELS, type ManagedInvoice, type InvoiceItem } from '../store/api/gestionFacturesApi';

const amount = (n: unknown) => Number(n || 0).toLocaleString('fr-MA', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace(/\u202f/g, ' ');
const quantity = (n: unknown) => Number(n || 0).toLocaleString('fr-MA', { maximumFractionDigits: 6 });
const date = (v: string | null) => v ? v.slice(0, 10).split('-').reverse().join('/') : '—';
const node = (tag: string, text = '', css = '') => { const el = document.createElement(tag); el.textContent = text; el.style.cssText = css; return el; };

export function invoiceTaxGroups(items: InvoiceItem[]) {
  const groups = new Map<number, { rate: number; ht: number; tva: number }>();
  for (const item of items) {
    const rate = Number(item.tva_pct), current = groups.get(rate) || { rate, ht: 0, tva: 0 };
    current.ht += Number(item.total_ht || 0); current.tva += Number(item.total_tva || 0); groups.set(rate, current);
  }
  return [...groups.values()].sort((a, b) => a.rate - b.rate);
}

/** Render individual A4 pages, preserving Arabic glyph shaping and keeping legal details on every page. */
export async function generateManagedInvoicePdf(documentData: ManagedInvoice): Promise<Blob> {
  const [{ default: JsPDF }, { default: html2canvas }] = await Promise.all([import('jspdf'), import('html2canvas')]);
  const pdf = new JsPDF({ unit: 'mm', format: 'a4', compress: true });
  const holder = node('div', '', 'position:fixed;left:-12000px;top:0;width:794px;background:white;');
  document.body.append(holder);
  const doc = documentData, company = doc.societe, contact = doc.contact;
  const purchase = doc.type === 'achat' || doc.type === 'avoir_achat';
  let page = node('div'), content = node('div'), body = node('tbody');
  const pages: HTMLElement[] = [];
  const footerText = [company.raison_sociale, `${company.adresse}, ${company.ville}`, `ICE ${company.ice} · IF ${company.if_fiscal} · TP ${company.taxe_professionnelle}`, `RC ${company.rc} (${company.rc_ville})`, company.cnss ? `CNSS ${company.cnss}` : '', company.forme_juridique || '', company.capital ? `Capital ${company.capital} DH` : '', company.telephone || '', company.email || '', company.rib ? `RIB ${company.rib}` : '', company.site_web || ''].filter(Boolean).join(' · ');
  const makePage = () => {
    page = node('section', '', 'position:relative;box-sizing:border-box;width:794px;height:1123px;padding:34px 34px 125px;background:white;color:#0f172a;font-family:Arial,sans-serif;font-size:12px;line-height:1.45;');
    holder.append(page); pages.push(page);
    const header = node('div', '', 'display:flex;justify-content:space-between;gap:20px;border-bottom:3px solid #1e3a5f;padding-bottom:14px;');
    const identity = node('div', '', 'display:flex;gap:12px;align-items:center;min-width:0;flex:1;');
    if (company.logo_data_url) { const image = new Image(); image.src = company.logo_data_url; image.style.cssText = 'width:70px;height:64px;object-fit:contain;'; identity.append(image); }
    const name = node('div'); name.append(node('strong', company.raison_sociale, 'display:block;font-size:19px;line-height:1.2;overflow-wrap:anywhere;'), node('div', `${company.adresse}\n${company.ville}`, 'font-size:11px;white-space:pre-line;margin-top:5px;overflow-wrap:anywhere;')); identity.append(name);
    const title = node('div', '', 'text-align:right;flex:0 0 235px;'); title.append(node('h1', INVOICE_LABELS[doc.type].toLocaleUpperCase('fr'), 'font-size:19px;margin:0 0 6px;line-height:1.25;'), node('strong', doc.numero || 'BROUILLON', 'font-size:14px;'), node('div', `Date : ${date(doc.date_document)}${doc.date_echeance ? `\nÉchéance : ${date(doc.date_echeance)}` : ''}`, 'white-space:pre-line;margin-top:5px;'));
    header.append(identity, title); page.append(header);
    const party = node('div', '', 'display:grid;grid-template-columns:1fr 1fr;gap:20px;padding:15px 0;border-bottom:1px solid #cbd5e1;margin-bottom:16px;');
    const seller = node('div'); seller.append(node('div', purchase ? 'FOURNISSEUR / VENDEUR' : 'CLIENT / ACHETEUR', 'font-size:10px;font-weight:bold;letter-spacing:1px;color:#475569;margin-bottom:4px;'), node('strong', contact.nom, 'display:block;font-size:14px;'), node('div', contact.adresse, 'white-space:pre-line;overflow-wrap:anywhere;'), node('div', [contact.ice ? `ICE : ${contact.ice}` : '', contact.if_fiscal ? `IF : ${contact.if_fiscal}` : '', contact.taxe_professionnelle ? `TP : ${contact.taxe_professionnelle}` : '', contact.rc ? `RC : ${contact.rc}${contact.rc_ville ? ` (${contact.rc_ville})` : ''}` : '', contact.telephone || '', contact.email || ''].filter(Boolean).join(' · '), 'font-size:10px;overflow-wrap:anywhere;'));
    const terms = node('div', '', 'font-size:11px;'); terms.append(node('strong', purchase ? `Acheteur : ${company.raison_sociale}` : `Vendeur : ${company.raison_sociale}`, 'display:block;margin-bottom:5px;'), node('div', `Règlement : ${doc.mode_paiement || 'Non renseigné'}`));
    if (doc.reference_externe) terms.append(node('div', `Référence externe : ${doc.reference_externe}`, 'overflow-wrap:anywhere;'));
    if (doc.source_numero) terms.append(node('div', `Document d’origine : ${doc.source_numero}`, 'overflow-wrap:anywhere;'));
    if (doc.type === 'devis') terms.append(node('div', 'Devis — document non comptable', 'color:#475569;margin-top:4px;'));
    if (doc.type === 'livraison') terms.append(node('div', 'Bon de livraison — document non comptable', 'color:#475569;margin-top:4px;'));
    party.append(seller, terms); page.append(party);
    content = node('div'); page.append(content);
    const table = node('table', '', 'width:100%;border-collapse:collapse;table-layout:fixed;font-size:11px;');
    const head = node('thead'), tr = node('tr');
    for (const [text, width, align] of [['Référence', '80px', 'left'], ['Désignation', '', 'left'], ['Unité', '42px', 'left'], ['Qté', '45px', 'right'], ['PU HT', '68px', 'right'], ['Rem. %', '44px', 'right'], ['TVA %', '44px', 'right'], ['Total HT', '76px', 'right']]) tr.append(node('th', text, `background:#e8eef5;padding:8px 5px;border-bottom:1px solid #94a3b8;text-align:${align};${width ? `width:${width};` : ''}`));
    head.append(tr); table.append(head); body = node('tbody'); table.append(body); content.append(table);
    const footer = node('footer', '', 'position:absolute;bottom:25px;left:34px;right:34px;border-top:1px solid #94a3b8;padding-top:8px;font-size:9px;color:#475569;');
    footer.append(node('div', footerText, 'overflow-wrap:anywhere;line-height:1.5;')); page.append(footer);
    if (doc.statut !== 'valide') {
      const watermark = node('div', doc.statut === 'annule' ? 'ANNULÉ' : 'BROUILLON', 'position:absolute;top:480px;left:80px;right:80px;text-align:center;transform:rotate(-28deg);font-size:68px;letter-spacing:8px;color:rgba(100,116,139,.13);pointer-events:none;'); page.append(watermark);
    }
  };
  const fits = () => content.getBoundingClientRect().bottom <= page.getBoundingClientRect().top + 985;
  try {
    await document.fonts.ready;
    makePage();
    for (const item of doc.items) {
      const row = node('tr');
      const values = [item.reference_impression, item.designation, item.unit_name || 'u', quantity(item.quantite), amount(item.prix_unitaire), quantity(item.remise_pct), quantity(item.tva_pct), amount(item.total_ht)];
      for (const [index, value] of values.entries()) row.append(node('td', value, `padding:9px 5px;border-bottom:1px solid #e2e8f0;vertical-align:top;overflow-wrap:anywhere;${index > 2 ? 'text-align:right;' : ''}`));
      body.append(row);
      if (!fits() && body.children.length > 1) { row.remove(); makePage(); body.append(row); }
      if (!fits()) throw new Error('Une désignation est trop longue pour une page. Réduisez le texte de cette ligne.');
    }
    const totals = node('div', '', 'display:flex;justify-content:space-between;gap:24px;margin-top:22px;break-inside:avoid;');
    const taxes = node('div', '', 'font-size:11px;'); taxes.append(node('strong', 'Détail de la TVA', 'display:block;margin-bottom:6px;'));
    for (const group of invoiceTaxGroups(doc.items)) taxes.append(node('div', `${quantity(group.rate)} % · Base ${amount(group.ht)} DH · TVA ${amount(group.tva)} DH`, 'margin:3px 0;'));
    const sums = node('div', '', 'min-width:230px;font-size:13px;'); sums.append(node('div', `Total HT : ${amount(doc.total_ht)} DH`, 'margin:4px 0;text-align:right;'), node('div', `Total TVA : ${amount(doc.total_tva)} DH`, 'margin:4px 0;text-align:right;'), node('div', `TOTAL TTC : ${amount(doc.total_ttc)} DH`, 'margin-top:10px;padding:12px;background:#1e3a5f;color:white;font-weight:bold;text-align:right;'));
    totals.append(taxes, sums); content.append(totals); if (!fits()) { totals.remove(); makePage(); content.append(totals); }
    const notes = [['Conditions', doc.conditions], ['Exonération / régime fiscal', doc.motif_exoneration], ['Observations', doc.notes]];
    for (const [label, value] of notes) {
      if (!value) continue;
      // Bound each paragraph so long notes can continue on additional pages.
      const words = value.split(/\s+/); let chunk = '';
      for (const word of words) {
        if (chunk.length + word.length > 450) { appendNote(label, chunk); chunk = ''; }
        chunk += (chunk ? ' ' : '') + word;
      }
      if (chunk) appendNote(label, chunk);
    }
    function appendNote(label: string, value: string) {
      const block = node('div', '', 'margin-top:16px;overflow-wrap:anywhere;'); block.append(node('strong', label, 'display:block;margin-bottom:4px;font-size:11px;'), node('p', value, 'white-space:pre-line;margin:0;font-size:11px;'));
      content.append(block); if (!fits()) { block.remove(); makePage(); content.append(block); }
    }
    for (const [index, current] of pages.entries()) {
      current.querySelector('footer')?.append(node('div', `${INVOICE_LABELS[doc.type]} · ${doc.numero || 'Brouillon'} · Page ${index + 1} / ${pages.length}`, 'margin-top:5px;text-align:right;'));
      await Promise.all(Array.from(current.querySelectorAll('img')).map(image => image.decode().catch(() => {})));
      const canvas = await html2canvas(current, { scale: 1.6, backgroundColor: '#ffffff', logging: false, scrollX: 0, scrollY: 0, windowWidth: 794, windowHeight: 1123, onclone: (_document, cloned) => { if (cloned.parentElement) { cloned.parentElement.style.left = '0'; cloned.parentElement.style.top = '0'; cloned.parentElement.style.position = 'absolute'; } } });
      if (index) pdf.addPage(); pdf.addImage(canvas.toDataURL('image/jpeg', .94), 'JPEG', 0, 0, 210, 297, undefined, 'FAST');
    }
    return pdf.output('blob');
  } finally { holder.remove(); }
}

export async function downloadManagedInvoicePdf(doc: ManagedInvoice) {
  const blob = await generateManagedInvoicePdf(doc), url = URL.createObjectURL(blob), link = document.createElement('a');
  link.href = url; link.download = `${INVOICE_LABELS[doc.type]}-${doc.numero || 'brouillon'}.pdf`.replace(/[\\/:*?"<>|]/g, '-'); link.click(); window.setTimeout(() => URL.revokeObjectURL(url), 30000);
}
