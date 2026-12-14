import { getCommercialBonLabel } from '../../../shared/bonCommercialLabel.js';
/* ThermalPrintModal.tsx — conserve ton design, logo net en base64 */
import React, { useMemo, useRef, useState, useEffect } from 'react';
import { X, Printer } from 'lucide-react';
// Le logo doré, en noir : une imprimante thermique n'imprime que le noir (le doré sortirait pâle).
import logo from './logo-gold-thermal.png';
import logo1 from './logo1WB.png';
import { getBonNumeroDisplay } from '../utils/numero';
import BonBarcode from './BonBarcode';
import BonQrCode from './BonQrCode';

interface ThermalPrintModalProps {
  isOpen: boolean;
  onClose: () => void;
  bon: any;
  type: 'Commande' | 'Sortie' | 'Comptant' | 'Devis' | 'AvoirClient' | 'AvoirFournisseur' | 'Avoir' | 'Vehicule' | 'Ecommerce';
  contact?: any;
  items?: any[];
  products?: any[];
  embedded?: boolean;
  company?: 'DIAMOND' | 'MPC';
  withPrices?: boolean;
  promo?: boolean;
}

const normalizeDateInput = (raw: string) => {
  if (!raw) return '';
  // Si format MySQL 'YYYY-MM-DD HH:MM:SS', remplacer espace par 'T'
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(raw)) return raw.replace(' ', 'T');
  return raw;
};

const formatDateTime = (date: string) => {
  if (!date) return '';
  const d = new Date(normalizeDateInput(date));
  if (isNaN(d.getTime())) return '';
  return d.toLocaleDateString('fr-FR') + ' ' + d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
};

const getTypeLabel = (t: string, bon?: any) => {
  const commercialLabel = getCommercialBonLabel({ ...bon, type: t });
  if (commercialLabel) return commercialLabel.toLocaleUpperCase('fr-FR');
  if (t === 'Sortie' && Number(bon?.is_commercial) === 1) return 'BON COMMERCIAL';
  const isAvoirVendreFournisseur =
    t === 'Avoir' &&
    (bon?.vendre_au_fournisseur === 1 ||
      bon?.vendre_au_fournisseur === true ||
      String(bon?.vendre_au_fournisseur) === '1');

  if (isAvoirVendreFournisseur) return 'AVOIR VENDRE FOURNISSEUR';

  const map: Record<string, string> = {
    Commande: 'COMMANDE',
    Sortie: 'DEVIS',
    Comptant: 'DEVIS',
    Devis: 'DEVIS',
    Ecommerce: 'E-COMMERCE',
    AvoirClient: 'AVOIR CLIENT',
    Avoir: 'AVOIR CLIENT',
    AvoirFournisseur: 'AVOIR FOURNISSEUR',
    AvoirComptant: 'AVOIR COMPTANT',
    AvoirEcommerce: 'AVOIR E-COMMERCE',
    Charge: 'CHARGE',
    AvoirCharge: 'AVOIR CHARGE',
    Vehicule: 'BON VÉHICULE',
  };
  return map[t] ?? 'BON';
};

const isVendreAuFournisseur = (bon: any) =>
  bon?.vendre_au_fournisseur === 1 ||
  bon?.vendre_au_fournisseur === true ||
  String(bon?.vendre_au_fournisseur) === '1';

const parseBonItems = (bon: any, items: any[]): any[] => {
  if (Array.isArray(items) && items.length) return items;
  const raw = bon && (bon.items ?? bon.lignes);
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string') {
    try {
      const arr = JSON.parse(raw);
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  }
  return [];
};

// Format compact sans espace entre milliers et centaines
const formatNumber = (n: number) => {
  if (!Number.isFinite(n)) return '0';
  
  // Formatage sans espaces pour les milliers
  let formatted = '';
  if (n % 1 === 0) {
    // Nombre entier
    formatted = Math.floor(n).toString();
  } else {
    // Nombre avec décimales
    const parts = n.toFixed(2).replace('.', ',').split(',');
    // Supprime les zéros inutiles après la virgule
    const decimals = parts[1].replace(/0+$/, '');
    formatted = parts[0] + (decimals ? ',' + decimals : '');
  }
  
  return formatted;
};

