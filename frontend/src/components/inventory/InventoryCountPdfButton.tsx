import { useState } from 'react';
import { Download, Loader2, Printer } from 'lucide-react';
import { useAuth } from '../../hooks/redux';
import { useCanViewInternalPrices } from '../../hooks/useCanViewInternalPrices';
import { showError } from '../../utils/notifications';
import type { CountFinalReport } from '../../store/api/inventoryCountingApi';

export default function InventoryCountPdfButton({ sessionId, report: previewReport }: { sessionId: number; report?: CountFinalReport }) {
  const { token } = useAuth();
  const showPrices = useCanViewInternalPrices();
  const [busy, setBusy] = useState<'download' | 'print' | null>(null);
  const exportReport = async (mode: 'download' | 'print') => {
    // Open synchronously with the click so browsers do not block the preview
    // after the authenticated request has completed.
    const popup = mode === 'print' ? window.open('', '_blank', 'width=1100,height=800') : null;
    if (mode === 'print' && !popup) { showError('Autorisez les fenêtres pour imprimer le comptage.'); return; }
    if (popup) { popup.document.title = 'Préparation du comptage'; popup.document.body.textContent = 'Chargement du comptage complet…'; }
    setBusy(mode);
    try {
      let report = previewReport;
      if (!report) {
        const response = await fetch(`/api/inventory-count/sessions/${sessionId}/final`, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
        if (!response.ok) throw new Error('Impossible de charger le récapitulatif complet.');
        report = await response.json() as CountFinalReport;
      }
      if (mode === 'print' && popup) {
        const { printInventoryCount } = await import('../../utils/inventoryCountPrint');
        await printInventoryCount(popup, report, showPrices);
        return;
      }
      const { generateInventoryCountPdf } = await import('../../utils/inventoryCountPdf');
      const blob = await generateInventoryCountPdf(report, showPrices);
      const url = URL.createObjectURL(blob), anchor = document.createElement('a');
      anchor.href = url; anchor.download = `comptage-${sessionId}-final.pdf`; anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch (error) { popup?.close(); showError(error instanceof Error ? error.message : 'Échec de la préparation du comptage.'); }
    finally { setBusy(null); }
  };
  const buttonClass = 'inline-flex items-center justify-center gap-2 rounded-lg border border-indigo-300 bg-white px-3 py-2 text-sm font-semibold text-indigo-800 hover:bg-indigo-50 disabled:opacity-50';
  return <div className="flex flex-wrap gap-2">
    <button type="button" disabled={busy !== null} onClick={() => void exportReport('print')} className={buttonClass}>
      {busy === 'print' ? <Loader2 size={16} className="animate-spin" /> : <Printer size={16} />}{busy === 'print' ? 'Préparation de l’impression…' : 'Imprimer le comptage'}
    </button>
    <button type="button" disabled={busy !== null} onClick={() => void exportReport('download')} className={buttonClass}>
      {busy === 'download' ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />}{busy === 'download' ? 'Préparation du PDF…' : 'Télécharger le PDF final'}
    </button>
  </div>;
}
