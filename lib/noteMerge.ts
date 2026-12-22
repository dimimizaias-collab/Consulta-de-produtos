// Edição simultânea da nota (review_notes): junta o que EU mudei com o que outros gravaram.
//
// Três versões entram na conta: `base` (como a minha tela estava na última sincronização),
// `local` (como está agora) e `remote` (o que está no banco). Campo que eu mudei desde a base
// fica com o meu valor ("vale o último a salvar"); todo o resto vem do banco.
// Itens são casados por `uid` — nunca pela posição, que muda quando alguém inclui/exclui linhas.

export type NoteItem = Record<string, any>;
export interface NoteDoc { header: Record<string, any>; items: NoteItem[] }
export interface PendingEdit { uid: string; field: string }
export interface MergeResult {
  doc: NoteDoc;
  /** Campos com valor meu ainda diferente do que está no banco. */
  pending: PendingEdit[];
}

const isPlain = (v: any): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Igualdade por conteúdo: ignora ordem de chaves (jsonb reordena) e trata null = ausente. */
export function sameValue(a: any, b: any): boolean {
  if (a === b) return true;
  if (a == null || b == null) return a == null && b == null;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => sameValue(v, b[i]));
  }
  if (isPlain(a) && isPlain(b)) {
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].every(k => sameValue(a[k], b[k]));
  }
  return false;
}

/** Garante um uid único por item. Cópia de linha (split de "Vários") mantém o uid só na 1ª. */
export function ensureItemUids<T extends NoteItem>(items: T[], newId: () => string = () => crypto.randomUUID()): T[] {
  const seen = new Set<string>();
  let changed = false;
  const out = (items ?? []).map(it => {
    const uid = it?.uid;
    if (typeof uid === 'string' && uid && !seen.has(uid)) { seen.add(uid); return it; }
    changed = true;
    const fresh = newId();
    seen.add(fresh);
    return { ...it, uid: fresh };
  });
  return changed ? out : items;
}

// ── Desconto/Acréscimo ──
// adj_columns_full mora no 1º item e guarda os valores por posição. Para juntar, cada valor vai
// para o seu item (__adj[colId]) e as definições das colunas ficam à parte.
const ADJ = '__adj';
type AdjDef = Record<string, any> & { id: string };

export function splitAdj(items: NoteItem[]): { defs: AdjDef[]; items: NoteItem[] } {
  const cols: any[] = (items.find(it => Array.isArray(it?.adj_columns_full))?.adj_columns_full) ?? [];
  return {
    defs: cols.map(({ items: _values, ...def }) => def as AdjDef),
    items: items.map((it, idx) => {
      const { adj_columns_full: _full, ...rest } = it;
      return { ...rest, [ADJ]: Object.fromEntries(cols.map(c => [c.id, c.items?.[idx] ?? ''])) };
    }),
  };
}

export function joinAdj(defs: AdjDef[], items: NoteItem[]): NoteItem[] {
  return items.map((it, idx) => {
    const { [ADJ]: _values, ...rest } = it;
    return idx === 0
      ? { ...rest, adj_columns_full: defs.map(d => ({ ...d, items: items.map(x => x[ADJ]?.[d.id] ?? '') })) }
      : rest;
  });
}

function mergeDefs(base: AdjDef[], local: AdjDef[], remote: AdjDef[]): AdjDef[] {
  const by = (l: AdjDef[]) => new Map(l.map(d => [d.id, d]));
  const b = by(base), l = by(local), r = by(remote);
  const out: AdjDef[] = [];
  for (const d of remote) {
    if (b.has(d.id) && !l.has(d.id)) continue; // eu removi a coluna
    const mine = l.get(d.id);
    out.push(mine && !sameValue(mine, b.get(d.id)) ? mine : d);
  }
  for (const d of local) {
    if (!r.has(d.id) && !sameValue(d, b.get(d.id))) out.push(d); // eu criei (ou editei uma que o outro removeu)
  }
  return out;
}

