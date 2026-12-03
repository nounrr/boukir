const getOldestPositiveSnapshotRow = (rows) => {
    if (!Array.isArray(rows) || rows.length === 0) return null;
    return rows.reduce((oldest, row) => {
      if (!oldest) return row;
      const oldestTime = new Date(oldest?.created_at || 0).getTime();
      const rowTime = new Date(row?.created_at || 0).getTime();
      if (rowTime < oldestTime) return row;
      if (rowTime === oldestTime && Number(row?.id || 0) < Number(oldest?.id || 0)) return row;
      return oldest;
    }, null);
  };


export function resolveStockDisplayPrices(p) {
    const sd = p.snapshot_display;
    const firstPositivePrice = (...values) => {
      for (const value of values) {
        const price = Number(value);
        if (Number.isFinite(price) && price > 0) return price;
      }
      return 0;
    };
    const oldestPricedRow = (field) => {
      const rows = Array.isArray(sd?.rows) ? sd.rows : [];
      return getOldestPositiveSnapshotRow(
        rows.filter((row) => Number(row?.[field]) > 0)
      );
    };
    const historicalPrixVente = firstPositivePrice(
      oldestPricedRow('prix_vente')?.prix_vente,
      p?.snapshot_prix_vente_old,
      p?.prix_vente
    );
    const historicalPrixVente2 = firstPositivePrice(
      oldestPricedRow('prix_vente_2')?.prix_vente_2,
      p?.snapshot_prix_vente_2_old,
      p?.prix_vente_2
    );
    const averageCoutRevientRaw = p?.cout_revient_moyen_snapshot;
    const averageCoutRevient = averageCoutRevientRaw !== null && averageCoutRevientRaw !== undefined
      && Number.isFinite(Number(averageCoutRevientRaw))
      ? Number(averageCoutRevientRaw)
      : null;
    const latestPrixAchat = sd?.latest?.prix_achat != null
      ? Number(sd.latest.prix_achat)
      : Number(p.prix_achat || 0);
    if (!sd || sd.mode === 'product') {
      return {
        mode: 'product',
        prix_achat: Number(p.prix_achat || 0),
        cout_revient: averageCoutRevient ?? Number(p.cout_revient || 0),
        prix_gros: Number(p.prix_gros || 0),
        prix_vente: firstPositivePrice(p.prix_vente, p.snapshot_prix_vente_old),
        prix_vente_2: firstPositivePrice(p.prix_vente_2, p.snapshot_prix_vente_2_old),
        rows: null,
      };
    }
    if (sd.mode === 'last_snapshot' || sd.mode === 'single_positive' || sd.mode === 'uniform_positive') {
      const d = sd.data;
      return {
        mode: sd.mode,
        prix_achat: latestPrixAchat,
        cout_revient: averageCoutRevient ?? (d?.cout_revient != null ? Number(d.cout_revient) : Number(p.cout_revient || 0)),
        prix_gros: d?.prix_gros != null ? Number(d.prix_gros) : Number(p.prix_gros || 0),
        prix_vente: firstPositivePrice(d?.prix_vente, historicalPrixVente),
        prix_vente_2: firstPositivePrice(d?.prix_vente_2, historicalPrixVente2),
        rows: null,
      };
    }
    if (sd.mode === 'multi_different') {
      const oldestRow = getOldestPositiveSnapshotRow(sd.rows);
      return {
        mode: 'multi_different',
        rows: sd.rows || [],
        prix_achat: latestPrixAchat,
        cout_revient: averageCoutRevient ?? (oldestRow?.cout_revient != null ? Number(oldestRow.cout_revient) : Number(p.cout_revient || 0)),
        prix_gros: oldestRow?.prix_gros != null ? Number(oldestRow.prix_gros) : Number(p.prix_gros || 0),
        prix_vente: historicalPrixVente,
        prix_vente_2: historicalPrixVente2,
      };
    }
    return {
      mode: 'product',
      prix_achat: Number(p.prix_achat || 0),
      cout_revient: averageCoutRevient ?? Number(p.cout_revient || 0),
      prix_gros: Number(p.prix_gros || 0),
      prix_vente: firstPositivePrice(p.prix_vente, p.snapshot_prix_vente_old),
      prix_vente_2: firstPositivePrice(p.prix_vente_2, p.snapshot_prix_vente_2_old),
      rows: null,
    };
  }