const formatPromoPct = (pct: number) => {
  const p = Number(pct);
  if (!Number.isFinite(p) || p <= 0) return '0%';
  // Règle demandée:
  // - si la partie décimale > 0.5 => +1
  // - si = 0.5 => supprimer la virgule (donc garder l'entier inférieur)
  const base = Math.floor(p);
  const frac = p - base;
  const value = frac > 0.500000001 ? base + 1 : base;
  return `${value}%`;
};

// --- AJOUT: helpers pour convertir images en base64 et injecter dans la fenêtre d'impression ---
async function toDataUrl(src: string): Promise<string> {
  // Fonction robuste pour bundles (vite/webpack)
  const res = await fetch(src);
  const blob = await res.blob();
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result as string);
    reader.readAsDataURL(blob);
  });
}

function injectBase64IntoHtml(containerHtml: string, originalUrl: string, base64Url: string): string {
  // Remplace src="${originalUrl}" par src="${base64Url}" dans le HTML imprimé
  // Couvre src="..." et src='...'
  const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re1 = new RegExp(`src=["']${escape(originalUrl)}["']`, 'g');
  return containerHtml.replace(re1, `src="${base64Url}"`);
}

export const getThermalPrintCss = () => `
  /* --- Ton CSS initial, conservé --- */
  html, body { height: 100%; }
  body { 
    font-family: 'Courier New', monospace; 
    font-size: 10px; 
    line-height: 1.35; 
    margin: 0; padding: 0; 
    color: black; background: white; 
    text-align: center; 
    font-weight: bold;

    /* AJOUT pour netteté */
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
    image-rendering: crisp-edges;
    image-rendering: pixelated;
  }
  .thermal-container { width: 80mm; max-width: 100%; padding: 0; margin: 0 auto; text-align: center; position: relative; overflow: hidden; }
  img { display: block; margin: 0 auto 4px; width: 40%; height: auto; image-rendering: pixelated; }
  .thermal-header { text-align: center; border-bottom: 1px dashed #000; padding-bottom: 2mm; margin-bottom: 4mm; }
  .thermal-title { font-weight: bold; font-size: 13px; margin-bottom: 4mm; }
  .thermal-info {font-weight: bold; font-size: 13px; margin-bottom: 4mm; }
  .thermal-section { font-weight: bold; margin-top: 2mm; padding-top: 1mm; border-top: 1px dashed #000; }
  .thermal-row { font-weight: bold; display: flex; justify-content: center; gap: 8px; margin-bottom: 4mm; }
  .thermal-footer { font-weight: bold; text-align: center; font-size: 8px; margin-top: 3mm; border-top: 1px dashed #000; padding-top: 2mm; }
  .thermal-table { font-weight: bold; width: 100%; border-collapse: collapse; text-align: center; table-layout: fixed; border: 1px solid #000; }
  .thermal-table th, .thermal-table td { font-weight: bold; padding: 1mm 0.4mm; text-align: center; border: 1px solid #000; box-sizing: border-box; }
  .thermal-table thead tr { font-weight: bold; border-top: 1px solid #000; border-bottom: 1px solid #000; }
  .thermal-table tbody tr {font-size:14px; font-weight: bold; border-bottom: 1px solid #000; left; height:8mm }
  /* Ajustement des largeurs pour s'assurer que les nombres sont toujours visibles */
  .col-code { font-weight: bold; width: 12%; min-width: 12%; white-space: nowrap; font-size: 12px; }
  .col-designation { font-weight: bold; width: 27%; min-width: 27%; max-width: 27%; white-space: normal; word-break: break-word; text-align: center; overflow: hidden; }
  .col-unite { font-weight: bold; width: 10%; min-width: 10%; white-space: nowrap; text-align: center; overflow: hidden; border-left: 1px solid #000; font-size: 11px; }
  .col-qte,
  .col-unit,
  .col-total { font-weight: bold; white-space: nowrap; text-align: right; overflow: hidden; border-left: 1px solid #000; padding-left: 0.7mm !important; padding-right: 0.7mm !important; }
  .col-qte { width: 17%; min-width: 17%; font-size: 11px; }
  .col-promo { font-weight: bold; width: 9%; min-width: 9%; white-space: nowrap; text-align: center; overflow: visible; font-size: 12px; border-left: 1px solid #000; padding-left: 0.6mm !important; padding-right: 0.6mm !important; }
  .col-unit { width: 13%; min-width: 13%; font-size: 12px; }
  .col-total { width: 21%; min-width: 21%; font-size: 12px; }
  .thermal-table.with-promo .col-code { width: 11%; min-width: 11%; }
  .thermal-table.with-promo .col-designation { width: 23%; min-width: 23%; max-width: 23%; }
  .thermal-table.with-promo .col-unite { width: 9%; min-width: 9%; }
  .thermal-table.with-promo .col-qte { width: 14%; min-width: 14%; }
  .thermal-table.with-promo .col-promo { width: 8%; min-width: 8%; }
  .thermal-table.with-promo .col-unit { width: 15%; min-width: 15%; }
  .thermal-table.with-promo .col-total { width: 20%; min-width: 20%; }
  .thermal-table.no-prices .col-code { font-weight: bold; width: 20%; min-width: 20%; }
  .thermal-table.no-prices .col-designation { font-weight: bold; width: auto; max-width: 60%; white-space: normal; word-break: break-word; text-align: left; }
  .thermal-table.no-prices .col-unite { font-weight: bold; width: 20%; min-width: 20%; }
  .thermal-table.no-prices .col-qte { font-weight: bold; width: 20%; min-width: 20%; }
  .span-total{font-weight: bold; font-size: 16px; margin-top:4mm }

  @media print {
    @page { size: 80mm auto; margin: 0; } /* AJOUT: marge 0 pour éviter le rescaling */
    body { width: 80mm; margin: 0 !important; }
  }
`;

