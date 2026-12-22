// Faltas da nota: revisão (a revisar → confirmada / item encontrado) e estoque segurado.
//
// Na aprovação só entra no estoque o que chegou. O que faltou fica anotado em
// review_notes.stock_held e é lançado quando o item é encontrado (ou a falta diminui).

export interface NoteDiscrepancy {
  type: 'falta' | 'sobra';
  qty: number;
  missingAll: boolean;
  obs: string;
  /** Falta: false = a revisar, true = confirmada. Nos dois tipos, true ajusta o valor da nota. */
  disregarded?: boolean;
  by?: string | null;
  at?: string | null;
  confirmedBy?: string | null;
  confirmedAt?: string | null;
}

/**
 * Gravado em review_note_items ao limpar. Um null ali não basta: a leitura cairia no registro
 * antigo que ainda está no JSON da nota, e a falta limpa voltaria.
 */
export const CLEARED_DISCREPANCY = { cleared: true };

/** Falta/sobra vigente: a linha de estado manda; sem registro nela, vale o JSON da nota. */
export function readDiscrepancy(stateValue: any, itemValue?: any): NoteDiscrepancy | null {
  const d = stateValue ?? itemValue ?? null;
  return d && !d.cleared ? d : null;
}

/**
 * Quantidade que conta no valor e no markup da nota. O registro sozinho é só aviso; com
 * `disregarded`, a falta confirmada abate e a sobra soma.
 */
export function effectiveQty(qty: number, d: NoteDiscrepancy | null | undefined): number {
  if (!d?.disregarded) return qty;
  if (d.type === 'sobra') return qty + num(d.qty);
  return d.missingAll ? 0 : Math.max(0, qty - num(d.qty));
}

export const isPendingShortage = (d: any): boolean => d?.type === 'falta' && !d.disregarded;

export const countPendingShortages = (items: any[] | null | undefined): number =>
  (items ?? []).filter(it => isPendingShortage(it?.discrepancy)).length;

/** Completa o registro com quem/quando marcou e quem/quando confirmou. */
export function stampDiscrepancy(prev: NoteDiscrepancy | null, next: NoteDiscrepancy, user: string | null, now = new Date().toISOString()): NoteDiscrepancy {
  const same = prev?.type === next.type;
  const alreadyConfirmed = same && !!prev?.disregarded;
  return {
    ...next,
    by: same ? prev?.by ?? null : user,
    at: same ? prev?.at ?? null : now,
    confirmedBy: !next.disregarded ? null : alreadyConfirmed ? prev?.confirmedBy ?? null : user,
    confirmedAt: !next.disregarded ? null : alreadyConfirmed ? prev?.confirmedAt ?? null : now,
  };
}

// ── Estoque ──
/** w = quanto foi segurado na aprovação; h = quanto ainda está segurado; o = loja dona da nota. */
export interface HeldEntry { w: number; h: number; o?: boolean }
/** uid do item (ou "#posição", em nota sem uid) → loja → quantidade segurada. */
export type StockHeld = Record<string, Record<string, HeldEntry>>;

const num = (v: any): number => Number(v) || 0;

/** Parte da loja na quantidade da nota, como se tudo tivesse chegado. */
export function plannedShare(item: any, companyId: string, ownerId: string | null): number {
  const dist: Record<string, any> = item?.distribuicaoByCompany || {};
  if (companyId !== ownerId) return num(dist[companyId]);
  return Math.max(0, num(item?.qty) - Object.values(dist).reduce((sum: number, v) => sum + num(v), 0));
}

/** Quanto do que foi segurado (w) a falta atual ainda justifica. Falta parcial sai da loja dona. */
function stillMissing(d: any, w: number, isOwner: boolean): number {
  if (d?.type !== 'falta') return 0;
  if (d.missingAll) return w;
  return isOwner ? Math.min(w, Math.max(0, num(d.qty))) : 0;
}

/** Quantidade a segurar para a loja na aprovação. */
export function withheldShare(item: any, companyId: string, ownerId: string | null): number {
  return stillMissing(item?.discrepancy, plannedShare(item, companyId, ownerId), companyId === ownerId);
}

/** Anota o que a loja deixou de receber na primeira vez que o estoque dela é lançado. */
export function holdForCompany(held: StockHeld, items: any[], companyId: string, ownerId: string | null): StockHeld {
  const out = { ...held };
  (items ?? []).forEach((item, idx) => {
    const w = withheldShare(item, companyId, ownerId);
    if (w <= 0) return;
    const key = item.uid || `#${idx}`;
    out[key] = { ...out[key], [companyId]: { w, h: w, ...(companyId === ownerId ? { o: true } : {}) } };
  });
  return out;
}

/**
 * Compara o que está segurado com as faltas atuais. Positivo = lançar no estoque; negativo =
 * retirar (a falta foi marcada de novo). Nunca passa do que foi segurado na aprovação, então
 * nota aprovada antes deste controle não é mexida. Item sem produto vinculado espera o vínculo.
 */
export function planHeldStock(items: any[], held: StockHeld): Record<string, { byProduct: Record<string, number>; held: StockHeld }> {
  const out: Record<string, { byProduct: Record<string, number>; held: StockHeld }> = {};
  (items ?? []).forEach((item, idx) => {
    const key = item?.uid && held[item.uid] ? item.uid : `#${idx}`;
    if (!item?.product_id || !held[key]) return;
    for (const [companyId, entry] of Object.entries(held[key])) {
      const target = stillMissing(item.discrepancy, entry.w, !!entry.o);
      const delta = entry.h - target;
      if (!delta) continue;
      const move = (out[companyId] ??= { byProduct: {}, held: {} });
      move.byProduct[item.product_id] = (move.byProduct[item.product_id] ?? 0) + delta;
      move.held[key] = { [companyId]: { ...entry, h: target } };
    }
  });
  return out;
}

export function mergeHeld(held: StockHeld, changes: StockHeld): StockHeld {
  const out = { ...held };
  for (const [key, byCompany] of Object.entries(changes)) out[key] = { ...out[key], ...byCompany };
  return out;
}