// ── Campos que só fazem sentido juntos ──
// Misturar a quantidade convertida por um com o preço digitado pelo outro daria custo errado; o
// mesmo com o vínculo de produto. Se os dois mexeram no grupo e um deles mudou um "gatilho", o
// grupo inteiro fica com quem salvou por último.
const GROUPS = [
  {
    triggers: ['multiplier', 'original_qty', 'original_unit', 'measureConverted', 'base_from_conversion'],
    fields: ['qty', 'price', 'unit', 'multiplier', 'original_qty', 'original_price', 'original_unit', 'measureConverted', 'base_from_conversion', 'qty_price_manually_edited'],
  },
  {
    triggers: ['product_id', 'mother_package_id'],
    fields: ['product_id', 'name', 'sku', 'ean', 'status_translation', 'mother_package_id', 'mother_package_name', 'mother_package_ean', 'mother_draft'],
  },
];
// Objetos por loja/coluna: juntados chave a chave (número = quantos níveis descer).
const NESTED: Record<string, number> = { [ADJ]: 1, distribuicaoByCompany: 1, pricingByCompany: 2 };

function mergeNested(base: any, local: any, remote: any, depth: number): any {
  if (depth === 0 || !(isPlain(local) || isPlain(remote))) return sameValue(local, base) ? remote : local;
  const b = isPlain(base) ? base : {}, l = isPlain(local) ? local : {}, r = isPlain(remote) ? remote : {};
  const out: Record<string, any> = {};
  for (const k of new Set([...Object.keys(b), ...Object.keys(l), ...Object.keys(r)])) {
    const v = mergeNested(b[k], l[k], r[k], depth - 1);
    if (v !== undefined) out[k] = v;
  }
  return out;
}

function mergeItem(base: NoteItem, local: NoteItem, remote: NoteItem, prevRemote: NoteItem | undefined, localWins: Set<string>): NoteItem {
  const forced = new Set<string>();
  for (const g of GROUPS) {
    const mine = g.fields.filter(f => !sameValue(local[f], base[f]));
    const theirs = prevRemote ? g.fields.filter(f => !sameValue(remote[f], prevRemote[f])) : [];
    if (mine.length && theirs.length && g.triggers.some(t => mine.includes(t) || theirs.includes(t))) {
      g.fields.forEach(f => forced.add(f));
    }
  }
  const out: NoteItem = {};
  for (const k of new Set([...Object.keys(remote), ...Object.keys(local), ...Object.keys(base)])) {
    const v = forced.has(k) || localWins.has(k) ? local[k]
      : k in NESTED ? mergeNested(base[k], local[k], remote[k], NESTED[k])
      : sameValue(local[k], base[k]) ? remote[k] : local[k];
    if (v !== undefined) out[k] = v;
  }
  return out;
}

/**
 * @param prevRemote o que estava no banco na última sincronização (para saber o que o outro mudou)
 * @param localWins campos que a tela já recebe em tempo real por outro caminho (review_note_items)
 */
