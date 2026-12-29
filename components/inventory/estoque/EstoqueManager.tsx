'use client';

import { useState, useEffect, useRef, useMemo } from 'react';
import {
  ScanLine, Plus, Edit2, Trash2, Printer, Package, Search, LayoutGrid, Map, X, Building2, Loader2, AlertTriangle, Barcode, BookOpen,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { supabase } from '@/lib/supabase';
import { useCompanyScope } from '@/lib/company-scope';
import { AddEditShelfModal, type Shelf } from './AddEditShelfModal';
import { AddEditBoxModal, type StorageBox } from './AddEditBoxModal';
import { BoxDetailModal } from './BoxDetailModal';
import { BoxLabelModal } from './BoxLabelModal';
import { PlantaManager } from './PlantaManager';
import { CardapioManager } from './CardapioManager';

type EstoqueView = 'planta' | 'mapa' | 'buscar' | 'cardapio';

interface EstoqueManagerProps {
  products: any[];
}

// Classes do padrão quadrado (mesmas das barras de ferramentas de Notas / Distribuição).
const fieldCls = 'h-7 bg-white dark:bg-[#1E1E18] border border-[#E0D8BF] dark:border-white/[0.10] pl-8 pr-7 text-xs font-semibold text-on-surface placeholder:text-on-surface/25 placeholder:font-medium placeholder:font-sans caret-[#D81E1E] outline-none hover:border-[#CFC4A2] dark:hover:border-white/[0.20] focus:!border-[#D81E1E] focus:shadow-[0_0_0_2px_rgba(216,30,30,0.12)] transition-[border-color,box-shadow]';
const chipCls = 'h-7 flex items-center gap-1.5 px-2.5 border border-[#E0D8BF] dark:border-white/[0.10] text-[11px] font-bold text-on-surface/45 whitespace-nowrap';
const toolBtnCls = 'h-7 px-3 flex items-center gap-1.5 border border-[#E0D8BF] dark:border-white/[0.10] bg-white dark:bg-[#1E1E18] text-[10.5px] font-extrabold uppercase tracking-[0.05em] text-on-surface hover:border-[#CFC4A2] dark:hover:border-white/[0.20] active:scale-[0.97] transition-all disabled:opacity-40 disabled:pointer-events-none whitespace-nowrap';
const toolBtnPrimaryCls = 'h-7 px-3 flex items-center gap-1.5 bg-primary text-white text-[10.5px] font-extrabold uppercase tracking-[0.05em] hover:bg-[#B91818] active:scale-[0.97] transition-all disabled:opacity-40 disabled:pointer-events-none whitespace-nowrap';
const smallBtnCls = 'w-6 h-6 flex items-center justify-center border border-[#E0D8BF] dark:border-white/[0.10] bg-white dark:bg-[#1E1E18] text-on-surface/50 hover:text-on-surface hover:border-[#CFC4A2] dark:hover:border-white/[0.20] active:scale-[0.94] transition-all';
const smallDelCls = 'w-6 h-6 flex items-center justify-center border border-[#E0D8BF] dark:border-white/[0.10] bg-white dark:bg-[#1E1E18] text-on-surface/50 hover:text-[#D81E1E] hover:border-[#D81E1E]/35 hover:bg-[#D81E1E]/[0.06] active:scale-[0.94] transition-all';
const headBtnCls = 'w-[22px] h-[22px] flex items-center justify-center border border-black/[0.18] bg-white/55 text-[#1A1A0E]/60 hover:bg-white hover:text-[#1A1A0E] transition-colors';

export function EstoqueManager({ products: baseProducts }: EstoqueManagerProps) {
  // Produtos cadastrados pelo Estoque (entrada em caixa) entram aqui na hora; a lista
  // geral do app só os traz no próximo carregamento.
  const [createdProducts, setCreatedProducts] = useState<any[]>([]);
  const products = useMemo(() => {
    const ids = new Set(baseProducts.map(p => p.id));
    const extra = createdProducts.filter(p => !ids.has(p.id));
    return extra.length ? [...extra, ...baseProducts] : baseProducts;
  }, [baseProducts, createdProducts]);
  const { scope, estoqueCompany: company, companies, isAdmin, setEstoqueCompany } = useCompanyScope();
  // O Estoque é separado por loja. Admin: segue a loja escolhida em "Visualizar dados de"
  // (em "Todas" vê só o que ainda está "Sem loja", para atribuir uma loja). Demais usuários:
  // escolhem a loja aqui mesmo (estoqueCompany), sem filtrar as outras páginas.
  const companyId = company?.id ?? null;
  const legacyMode = !companyId && isAdmin && scope === 'all';
  const blocked = !companyId && !legacyMode;

  const [view, setView] = useState<EstoqueView>('planta');
  // A busca de produto da barra também funciona em "Sem loja"; o resto fica no Mapa.
  const activeView: EstoqueView = legacyMode && view !== 'buscar' ? 'mapa' : view === 'cardapio' && !isAdmin ? 'planta' : view;
  // Vista de onde o usuário veio antes de digitar na busca de produto (volta para ela ao limpar).
  const viewBeforeSearch = useRef<EstoqueView>('planta');

  // Data
  const [shelves, setShelves] = useState<Shelf[]>([]);
  const [boxes, setBoxes] = useState<StorageBox[]>([]);
  const [productBoxMap, setProductBoxMap] = useState<Record<string, StorageBox[]>>({});
  const [loading, setLoading] = useState(true);

  // Scan field
  const [scanInput, setScanInput] = useState('');
  const [scanError, setScanError] = useState('');
  const scanRef = useRef<HTMLInputElement>(null);

  // Modals
  const [showAddShelf, setShowAddShelf] = useState(false);
  const [editingShelf, setEditingShelf] = useState<Shelf | null>(null);
  const [showAddBox, setShowAddBox] = useState(false);
  const [defaultBoxShelfId, setDefaultBoxShelfId] = useState<string | null>(null);
  const [editingBox, setEditingBox] = useState<StorageBox | null>(null);
  const [detailBox, setDetailBox] = useState<StorageBox | null>(null);
  const [labelBox, setLabelBox] = useState<StorageBox | null>(null);

  // Search (buscar view)
  const [searchQuery, setSearchQuery] = useState('');

  const fetchAll = async () => {
    if (blocked) { setShelves([]); setBoxes([]); setProductBoxMap({}); setLoading(false); return; }
    setLoading(true);
    const shelvesQ = supabase.from('shelves').select('*');
    const boxesQ = supabase.from('storage_boxes').select('*');
    const [{ data: shelvesData }, { data: boxesData }] = await Promise.all([
      (companyId ? shelvesQ.eq('company_id', companyId) : shelvesQ.is('company_id', null)).order('name', { ascending: true }),
      (companyId ? boxesQ.eq('company_id', companyId) : boxesQ.is('company_id', null)).order('code', { ascending: true }),
    ]);
    const boxIds = (boxesData ?? []).map((b: any) => b.id);
    const { data: contentsData } = boxIds.length
      ? await supabase.from('box_contents').select('box_id, product_id').in('box_id', boxIds)
      : { data: [] as any[] };

    const counts: Record<string, number> = {};
    for (const row of contentsData ?? []) counts[row.box_id] = (counts[row.box_id] ?? 0) + 1;

    const shelfMap: Record<string, string> = {};
    for (const s of shelvesData ?? []) shelfMap[s.id] = s.name;

    const mappedBoxes: StorageBox[] = (boxesData ?? []).map((b: any) => ({
      id: b.id, code: b.code, shelfId: b.shelf_id, companyId: b.company_id ?? null, scanCode: b.scan_code ?? null, description: b.description,
      productCount: counts[b.id] ?? 0,
      shelfName: b.shelf_id ? shelfMap[b.shelf_id] : undefined,
    }));
    const boxById: Record<string, StorageBox> = {};
    for (const b of mappedBoxes) boxById[b.id] = b;
    const map: Record<string, StorageBox[]> = {};
    for (const row of contentsData ?? []) {
      const box = boxById[row.box_id];
      if (!box) continue;
      (map[row.product_id] ??= []).push(box);
    }

    setShelves((shelvesData ?? []).map((s: any) => ({ id: s.id, name: s.name, description: s.description, companyId: s.company_id ?? null })));
    setBoxes(mappedBoxes);
    setProductBoxMap(map);
    setLoading(false);
  };

  useEffect(() => {
    setDetailBox(null); setLabelBox(null); setScanInput(''); setScanError('');
    fetchAll();
  }, [companyId, legacyMode, blocked]);

  // Aceita o número do código de barras (EAN-8) ou o código da caixa digitado.
  const lookupScan = (raw: string) => {
    const code = raw.trim().toUpperCase();
    if (!code) return;
    const found = boxes.find(b => b.scanCode === code || b.code === code);
    if (found) { setDetailBox(found); setScanInput(''); setScanError(''); }
    else { setScanInput(code); setScanError(`Caixa ${code} não encontrada ${companyId ? 'nesta loja' : 'entre as sem loja'}.`); }
  };

  const handleScan = (e: React.FormEvent) => {
    e.preventDefault();
    lookupScan(scanInput);
  };

  // A leitora "digita" o código e aperta Enter. Se nenhum campo estiver com o cursor,
  // capturamos a rajada de teclas aqui para a leitura não se perder.
  const lookupRef = useRef(lookupScan);
  lookupRef.current = lookupScan;
  const modalOpen = showAddShelf || showAddBox || !!detailBox || !!labelBox;
  useEffect(() => {
    if (blocked || modalOpen) return;
    let buffer = '';
    let last = 0;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const now = Date.now();
      if (now - last > 80) buffer = '';
      last = now;
      if (e.key === 'Enter') {
        if (buffer.length >= 4) { e.preventDefault(); lookupRef.current(buffer); }
        buffer = '';
      } else if (e.key.length === 1) {
        buffer += e.key;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [blocked, modalOpen]);

  const deleteShelf = async (shelf: Shelf) => {
    if (!window.confirm(`Excluir a prateleira "${shelf.name}"? As caixas dela ficam sem prateleira.`)) return;
    await supabase.from('shelves').delete().eq('id', shelf.id);
    fetchAll();
  };

  const deleteBox = async (box: StorageBox) => {
    if (!window.confirm(`Excluir a caixa "${box.code}"? O conteúdo será perdido.`)) return;
    await supabase.from('storage_boxes').delete().eq('id', box.id);
    fetchAll();
  };

  // Digitar na busca de produto abre a vista "Buscar produto"; limpar volta para a vista anterior.
  const changeProductSearch = (value: string) => {
    if (value.trim() && view !== 'buscar') { viewBeforeSearch.current = view; setView('buscar'); }
    if (!value.trim() && searchQuery.trim() && view === 'buscar') setView(viewBeforeSearch.current);
    setSearchQuery(value);
  };

  const buscarResults = useMemo(() => {
    if (!searchQuery.trim()) return [];
    const q = searchQuery.toLowerCase();
    return products
      .filter(p =>
        p.name?.toLowerCase().includes(q) ||
        p.ean?.toLowerCase().includes(q) ||
        p.sku?.toLowerCase().includes(q)
      )
      .slice(0, 50)
      .map(p => ({ product: p, locations: productBoxMap[p.id] ?? [] }));
  }, [searchQuery, products, productBoxMap]);

  const boxesByShelf = useMemo(() => {
    const map: Record<string, StorageBox[]> = {};
    for (const box of boxes) {
      const key = box.shelfId ?? '__none__';
      (map[key] ??= []).push(box);
    }
    return map;
  }, [boxes]);

  const unshelfedBoxes = boxesByShelf['__none__'] ?? [];

  const openNewBox = (shelfId: string | null) => { setEditingBox(null); setDefaultBoxShelfId(shelfId); setShowAddBox(true); };
  const openEditBox = (box: StorageBox) => { setEditingBox(box); setShowAddBox(true); };
  const openNewShelf = () => { setEditingShelf(null); setShowAddShelf(true); };
  const openEditShelf = (shelf: Shelf) => { setEditingShelf(shelf); setShowAddShelf(true); };

  // ── Sem loja selecionada (admin em "Pessoal", ou usuário que ainda não escolheu a loja) ──
  if (blocked) {
    return (
      <div className="bg-white dark:bg-[#1E1E18] p-6 sm:p-10 border border-[#E0D8BF] dark:border-white/[0.10] flex flex-col sm:flex-row sm:items-center gap-5 sm:gap-8">
        <div className="w-16 h-16 bg-on-surface/5 text-on-surface/20 flex items-center justify-center shrink-0">
          <Building2 size={32} />
        </div>
        <div className="min-w-0">
          <h4 className="text-lg font-black text-on-surface leading-tight uppercase tracking-[0.1em]">Escolha uma loja</h4>
          {isAdmin ? (
            <p className="text-sm text-on-surface/40 font-medium mt-1 leading-relaxed">
              O estoque é separado por loja. Selecione a loja em <b className="text-on-surface/60">Visualizar dados de</b>, no topo da página.
            </p>
          ) : companies.length === 0 ? (
            <p className="text-sm text-on-surface/40 font-medium mt-1 leading-relaxed">
              O estoque é separado por loja, e nenhuma loja está cadastrada ainda (Configurações › Dados).
            </p>
          ) : (
            <>
              <p className="text-sm text-on-surface/40 font-medium mt-1 leading-relaxed">
                O estoque é separado por loja. De qual loja você quer ver o estoque?
              </p>
              <div className="flex flex-wrap gap-2 mt-3">
                {companies.map(c => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setEstoqueCompany(c.id)}
                    className="h-9 px-3.5 inline-flex items-center gap-2 border border-[#E0D8BF] dark:border-white/[0.10] bg-[#FBF35E]/40 dark:bg-white/[0.04] text-[12px] font-extrabold text-on-surface hover:border-[#D81E1E] hover:text-[#D81E1E] transition-colors active:scale-[0.97]"
                  >
                    <Building2 size={13} className="opacity-60" />
                    {c.nome_fantasia}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      {/* Loja do estoque — só para quem não é admin (admin troca em "Visualizar dados de"). */}
      {!isAdmin && companies.length > 1 && company && (
        <div className="flex items-center gap-2 text-[11px] font-bold text-on-surface/50">
          <Building2 size={13} className="opacity-60 shrink-0" />
          <span className="uppercase tracking-[0.08em] text-[10px] font-black text-on-surface/40">Loja</span>
          <select
            value={company.id}
            onChange={e => setEstoqueCompany(e.target.value)}
            className="h-[28px] px-2 border border-[#E0D8BF] dark:border-white/[0.10] bg-white dark:bg-[#1E1E18] text-[12px] font-extrabold text-on-surface outline-none focus:border-[#D81E1E]"
          >
            {companies.map(c => <option key={c.id} value={c.id}>{c.nome_fantasia}</option>)}
          </select>
        </div>
      )}
      {/* Barra de ferramentas */}
      <div className="flex flex-wrap items-center gap-1.5">
        <form onSubmit={handleScan} className="relative group">
          <ScanLine size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-on-surface/30 group-focus-within:text-primary transition-colors pointer-events-none" />
          <input
            ref={scanRef}
            value={scanInput}
            onChange={e => { setScanInput(e.target.value.toUpperCase()); setScanError(''); }}
            placeholder="Buscar caixa: bipe a etiqueta ou digite o código…"
            className={cn(fieldCls, 'w-72 font-mono', scanError && '!border-[#D81E1E]')}
          />
          {scanInput && (
            <button type="button" onClick={() => { setScanInput(''); setScanError(''); }} className="absolute right-2 top-1/2 -translate-y-1/2 text-on-surface/30 hover:text-on-surface transition-colors">
              <X size={13} />
            </button>
          )}
        </form>

        <div className="relative group">
          <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-on-surface/30 group-focus-within:text-primary transition-colors pointer-events-none" />
          <input
            value={searchQuery}
            onChange={e => changeProductSearch(e.target.value)}
            placeholder="Buscar produto: nome, EAN ou SKU…"
            className={cn(fieldCls, 'w-72')}
          />
          {searchQuery && (
            <button type="button" onClick={() => changeProductSearch('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-on-surface/30 hover:text-on-surface transition-colors">
              <X size={13} />
            </button>
          )}
        </div>

        {!legacyMode && (
          <div className="flex border border-[#E0D8BF] dark:border-white/[0.10] bg-white dark:bg-[#1E1E18]">
            {([['planta', 'Planta', Map], ['mapa', 'Mapa', LayoutGrid], ['buscar', 'Buscar produto', Search], ['cardapio', 'Cardápio', BookOpen]] as const)
              .filter(([v]) => v !== 'cardapio' || isAdmin).map(([v, label, Icon], i) => (
              <button
                key={v}
                onClick={() => setView(v)}
                className={cn(
                  'h-[26px] flex items-center gap-1.5 px-2.5 text-[10.5px] font-extrabold uppercase tracking-[0.05em] whitespace-nowrap transition-colors',
                  i > 0 && 'border-l border-[#E0D8BF] dark:border-white/[0.10]',
                  activeView === v ? 'bg-primary text-white' : 'text-on-surface/45 hover:text-on-surface',
                )}
              >
                <Icon size={12} strokeWidth={2.5} />
                {label}
              </button>
            ))}
          </div>
        )}

        <div className="ml-auto flex items-center gap-1.5">
          <button onClick={openNewShelf} disabled={legacyMode} className={toolBtnCls}>
            <Plus size={13} strokeWidth={3} /> Prateleira
          </button>
          <button onClick={() => openNewBox(null)} disabled={legacyMode} className={toolBtnPrimaryCls}>
            <Plus size={13} strokeWidth={3} /> Caixa
          </button>
        </div>
      </div>

      {scanError && <p className="text-[11px] font-bold text-[#D81E1E]">{scanError}</p>}

      {legacyMode && (
        <div className="flex items-start gap-2.5 px-3 py-2.5 border border-[rgba(251,191,36,0.55)] dark:border-[rgba(251,191,36,0.40)] bg-[#FFFBEB] dark:bg-[rgba(251,191,36,0.07)] text-[12px] font-semibold text-[#92400E] dark:text-[#FCD34D]">
          <AlertTriangle size={14} className="shrink-0 mt-px" />
          <p>
            Você está em <b>Todas as empresas</b>. Aqui aparecem só as prateleiras e caixas que ainda não têm loja.
            Edite cada uma para atribuir uma loja. Para ver, criar e editar o estoque de uma loja, selecione-a em <b>Visualizar dados de</b>.
          </p>
        </div>
      )}

      {/* ─── PLANTA ─── */}
      {activeView === 'planta' && companyId && (
        <PlantaManager
          companyId={companyId}
          shelves={shelves}
          boxes={boxes}
          products={products}
          productBoxMap={productBoxMap}
          onSelectBox={setDetailBox}
          onEditShelf={openEditShelf}
          onCreateShelf={openNewShelf}
        />
      )}

      {/* ─── CARDÁPIO (só admin) ─── */}
      {activeView === 'cardapio' && company && (
        <CardapioManager key={company.id} companyId={company.id} companyName={company.nome_fantasia} />
      )}

      {/* ─── MAPA ─── */}
      {activeView === 'mapa' && (
        <div className="flex flex-col gap-2.5">
          {loading && (
            <div className="flex items-center justify-center py-10 bg-white dark:bg-[#1E1E18] border border-[#E0D8BF] dark:border-white/[0.10]">
              <Loader2 size={18} className="animate-spin text-on-surface/30" />
            </div>
          )}

          {!loading && shelves.length === 0 && boxes.length === 0 && (
            <div className="bg-white dark:bg-[#1E1E18] p-10 border border-[#E0D8BF] dark:border-white/[0.10] flex items-center gap-8">
              <div className="w-16 h-16 bg-on-surface/5 text-on-surface/20 flex items-center justify-center shrink-0">
                <Package size={32} />
              </div>
              <div>
                <h4 className="text-lg font-black text-on-surface leading-tight uppercase tracking-[0.1em]">
                  {legacyMode ? 'Tudo atribuído' : 'Estoque vazio'}
                </h4>
                <p className="text-sm text-on-surface/40 font-medium mt-1 leading-relaxed">
                  {legacyMode
                    ? 'Não há prateleiras nem caixas sem loja.'
                    : 'Crie uma prateleira e adicione caixas para começar.'}
                </p>
              </div>
            </div>
          )}

          {!loading && shelves.map(shelf => {
            const shelfBoxes = boxesByShelf[shelf.id] ?? [];
            return (
              <section key={shelf.id} className="bg-[#F1EAD3] dark:bg-[#181814] border border-[#E0D8BF] dark:border-white/[0.10]">
                <div className="h-[30px] flex items-center gap-2 pl-2.5 pr-1.5 bg-[#FFEC4D] border-b-[1.5px] border-[#8F7E10]">
                  <span className="text-[11px] font-black uppercase tracking-[0.08em] text-[#1A1A0E] truncate">{shelf.name}</span>
                  <span className="text-[10px] font-extrabold text-[rgba(26,26,10,0.55)] whitespace-nowrap">
                    {shelfBoxes.length} {shelfBoxes.length === 1 ? 'caixa' : 'caixas'}
                  </span>
                  {shelf.description && (
                    <span className="text-[10px] font-semibold text-[rgba(26,26,10,0.45)] truncate">· {shelf.description}</span>
                  )}
                  <div className="ml-auto flex gap-1">
                    <button onClick={() => openEditShelf(shelf)} className={headBtnCls} title={legacyMode ? 'Editar / atribuir loja' : 'Editar'}>
                      <Edit2 size={11} strokeWidth={2.5} />
                    </button>
                    <button onClick={() => deleteShelf(shelf)} className={cn(headBtnCls, 'hover:!text-[#D81E1E] hover:border-[#D81E1E]/35')} title="Excluir">
                      <Trash2 size={11} strokeWidth={2.5} />
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-x-3 gap-y-3.5 p-3">
                  {shelfBoxes.map(box => (
                    <BoxCard
                      key={box.id}
                      box={box}
                      onClick={() => setDetailBox(box)}
                      onEdit={() => openEditBox(box)}
                      onDelete={() => deleteBox(box)}
                      onLabel={() => setLabelBox(box)}
                    />
                  ))}
                  {!legacyMode && (
                    <button
                      onClick={() => openNewBox(shelf.id)}
                      className="mt-[14px] min-h-[100px] border-[1.5px] border-dashed border-[#CFC4A2] dark:border-white/[0.20] text-on-surface/30 hover:border-[#D4C000] hover:text-on-surface hover:bg-[#FFE500]/[0.05] flex flex-col items-center justify-center gap-1 text-[10.5px] font-extrabold uppercase tracking-[0.05em] transition-colors"
                    >
                      <Plus size={18} strokeWidth={2} />
                      Nova caixa
                    </button>
                  )}
                </div>
              </section>
            );
          })}

          {!loading && unshelfedBoxes.length > 0 && (
            <section className="bg-[#F1EAD3] dark:bg-[#181814] border border-[#E0D8BF] dark:border-white/[0.10]">
              <div className="h-[30px] flex items-center gap-2 px-2.5 bg-black/[0.035] dark:bg-white/[0.03] border-b border-[#E0D8BF] dark:border-white/[0.10]">
                <span className="text-[11px] font-black uppercase tracking-[0.08em] text-on-surface/45">Sem prateleira</span>
                <span className="text-[10px] font-extrabold text-on-surface/30">
                  {unshelfedBoxes.length} {unshelfedBoxes.length === 1 ? 'caixa' : 'caixas'}
                </span>
              </div>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-x-3 gap-y-3.5 p-3">
                {unshelfedBoxes.map(box => (
                  <BoxCard
                    key={box.id}
                    box={box}
                    onClick={() => setDetailBox(box)}
                    onEdit={() => openEditBox(box)}
                    onDelete={() => deleteBox(box)}
                    onLabel={() => setLabelBox(box)}
                  />
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      {/* ─── BUSCAR PRODUTO ─── */}
      {activeView === 'buscar' && (
        <div className="flex flex-col gap-1.5">
          {searchQuery.trim() && (
            <span className={cn(chipCls, 'self-start')}>
              <b className="font-black text-on-surface">{buscarResults.length}</b> {buscarResults.length === 1 ? 'produto' : 'produtos'}
            </span>
          )}

          {!searchQuery.trim() ? (
            <div className="bg-white dark:bg-[#1E1E18] px-6 py-8 border border-[#E0D8BF] dark:border-white/[0.10] text-sm text-on-surface/40 font-medium text-center">
              Digite no campo “Buscar produto”, acima, para encontrar em quais caixas desta loja um produto está guardado.
            </div>
          ) : buscarResults.length === 0 ? (
            <div className="bg-white dark:bg-[#1E1E18] px-6 py-8 border border-[#E0D8BF] dark:border-white/[0.10] text-sm text-on-surface/40 font-medium text-center">
              Nenhum produto encontrado.
            </div>
          ) : (
            <div className="bg-white dark:bg-[#1E1E18] border border-[#E0D8BF] dark:border-white/[0.10] overflow-x-auto">
              <table className="w-full min-w-[900px] table-fixed text-[13px] border-collapse [&_td]:h-10 [&_td]:px-2.5 [&_td]:whitespace-nowrap [&_td]:overflow-hidden [&_td]:text-ellipsis [&_td]:border-r [&_td]:border-b [&_td]:border-[#A8A290] dark:[&_td]:border-white/20 [&_td:last-child]:border-r-0">
                <colgroup>
                  <col style={{ width: 44 }} /><col /><col style={{ width: 160 }} /><col style={{ width: 380 }} />
                </colgroup>
                <thead>
                  <tr className="bg-[#FFEC4D]">
                    {([['#', 'text-right'], ['Produto', ''], ['EAN / SKU', ''], ['Onde está', '']] as const).map(([l, c], i, arr) => (
                      <th key={i} className={cn('h-8 px-2.5 text-left whitespace-nowrap text-[9px] font-black uppercase tracking-[0.10em] text-[rgba(26,26,10,0.55)]', c,
                        i === arr.length - 1 ? 'shadow-[inset_0_-1.5px_0_#8F7E10]' : 'shadow-[inset_-1px_0_0_#B8A31F,inset_0_-1.5px_0_#8F7E10]')}>{l}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {buscarResults.map(({ product, locations }, idx) => (
                    <tr
                      key={product.id}
                      className={cn(
                        'transition-colors',
                        idx % 2 === 0 ? 'bg-white dark:bg-[#1E1E18]' : 'bg-[#FAF7EE] dark:bg-[#1A1A15]',
                        'hover:bg-[#FFF8D0] dark:hover:bg-[#FFE500]/[0.06]',
                      )}
                    >
                      <td className="text-right font-mono text-[11px] text-on-surface/30">{idx + 1}</td>
                      <td>
                        <div className="flex items-center gap-2 min-w-0">
                          <div className="w-[26px] h-[26px] shrink-0 overflow-hidden bg-on-surface/[0.05] border border-[#E0D8BF] dark:border-white/[0.10] flex items-center justify-center">
                            {product.image
                              ? <img src={product.image} alt="" className="w-full h-full object-cover" />
                              : <Package size={12} className="text-on-surface/25" />}
                          </div>
                          <span className="font-bold text-on-surface truncate">{product.name}</span>
                        </div>
                      </td>
                      <td className="font-mono text-[12px] text-on-surface/60">{product.ean || product.sku || '—'}</td>
                      <td>
                        {locations.length === 0 ? (
                          <span className="inline-flex items-center h-[22px] px-[7px] border border-dashed border-[#CFC4A2] dark:border-white/[0.20] text-on-surface/30 text-[10px] font-extrabold uppercase tracking-[0.05em]">
                            Não alocado
                          </span>
                        ) : (
                          <div className="flex items-center gap-1 overflow-hidden">
                            {locations.map(box => (
                              <button
                                key={box.id}
                                onClick={() => setDetailBox(box)}
                                className="inline-flex items-center gap-1.5 h-[22px] px-[7px] shrink-0 bg-[#FFE500] border border-[#D4C000] text-[#1A1A0E] text-[11px] font-extrabold hover:bg-[#F5DB00] transition-colors"
                              >
                                <span className="font-mono">{box.code}</span>
                                {box.shelfName && <span className="text-[10px] font-bold opacity-60">· {box.shelfName}</span>}
                              </button>
                            ))}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ─── MODAIS ─── */}
      <AddEditShelfModal
        isOpen={showAddShelf}
        onClose={() => setShowAddShelf(false)}
        onSaved={fetchAll}
        editing={editingShelf}
        companyId={companyId}
        companies={companies}
      />
      <AddEditBoxModal
        isOpen={showAddBox}
        onClose={() => setShowAddBox(false)}
        onSaved={(created) => {
          fetchAll();
          // Caixa nova já abre para o usuário colocar os produtos.
          if (created) setDetailBox(created);
        }}
        editing={editingBox}
        shelves={shelves}
        defaultShelfId={defaultBoxShelfId}
        companyId={companyId}
        companies={companies}
        existingBoxes={boxes}
      />
      <BoxDetailModal
        isOpen={!!detailBox}
        onClose={() => setDetailBox(null)}
        box={detailBox}
        allProducts={products}
        onContentsChanged={fetchAll}
        onProductCreated={(p) => setCreatedProducts(prev => [p, ...prev])}
        onEdit={(box) => { setDetailBox(null); openEditBox(box); }}
      />
      <BoxLabelModal
        isOpen={!!labelBox}
        onClose={() => setLabelBox(null)}
        boxCode={labelBox?.code ?? ''}
        scanCode={labelBox?.scanCode}
        shelfName={labelBox?.shelfName}
      />
    </div>
  );
}

// ─── Cartão da caixa ──────────────────────────────────────────────────────────
interface BoxCardProps {
  box: StorageBox;
  onClick: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onLabel: () => void;
}

function BoxCard({ box, onClick, onEdit, onDelete, onLabel }: BoxCardProps) {
  const count = box.productCount ?? 0;
  // Caixa fechada desenhada só com linhas: tampa em trapézio com vinco no meio
  // (variante A aprovada em public/mockup-estoque-caixa-*.html). Cores = tokens do design system.
  const edgeCls = 'border-[#B5AA86] dark:border-[rgba(242,240,227,0.28)] group-hover:border-[#D4C000] dark:group-hover:border-[#FFE500]';
  return (
    <div
      onClick={onClick}
      className="group flex flex-col cursor-pointer transition-transform duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.985]"
    >
      {/* Tampa */}
      <svg viewBox="0 0 100 14" preserveAspectRatio="none" className="block h-[14px] w-[calc(100%-16px)] mx-2 overflow-visible" aria-hidden>
        <path
          d="M6 0 H94 L100 14 H0 Z M50 0 V14"
          vectorEffect="non-scaling-stroke"
          className="fill-[#FAF7EE] dark:fill-[#252520] stroke-[#B5AA86] dark:stroke-[rgba(242,240,227,0.28)] group-hover:stroke-[#D4C000] dark:group-hover:stroke-[#FFE500] transition-[stroke] duration-[130ms]"
        />
      </svg>
      {/* Frente */}
      <div className={cn('relative flex-1 flex flex-col bg-white dark:bg-[#1E1E18] border transition-colors duration-[130ms]', edgeCls)}>
        <span className="absolute left-1/2 top-0 h-[9px] border-l border-[#CFC4A2] dark:border-white/[0.16]" aria-hidden />
        <div className="flex items-end gap-2 px-2.5 pt-3.5 pb-2">
          <div className="min-w-0 flex-1">
            <p className="font-mono text-[19px] font-medium text-on-surface leading-none truncate">{box.code}</p>
            <p className="text-[10.5px] font-semibold text-on-surface/45 truncate mt-1">{box.description || '\u00A0'}</p>
          </div>
          {box.scanCode && (
            <span className="shrink-0 flex items-center gap-1 h-[18px] px-1.5 border border-[#E0D8BF] dark:border-white/[0.10] font-mono text-[9.5px] text-on-surface/50" title="Número do código de barras da etiqueta">
              <Barcode size={11} className="opacity-70" />{box.scanCode}
            </span>
          )}
        </div>
        <div className="mt-auto mx-2 h-[30px] flex items-center gap-1 border-t border-dashed border-[#CFC4A2] dark:border-white/[0.16]">
          <span className={cn(
            'text-[9px] font-black uppercase tracking-[0.05em] px-[5px] leading-4 border border-current whitespace-nowrap',
            count > 0 ? 'text-[#0A7A55] dark:text-[#34D399]' : 'text-on-surface/30',
          )}>
            {count === 0 ? 'Vazia' : `${count} ${count === 1 ? 'produto' : 'produtos'}`}
          </span>
          <div className="ml-auto flex gap-[3px] opacity-0 group-hover:opacity-100 transition-opacity duration-[130ms]" onClick={e => e.stopPropagation()}>
            <button onClick={onLabel} className={cn(smallBtnCls, 'hover:!bg-[#FFE500] hover:!border-[#D4C000] hover:!text-[#1A1A0E]')} title="Imprimir etiqueta">
              <Printer size={11} strokeWidth={2.2} />
            </button>
            <button onClick={onEdit} className={smallBtnCls} title="Editar">
              <Edit2 size={11} strokeWidth={2.2} />
            </button>
            <button onClick={onDelete} className={smallDelCls} title="Excluir">
              <Trash2 size={11} strokeWidth={2.2} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