const ThermalPrintModal: React.FC<ThermalPrintModalProps> = ({
  isOpen,
  onClose,
  bon,
  type,
  contact,
  items = [],
  products = [],
  embedded = false,
  company,
  withPrices,
  promo,
}) => {
  const printRef = useRef<HTMLDivElement>(null);
  const [localCompanyType, setCompanyType] = useState<'DIAMOND' | 'MPC'>('DIAMOND');
  const [localPriceMode, setPriceMode] = useState<'WITH_PRICES' | 'WITHOUT_PRICES'>('WITH_PRICES');
  const [localUsePromo, setUsePromo] = useState<boolean>(false);
  const companyType = company ?? localCompanyType;
  const priceMode = withPrices === undefined ? localPriceMode : withPrices ? 'WITH_PRICES' : 'WITHOUT_PRICES';
  const usePromo = promo ?? localUsePromo;

  const logoCurrent = companyType === 'MPC' ? logo1 : logo;

  const findProductById = (id: any) => {
    if (!id) return undefined;
    const sid = String(id);
    return (products || []).find((p: any) => String(p?.id) === sid);
  };

  const parseMoney = (value: any): number => {
    if (value == null) return 0;
    if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
    const normalized = String(value).trim().replace(',', '.');
    const n = Number(normalized);
    return Number.isFinite(n) ? n : 0;
  };

  const toCents = (value: any): number => {
    const n = parseMoney(value);
    return Number.isFinite(n) ? Math.round(n * 100) : 0;
  };

  const getOriginalSalePrice = (it: any) => {
    const direct = it?.prix_original ?? it?.prixOriginal ?? it?.prix_vente ?? it?.prixVente;
    const directNum = parseMoney(direct);
    if (Number.isFinite(directNum) && directNum > 0) return directNum;

    const pid = it?.product_id ?? it?.produit_id ?? it?.id;
    const product = findProductById(pid);
    const p = product?.prix_vente ?? product?.prixVente ?? product?.price ?? product?.prix;
    const pn = parseMoney(p);
    return Number.isFinite(pn) && pn > 0 ? pn : 0;
  };

  // --- AJOUT: pré-conversion du logo courant en base64 pour fiabiliser l'impression ---
  const [logoBase64, setLogoBase64] = useState<string>('');
  useEffect(() => {
    let alive = true;
    toDataUrl(logoCurrent)
      .then((b64) => alive && setLogoBase64(b64))
      .catch(() => alive && setLogoBase64(''));
    return () => { alive = false; };
  }, [logoCurrent]);

  const parsedItems: any[] = useMemo(() => {
    const raw = parseBonItems(bon, items);
    // Merge items with same product + variant + prix_unitaire into single lines
    const map = new Map<string, any>();
    const result: any[] = [];
    for (const it of raw) {
      const pu = parseFloat(it.prix_unitaire ?? it.prix ?? it.price ?? 0);
      const key = `${it.product_id ?? it.produit_id ?? it.id ?? ''}:${it.variant_id ?? it.variantId ?? ''}:${it.unit_id ?? it.unite_id ?? it.uniteId ?? 'base'}:${pu}`;
      const existing = map.get(key);
      if (existing) {
        existing.quantite = (parseFloat(existing.quantite ?? existing.qty ?? 0) || 0) + (parseFloat(it.quantite ?? it.qty ?? 0) || 0);
      } else {
        const merged = { ...it };
        map.set(key, merged);
        result.push(merged);
      }
    }
    return result;
  }, [bon, items]);

  const totals = useMemo(() => {
    let total = 0;
    for (const it of parsedItems) {
      const q = parseFloat(it.quantite ?? it.qty ?? 0) || 0;
      const pu = parseFloat(it.prix_unitaire ?? it.prix ?? it.price ?? 0) || 0;
      total += q * pu;
    }
    return { total };
  }, [parsedItems]);

  // Toujours afficher téléphone/adresse livraison si présents, même sans contact
  const isSupplierDocument = useMemo(
    () => type === 'Commande' || type === 'AvoirFournisseur' || ((type === 'Sortie' || type === 'Avoir') && isVendreAuFournisseur(bon)),
    [bon, type]
  );

  const contactSociete = useMemo(() => {
    if (typeof contact?.societe === 'string' && contact.societe.trim()) return contact.societe.trim();
    if (typeof bon?.fournisseur_societe === 'string' && bon.fournisseur_societe.trim()) return bon.fournisseur_societe.trim();
    if (typeof bon?.client_societe === 'string' && bon.client_societe.trim()) return bon.client_societe.trim();
    return '';
  }, [bon, contact]);

  const contactPersonName = useMemo(() => {
    if (contact?.nom_complet || contact?.nom || contact?.name) return contact.nom_complet || contact.nom || contact.name || '';
    return bon?.fournisseur_nom || bon?.client_nom || '';
  }, [bon, contact]);

  const contactRef = useMemo(() => {
    const directRef = contact?.reference;
    if (directRef != null && String(directRef).trim()) return String(directRef).trim();
    if (contact?.id != null && Number(contact.id) > 0) return String(contact.id);

    if (type === 'Commande' || type === 'AvoirFournisseur' || ((type === 'Sortie' || type === 'Avoir') && isVendreAuFournisseur(bon))) {
      return String(bon?.fournisseur_id ?? bon?.contact_id ?? '').trim();
    }
    if (type === 'Comptant' || type === 'Vehicule') {
      return '';
    }
    const ecommerceRaw = bon?.ecommerce_raw ?? bon;
    return String(ecommerceRaw?.user_id ?? ecommerceRaw?.contact_id ?? bon?.client_id ?? bon?.contact_id ?? '').trim();
  }, [bon, contact, type]);

  const contactRefLabel = isSupplierDocument ? 'No fournisseur' : 'No client';

  const tel = useMemo(() => {
    const raw = bon?.phone ?? bon?.tel ?? bon?.telephone ?? contact?.telephone ?? contact?.tel ?? '';
    return raw ? String(raw).trim() : '';
  }, [bon, contact]);

  const adrLiv = useMemo(() => {
    const raw = bon?.adresse_livraison || bon?.adresseLivraison || '';
    return raw ? String(raw).trim() : '';
  }, [bon]);

  const hasRightInfo = Boolean((contactSociete && contactSociete.trim()) || (contactPersonName && contactPersonName.trim()) || (contactRef && contactRef.trim()) || tel || adrLiv);

  const isAvoir = ['AvoirClient', 'AvoirFournisseur', 'Avoir', 'AvoirComptant'].includes(type);

  const MIN_ROWS = 5;
  const padCount = Math.max(0, MIN_ROWS - parsedItems.length);
  const padKeys = useMemo(
    () => Array.from({ length: padCount }, () => `pad-${Math.random().toString(36).slice(2)}`),
    [padCount]
  );
  const getItemKey = (it: any) =>
    String(
      it.id ??
      it.code ??
      it.sku ??
      it.ref ??
      it.designation ??
      it.libelle ??
      it.name ??
      `${it.prix_unitaire ?? it.prix ?? it.price ?? ''}-${it.quantite ?? it.qty ?? ''}`
    );

  const getItemDesignation = (it: any) => {
    const base = String(it?.designation ?? it?.designation_custom ?? it?.libelle ?? it?.name ?? '').trim();
    const productId = it?.product_id ?? it?.produit_id ?? it?.id;
    const variantId = it?.variant_id ?? it?.variantId;
    let variantName = String(it?.variant_name ?? it?.variant ?? it?.variantLabel ?? '').trim();

    if (!variantName && variantId) {
      const product = findProductById(productId);
      const variant = Array.isArray(product?.variants)
        ? product.variants.find((v: any) => String(v?.id) === String(variantId))
        : null;
      variantName = String(variant?.variant_name ?? variant?.name ?? '').trim();
    }

    if (base && variantName) return `${base} - ${variantName}`;
    return base || variantName || '-';
  };

  const getItemUnitLabel = (it: any) => {
    // Les endpoints des bons renvoient déjà le libellé de l'unité sur la
    // ligne. L'utiliser en priorité permet d'imprimer immédiatement, sans
    // attendre le chargement asynchrone de tout le catalogue produits.
    const directLabel =
      it?.unite ??
      it?.unit_name ??
      it?.unit?.unit_name ??
      it?.unit?.name;
    if (directLabel != null && String(directLabel).trim()) {
      return String(directLabel).trim();
    }

    const unitId = it?.unit_id ?? it?.unite_id ?? it?.uniteId;
    const product = findProductById(it?.product_id ?? it?.produit_id);
    if (unitId && Array.isArray(product?.units)) {
      const matchedUnit = product.units.find((unit: any) => String(unit?.id) === String(unitId));
      if (matchedUnit?.unit_name) return String(matchedUnit.unit_name);
    }

    const baseUnit = it?.base_unit ?? product?.base_unit;
    return baseUnit != null ? String(baseUnit).trim() : '';
  };

  const handlePrint = async () => {
    if (!printRef.current) return;

    const printCss = getThermalPrintCss();
    const printContent = printRef.current.innerHTML;

    // --- AJOUT: injecter la version base64 du logo dans le HTML imprimé ---
    const contentWithLogo =
      logoBase64 ? injectBase64IntoHtml(printContent, logoCurrent, logoBase64) : printContent;

    const w = window.open('', '_blank');
    if (!w) return;

    const html = `
      <!doctype html>
      <html>
        <head>
          <meta charset="utf-8"/>
          <meta name="viewport" content="width=device-width, initial-scale=1"/>
          <title>Print</title>
          <style>${printCss}</style>
        </head>
        <body>
          <div class="thermal-container">${contentWithLogo}</div>
        </body>
      </html>
    `;

    w.document.open();
    w.document.write(html);
    w.document.close();

    const onReady = () => {
      const imgs = Array.from(w.document.images);
      if (imgs.length === 0) { w.focus(); w.print(); return; }
      let loaded = 0;
      const done = () => { loaded += 1; if (loaded >= imgs.length) { w.focus(); w.print(); } };
      imgs.forEach((im: HTMLImageElement) => {
        if (im.complete) done();
        else {
          im.addEventListener('load', done, { once: true });
          im.addEventListener('error', done, { once: true });
        }
      });
    };

    if (w.document.readyState === 'complete') onReady();
    else w.addEventListener('load', onReady);
  };

  if (!isOpen) return null;

  const preview = (
          <div
            ref={printRef} data-print-root
            className="mt-6 mb-6 p-3 border border-gray-300 mx-auto bg-white"
            style={{ width: '80mm', fontSize: '10px', fontFamily: 'Courier New, monospace', fontWeight: 'bold', tableLayout: 'fixed', position: 'relative', overflow: 'hidden' }}
          >
            {isAvoir && (
              <div style={{
                position: 'absolute',
                top: '50%',
                left: '50%',
                transform: 'translate(-50%, -50%) rotate(-45deg)',
                fontSize: '52px',
                fontWeight: '900',
                color: 'rgba(0,0,0,0.4)',
                zIndex: 0,
                pointerEvents: 'none',
                whiteSpace: 'nowrap',
                userSelect: 'none',
                letterSpacing: '6px',
              }}>
                AVOIR
              </div>
            )}
            <div className="thermal-header flex items-center justify-center gap-10">
              <img 
                src={logoBase64 || logoCurrent}
                alt={`Logo ${companyType}`} 
                className="object-contain mb-4"
                width={companyType === 'MPC' ? '25%' : '40%'}
              />
              <div className='text-center'>
                <div className="thermal-info">{getTypeLabel(type, bon)}</div>
                <div className="thermal-info"></div>
              </div>
              {hasRightInfo ? (
                <div className="thermal-info" style={{ marginTop: '2mm' }}>
                  {contactPersonName ? (
                    <>
                      Nom: {contactPersonName}
                      <br />
                    </>
                  ) : null}
                  {contactSociete ? (
                    <>
                      Société: {contactSociete}
                      <br />
                    </>
                  ) : null}
                  {contactRef ? (
                    <>
                      {contactRefLabel}: {contactRef}
                      <br />
                    </>
                  ) : null}
                  {tel ? (
                    <>
                      {String(bon?.phone ?? '').trim() ? 'Numéro de chantier' : 'Téléphone'}: {tel}
                      <br />
                    </>
                  ) : null}
                  {adrLiv ? (
                    <>
                      Adresse livraison: {adrLiv}
                    </>
                  ) : null}
                </div>
              ) : null}
            </div>

            <div className="thermal-title text-center">
              <span>
                {companyType === 'DIAMOND' ? (
                  <>
                    BOUKIR DIAMOND <br /> CONSTRUCTION STORE
                  </>
                ) : (
                  'MPC BOUKIR'
                )}
              </span>
              <br />
              <span>Vente de Matériaux de Construction céramique, et de Marbre</span>
              <br />
              <span>GSM / WhatsApp : 06 43 46 73 10</span>
              <br />
              <span>
                {bon ? `#${getBonNumeroDisplay(bon as any)}` : ''}
                {' '}
                {formatDateTime(bon?.date_creation || new Date().toISOString())}
              </span>
            </div>

            <table className={`thermal-table w-full ${priceMode === 'WITHOUT_PRICES' ? 'no-prices' : ''} ${priceMode === 'WITH_PRICES' && usePromo && type !== 'Commande' ? 'with-promo' : ''}`}>
              <thead>
                <tr>
                  <th className="col-code">Code</th>
                  <th className="col-designation">Désignation</th>
                  <th className="col-unite">Unité</th>
                  <th className="col-qte">Qté</th>
                  {priceMode === 'WITH_PRICES' ? (
                    <>
                      {usePromo && type !== 'Commande' && (<th className="col-promo">%</th>)}
                      <th className="col-unit">{type === 'Commande' ? 'P.A' : 'P.U'}</th>
                      <th className="col-total">Total</th>
                    </>
                  ) : null}
                </tr>
              </thead>
              <tbody>
                {parsedItems.map((it: any) => {
                  const q = parseMoney(it.quantite ?? it.qty ?? 0) || 0;
                  const pu = parseMoney(it.prix_unitaire ?? it.prix ?? it.price ?? 0) || 0;
                  const lineTotal = q * pu;

                  const original = type === 'Commande' ? 0 : getOriginalSalePrice(it);
                  const originalCents = toCents(original);
                  const puCents = toCents(pu);
                  const hasPromo = usePromo && type !== 'Commande' && originalCents > 0 && puCents > 0 && originalCents > puCents;
                  const promoPct = hasPromo ? ((originalCents - puCents) / originalCents) * 100 : 0;
                  const puDisplay = hasPromo ? (originalCents / 100) : (puCents / 100);

                  return (
                    <tr key={getItemKey(it)}>
                      <td className="col-code">{it.product_id}</td>
                      <td className="col-designation">{getItemDesignation(it)}</td>
                      <td className="col-unite">{getItemUnitLabel(it)}</td>
                      <td className="col-qte">{formatNumber(q)}</td>
                      {priceMode === 'WITH_PRICES' ? (
                        <>
                          {usePromo && type !== 'Commande' && (
                            <td className="col-promo">{hasPromo ? formatPromoPct(promoPct) : ''}</td>
                          )}
                          <td className="col-unit">{formatNumber(puDisplay)}</td>
                          <td className="col-total">{formatNumber(lineTotal)}</td>
                        </>
                      ) : null}
                    </tr>
                  );
                })}
                {padCount > 0 && padKeys.map((key) => (
                  <tr key={key}>
                    <td className="col-code">&nbsp;</td>
                    <td className="col-designation">&nbsp;</td>
                    <td className="col-unite">&nbsp;</td>
                    <td className="col-qte">&nbsp;</td>
                    {priceMode === 'WITH_PRICES' ? (
                      <>
                        {usePromo && type !== 'Commande' && (<td className="col-promo">&nbsp;</td>)}
                        <td className="col-unit">&nbsp;</td>
                        <td className="col-total">&nbsp;</td>
                      </>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>

            {priceMode === 'WITH_PRICES' ? (
              <div className="thermal-section">
                <div className="thermal-row text-center"><span className='span-total'>Total: {formatNumber(totals.total)}DH</span></div>
              </div>
            ) : null}

            {/* Code-barres du bon : à scanner depuis la page Bons pour l'ouvrir en modification */}
            {bon?.id != null && (
              <div className="thermal-barcode" style={{ marginTop: '2mm', textAlign: 'center' }}>
                {/* QR code (lecture webcam fiable) + code-barres (douchette) : même contenu */}
                <BonQrCode type={Number(bon?.is_commercial) === 1 ? 'Commercial' : bon?.type || (type === 'AvoirClient' ? 'Avoir' : type)} id={bon?.id} />
                <BonBarcode type={Number(bon?.is_commercial) === 1 ? 'Commercial' : bon?.type || (type === 'AvoirClient' ? 'Avoir' : type)} id={bon?.id} height={30} />
              </div>
            )}

            <div className="thermal-footer text-center">
              <div>Merci pour votre confiance.</div>
              <div style={{ marginTop: '2px' }}>
                Imprimé le {formatDateTime(new Date().toISOString())}
              </div>
            </div>
          </div>
  );
  if (embedded) return preview;

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
      <div className="bg-white rounded-lg max-w-2xl w-full mx-4 max-h-[90vh] overflow-hidden">
        <div className="flex items-center justify-between p-4 border-b">
          <h2 className="text-lg font-semibold">Impression Thermique</h2>
          <div className="flex gap-2">
            <button onClick={handlePrint} className="px-4 py-2 bg-blue-600 text-white rounded hover:bg-blue-700 flex items-center gap-2">
              <Printer className="w-4 h-4" />
              Imprimer
            </button>
            <button onClick={onClose} className="text-gray-500 hover:text-gray-700">
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="p-4">
          <div className="bg-gray-50 p-3 rounded mb-4 flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <label htmlFor="companyTypeSelect" className="text-sm text-gray-700">Société</label>
              <select
                id="companyTypeSelect"
                value={companyType}
                onChange={(e) => setCompanyType(e.target.value as 'DIAMOND' | 'MPC')}
                className="border rounded px-2 py-1 text-sm"
              >
                <option value="DIAMOND">BOUKIR DIAMOND</option>
                <option value="MPC">BOUKIR MPC</option>
              </select>
            </div>
            <div className="flex items-center gap-2">
              <label htmlFor="priceModeSelect" className="text-sm text-gray-700">Prix</label>
              <select
                id="priceModeSelect"
                value={priceMode}
                onChange={(e) => setPriceMode(e.target.value as 'WITH_PRICES' | 'WITHOUT_PRICES')}
                className="border rounded px-2 py-1 text-sm"
              >
                <option value="WITH_PRICES">Avec prix</option>
                <option value="WITHOUT_PRICES">Sans prix</option>
              </select>
            </div>
            {priceMode === 'WITH_PRICES' && (
              <label className="flex items-center gap-2 text-sm text-gray-700">
                <input
                  type="checkbox"
                  checked={usePromo}
                  onChange={(e) => setUsePromo(e.target.checked)}
                />
                Utiliser promo
              </label>
            )}
            <p className="text-xs text-gray-500 ml-auto">Aperçu (largeur 80mm)</p>
          </div>

          {/* Aperçu thermique — Ton design conservé */}
          {preview}
        </div>
      </div>
    </div>
  );
};

export default ThermalPrintModal;
