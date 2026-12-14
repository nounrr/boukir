import { ensureCommercialProfitSchema, getCommercialProfitReport } from './commercialProfit.js';
import { COMMERCIAL_PROFIT_RATE, roundCommercialMoney } from '../../shared/commercialProfit.js';

export function commercialStatsRange(filter = {}) {
  if (filter.filterType === 'day') return { from: filter.date, to: filter.date };
  if (filter.filterType === 'period') return { from: filter.startDate, to: filter.endDate };
  if (filter.filterType === 'month' && /^\d{4}-\d{2}$/.test(filter.month || '')) {
    const [year, month] = filter.month.split('-').map(Number);
    const end = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
    return { from: filter.month + '-01', to: end };
  }
  return { from: filter.from || null, to: filter.to || null };
}

export function indexCommercialCommissions(lines) {
  const byDay = new Map(), byItem = new Map();
  for (const line of lines) {
    if (line.commission == null) continue;
    const date = line.stats_day || (line.date_creation instanceof Date
      ? new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Casablanca' }).format(line.date_creation)
      : String(line.date_creation).slice(0, 10));
    byDay.set(date, roundCommercialMoney((byDay.get(date) || 0) + line.commission));
    // Allocate the rounded economic-line share to its FIFO rows; the last row
    // receives the residual so detail totals match the commercial report exactly.
    const sources = line.sources || [];
    let allocated = 0;
    sources.forEach((source, index) => {
      const raw = (source.net_total - line.minimum_price * source.quantity) * COMMERCIAL_PROFIT_RATE * line.direction;
      const share = index === sources.length - 1 ? roundCommercialMoney(line.commission - allocated) : roundCommercialMoney(raw);
      allocated = roundCommercialMoney(allocated + share);
      byItem.set(`${line.type}:${line.bon_id}:${source.id}`, share);
    });
  }
  return { byDay, byItem };
}

export async function getCommercialStats(db, filter) {
  await ensureCommercialProfitSchema(db);
  const report = await getCommercialProfitReport(db, { ...commercialStatsRange(filter), allLines: true, statsOnly: true });
  return indexCommercialCommissions(report.lines);
}