export function mergeNote(base: NoteDoc, local: NoteDoc, remote: NoteDoc, prevRemote?: NoteDoc | null, localWins: string[] = []): MergeResult {
  const B = splitAdj(base.items), L = splitAdj(local.items), R = splitAdj(remote.items);
  const P = prevRemote ? splitAdj(prevRemote.items) : null;
  const by = (items: NoteItem[]) => new Map(items.map(it => [it.uid as string, it]));
  const b = by(B.items), l = by(L.items), r = by(R.items), p = P ? by(P.items) : null;
  const wins = new Set(localWins);

  const items: NoteItem[] = [];
  for (const theirs of R.items) {
    const mine = l.get(theirs.uid);
    if (!mine) {
      if (!b.has(theirs.uid)) items.push(theirs); // linha nova do outro; se estava na base, eu excluí
      continue;
    }
    items.push(mergeItem(b.get(theirs.uid) ?? {}, mine, theirs, p?.get(theirs.uid), wins));
  }
  // Linhas que eu criei: entram logo depois da linha que as antecede na minha tela.
  L.items.forEach((it, i) => {
    if (r.has(it.uid) || b.has(it.uid)) return; // na base e fora do banco = o outro excluiu
    let at = items.length;
    for (let j = i - 1; j >= 0; j--) {
      const pos = items.findIndex(x => x.uid === L.items[j].uid);
      if (pos >= 0) { at = pos + 1; break; }
    }
    if (i === 0) at = 0;
    items.splice(at, 0, it);
  });

  const header: Record<string, any> = {};
  for (const k of new Set([...Object.keys(remote.header), ...Object.keys(local.header)])) {
    header[k] = sameValue(local.header[k], base.header[k]) ? remote.header[k] : local.header[k];
  }

  const pending: PendingEdit[] = [];
  const mergedItems = joinAdj(mergeDefs(B.defs, L.defs, R.defs), items);
  for (const it of items) {
    const theirs = r.get(it.uid);
    if (!theirs) { pending.push({ uid: it.uid, field: '*' }); continue; }
    for (const k of new Set([...Object.keys(it), ...Object.keys(theirs)])) {
      if (!sameValue(it[k], theirs[k])) pending.push({ uid: it.uid, field: k });
    }
  }
  return { doc: { header, items: mergedItems }, pending };
}

export function sameDoc(a: NoteDoc, b: NoteDoc): boolean {
  return sameValue(a.header, b.header) && sameValue(a.items, b.items);
}

// ── Aviso "fulano trocou o que você digitou" ──
export const FIELD_LABELS: Record<string, string> = {
  original_description: 'Produto na Nota', supplier_code: 'Código', ean: 'EAN', sku: 'SKU', brand: 'Marca',
  unit: 'Medida', qty: 'Qtd.', price: 'Preço Custo', product_price: 'Preço Venda', name: 'Produto vinculado',
};
export const HEADER_LABELS: Record<string, string> = {
  noteNumber: 'Nº Nota', supplierName: 'Fornecedor', companyId: 'Empresa', receivedDate: 'Data de recebimento',
  orderDate: 'Data do pedido', status: 'Situação',
};

/** Campos (com nome legível) que mudaram de `from` para `to`, com a chave uid|campo. */
export function labeledChanges(from: NoteDoc, to: NoteDoc): { key: string; label: string; item?: string; from: any; to: any }[] {
  const out: { key: string; label: string; item?: string; from: any; to: any }[] = [];
  for (const [f, label] of Object.entries(HEADER_LABELS)) {
    if (!sameValue(from.header[f], to.header[f])) out.push({ key: `|${f}`, label, from: from.header[f], to: to.header[f] });
  }
  const prev = new Map(from.items.map(it => [it.uid, it]));
  for (const it of to.items) {
    const old = prev.get(it.uid);
    if (!old) continue;
    for (const [f, label] of Object.entries(FIELD_LABELS)) {
      if (!sameValue(old[f], it[f])) out.push({ key: `${it.uid}|${f}`, label, item: it.original_description || it.name || '', from: old[f], to: it[f] });
    }
  }
  return out;
}

// ── Operações assíncronas sobre a nota aberta ──
// Vincular/criar produto espera o banco no meio e depois grava na tela com os valores que leu no
// começo. Enquanto uma delas roda, as mudanças dos outros esperam — senão seriam desfeitas.
let holds = 0;
export function holdNote<A extends any[], R>(fn: (...args: A) => Promise<R>): (...args: A) => Promise<R> {
  return async (...args: A) => {
    holds++;
    try { return await fn(...args); } finally { holds--; }
  };
}
export async function waitNoteFree(timeoutMs = 60_000): Promise<void> {
  const start = Date.now();
  while (holds > 0 && Date.now() - start < timeoutMs) await new Promise(r => setTimeout(r, 80));
}
