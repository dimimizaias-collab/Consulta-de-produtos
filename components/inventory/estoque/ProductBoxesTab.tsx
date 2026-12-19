'use client';

import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  Package, PackagePlus, Archive, Search, X, Plus, Minus, Wand2, Loader2, CheckCircle2, ArrowDownToLine, Building2,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { supabase } from '@/lib/supabase';
import { useCompanyScope } from '@/lib/company-scope';
import { type StorageBox, normalizeBoxCode, nextSequentialCode, fetchCompanyCodes } from './AddEditBoxModal';
import { type Shelf } from './AddEditShelfModal';
import { getCurrentActor } from './currentActor';
import {
  sectionCls, sectionHeadCls, sectionTitleCls, sectionCountCls, labelCls, inputCls, noSpinCls,
  segCls, segBtnCls, iconBtnCls, btnCls, btnPrimaryCls, highlightBoxCls,
} from '../labelUi';

type BoxRow = StorageBox & { qty: number };
type Mode = 'existente' | 'nova';

interface ProductBoxesTabProps {
  productId: string | null;
  productName: string;
}

/**
 * Aba "Estoque" do Editar Produto: mostra em quais caixas da loja o produto está e
 * deixa dar entrada dele numa caixa existente ou numa caixa nova criada aqui mesmo.
 * Fica dentro do <form> do Editar Produto — todo botão é type="button".
 */
export function ProductBoxesTab({ productId, productName }: ProductBoxesTabProps) {
  // Mesma loja do Estoque (admin: "Visualizar dados de"; demais: a loja escolhida no Estoque).
  const { estoqueCompany: company, isAdmin, companies, setEstoqueCompany } = useCompanyScope();
  const companyId = company?.id ?? null;

  const [shelves, setShelves] = useState<Shelf[]>([]);
  const [boxes, setBoxes] = useState<StorageBox[]>([]);
  const [qtyByBox, setQtyByBox] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [mode, setMode] = useState<Mode>('existente');
  const [selectedBox, setSelectedBox] = useState<StorageBox | null>(null);
  const [search, setSearch] = useState('');
  const [newCode, setNewCode] = useState('');
  const [newShelfId, setNewShelfId] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [generating, setGenerating] = useState(false);
  const [qty, setQty] = useState('1');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const qtyRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    if (!companyId) { setLoading(false); return; }
    setLoading(true); setLoadError('');
    const [shelvesRes, boxesRes] = await Promise.all([
      supabase.from('shelves').select('*').eq('company_id', companyId).order('name', { ascending: true }),
      supabase.from('storage_boxes').select('*').eq('company_id', companyId).order('code', { ascending: true }),
    ]);
    if (shelvesRes.error || boxesRes.error) {
      setLoadError('Não foi possível carregar as caixas desta loja.');
      setLoading(false);
      return;
    }
    const shelfMap: Record<string, string> = {};
    for (const s of shelvesRes.data ?? []) shelfMap[s.id] = s.name;
    const mapped: StorageBox[] = (boxesRes.data ?? []).map((b: any) => ({
      id: b.id, code: b.code, shelfId: b.shelf_id, companyId: b.company_id ?? null, scanCode: b.scan_code ?? null,
      description: b.description, shelfName: b.shelf_id ? shelfMap[b.shelf_id] : undefined,
    }));
    const qtys: Record<string, number> = {};
    if (productId && mapped.length) {
      const { data } = await supabase
        .from('box_contents').select('box_id, quantity')
        .eq('product_id', productId).in('box_id', mapped.map(b => b.id));
      for (const r of data ?? []) qtys[r.box_id] = r.quantity;
    }
    setShelves((shelvesRes.data ?? []).map((s: any) => ({ id: s.id, name: s.name, description: s.description, companyId: s.company_id ?? null })));
    setBoxes(mapped);
    setQtyByBox(qtys);
    setLoading(false);
  }, [companyId, productId]);

  useEffect(() => {
    setSelectedBox(null); setSearch(''); setError(''); setSuccess('');
    load();
  }, [load]);

  const inBoxes: BoxRow[] = useMemo(
    () => boxes.filter(b => (qtyByBox[b.id] ?? 0) > 0).map(b => ({ ...b, qty: qtyByBox[b.id] })),
    [boxes, qtyByBox],
  );
  const total = inBoxes.reduce((s, b) => s + b.qty, 0);

  const results = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return boxes.slice(0, 8);
    return boxes.filter(b =>
      b.code.toLowerCase().includes(q) ||
      b.scanCode?.includes(q) ||
      b.description?.toLowerCase().includes(q) ||
      b.shelfName?.toLowerCase().includes(q),
    ).slice(0, 8);
  }, [search, boxes]);

  const duplicate = useMemo(() => {
    if (mode !== 'nova' || !newCode.trim()) return null;
    const n = normalizeBoxCode(newCode);
    return boxes.find(b => normalizeBoxCode(b.code) === n) ?? null;
  }, [mode, newCode, boxes]);

  const qtyNum = Math.max(0, parseInt(qty, 10) || 0);
  const currentInSelected = selectedBox ? (qtyByBox[selectedBox.id] ?? 0) : 0;

  const pickBox = (b: StorageBox) => {
    setMode('existente'); setSelectedBox(b); setSearch(''); setError(''); setSuccess('');
    setTimeout(() => qtyRef.current?.select(), 0);
  };

  const onSearchEnter = () => {
    const q = search.trim().toUpperCase();
    if (!q) return;
    const exact = boxes.find(b => b.scanCode === q || normalizeBoxCode(b.code) === normalizeBoxCode(q));
    if (exact) pickBox(exact);
    else if (results.length === 1) pickBox(results[0]);
    else if (results.length === 0) setError(`Caixa ${q} não encontrada nesta loja — crie em "Nova caixa".`);
  };

  const switchMode = (m: Mode) => {
    setMode(m); setError(''); setSuccess('');
    if (m === 'nova') {
      if (!newShelfId) setNewShelfId(shelves[0]?.id ?? '');
      setTimeout(() => codeRef.current?.focus(), 0);
    } else {
      setTimeout(() => searchRef.current?.focus(), 0);
    }
  };

  const handleGenerate = async () => {
    if (!companyId) return;
    setGenerating(true);
    try {
      const rows = await fetchCompanyCodes(companyId);
      setNewCode(nextSequentialCode((rows ?? boxes).map(b => b.code)));
      setError('');
    } finally {
      setGenerating(false);
    }
  };

  /** Cria a caixa na loja selecionada. Devolve null (e mostra o erro) se não conseguir. */
  const createBox = async (): Promise<StorageBox | null> => {
    const rows = await fetchCompanyCodes(companyId);
    const n = normalizeBoxCode(newCode);
    const clash = rows?.find(b => normalizeBoxCode(b.code) === n);
    if (clash) { setError(`Já existe a caixa ${clash.code} nesta loja — escolha em "Caixa existente".`); return null; }
    const { data, error: insError } = await supabase
      .from('storage_boxes')
      .insert([{
        code: newCode.trim().toUpperCase(),
        shelf_id: newShelfId || null,
        description: newDescription.trim() || null,
        company_id: companyId,
      }])
      .select()
      .single();
    if (insError?.code === '23505') { setError('Este código de caixa já existe nesta loja.'); return null; }
    if (insError || !data) {
      setError(`Não foi possível criar a caixa${insError ? `: ${insError.message}` : '.'}`);
      if (insError) console.error('[estoque] criar caixa pelo produto falhou', insError);
      return null;
    }
    return {
      id: data.id, code: data.code, shelfId: data.shelf_id, companyId: data.company_id ?? null, scanCode: data.scan_code ?? null,
      description: data.description, shelfName: shelves.find(s => s.id === data.shelf_id)?.name,
    };
  };

  const handleSave = async () => {
    if (!productId || !companyId) return;
    if (mode === 'existente' && !selectedBox) { setError('Escolha uma caixa.'); searchRef.current?.focus(); return; }
    if (mode === 'nova') {
      if (!newCode.trim()) { setError('Informe o código da nova caixa.'); codeRef.current?.focus(); return; }
      if (duplicate) { setError(`Já existe a caixa ${duplicate.code} nesta loja.`); return; }
    }
    if (qtyNum <= 0) { setError('Informe uma quantidade maior que zero.'); return; }
    setSaving(true); setError(''); setSuccess('');
    try {
      let target = selectedBox;
      const creating = mode === 'nova';
      if (creating) {
        target = await createBox();
        if (!target) return;
        // A caixa já existe: se a entrada falhar, ela fica escolhida para tentar de novo.
        setBoxes(prev => [...prev, target!].sort((a, b) => a.code.localeCompare(b.code, 'pt-BR', { numeric: true })));
        setMode('existente'); setSelectedBox(target);
        setNewCode(''); setNewDescription('');
      }
      const actor = await getCurrentActor();
      const { data: after, error: rpcError } = await supabase.rpc('box_move', {
        p_box_id: target!.id,
        p_product_id: productId,
        p_type: 'entrada',
        p_quantity: qtyNum,
        p_note: note.trim() || null,
        p_user_id: actor.id,
        p_user_name: actor.name,
      });
      if (rpcError) {
        if (rpcError.code === 'PGRST202') setError('Função box_move não encontrada no banco. Rode a migração 20261202_estoque_movimentacoes.sql no Supabase.');
        else setError(`${creating ? `Caixa ${target!.code} criada, mas não` : 'Não'} foi possível registrar a entrada: ${rpcError.message}`);
        console.error('[estoque] box_move pelo produto falhou', rpcError);
        return;
      }
      setQtyByBox(prev => ({ ...prev, [target!.id]: typeof after === 'number' ? after : (prev[target!.id] ?? 0) + qtyNum }));
      setSuccess(`${creating ? `Caixa ${target!.code} criada e ` : ''}${qtyNum} × ${productName} adicionado${qtyNum > 1 ? 's' : ''} à caixa ${target!.code}.`);
      setSelectedBox(null); setQty('1'); setNote('');
    } finally {
      setSaving(false);
    }
  };

  if (!productId) {
    return <p className="py-10 text-center text-[12px] font-semibold text-on-surface/45">Salve o produto antes de guardá-lo numa caixa.</p>;
  }

  if (!companyId) {
    return (
      <div className="flex flex-col items-center justify-center py-14 text-center text-on-surface/50">
        <Building2 size={28} className="mb-2 opacity-50" />
        <p className="text-[13px] font-bold">Selecione uma loja</p>
        {isAdmin || companies.length === 0 ? (
          <p className="text-[11.5px] mt-1 max-w-xs">As caixas de estoque são separadas por loja — escolha a loja em “Visualizar dados de”.</p>
        ) : (
          <>
            <p className="text-[11.5px] mt-1 max-w-xs">As caixas de estoque são separadas por loja. De qual loja?</p>
            <div className="flex flex-wrap justify-center gap-2 mt-3">
              {companies.map(c => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setEstoqueCompany(c.id)}
                  className="h-8 px-3 border border-[#E0D8BF] dark:border-white/[0.10] text-[11.5px] font-extrabold text-on-surface hover:border-[#D81E1E] hover:text-[#D81E1E] transition-colors"
                >
                  {c.nome_fantasia}
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    );
  }

  const isNova = mode === 'nova';

  return (
    <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-start">
      {/* Onde está */}
      <div className={sectionCls}>
        <div className={sectionHeadCls}>
          <Archive size={12} strokeWidth={2.4} className="text-[#D81E1E]" />
          <span className={sectionTitleCls}>Caixas com este produto · {company?.nome_fantasia}</span>
          {!loading && <span className={sectionCountCls}>{total} un.</span>}
        </div>
        <div className="p-2.5">
          {loading ? (
            <p className="py-6 flex items-center justify-center gap-2 text-[12px] font-semibold text-on-surface/45">
              <Loader2 size={14} className="animate-spin" /> Carregando caixas…
            </p>
          ) : loadError ? (
            <p className="py-6 text-center text-[12px] font-bold text-[#D81E1E]">{loadError}</p>
          ) : inBoxes.length === 0 ? (
            <p className="py-6 text-center text-[12px] font-semibold text-on-surface/45">Este produto ainda não está em nenhuma caixa desta loja.</p>
          ) : (
            <div className="flex flex-col">
              {inBoxes.map((b, i) => (
                <div
                  key={b.id}
                  className={cn(
                    'h-11 flex items-center gap-2.5 px-2.5 bg-white dark:bg-[#1E1E18] border border-[#E0D8BF] dark:border-white/[0.10]',
                    i > 0 && 'border-t-0',
                  )}
                >
                  <Package size={14} className="text-on-surface/35 shrink-0" />
                  <div className="flex-1 min-w-0">
                    <p className="text-[12.5px] font-black font-mono text-on-surface truncate">{b.code}</p>
                    <p className="text-[10px] font-semibold text-on-surface/45 truncate">
                      {b.shelfName ?? 'Sem prateleira'}{b.description ? ` · ${b.description}` : ''}
                    </p>
                  </div>
                  <span className="text-[10.5px] font-bold text-on-surface/50 shrink-0">
                    <b className="font-mono text-[13px] text-on-surface">{b.qty}</b> un.
                  </span>
                  <button type="button" onClick={() => pickBox(b)} className={iconBtnCls} title={`Adicionar mais nesta caixa (${b.code})`}>
                    <Plus size={12} strokeWidth={2.5} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Adicionar */}
      <div className={sectionCls}>
        <div className={sectionHeadCls}>
          <ArrowDownToLine size={12} strokeWidth={2.4} className="text-[#D81E1E]" />
          <span className={sectionTitleCls}>Adicionar a uma caixa</span>
        </div>
        <div className="p-2.5 flex flex-col gap-3">
          <div className={cn(segCls, 'self-start')}>
            <button type="button" onClick={() => switchMode('existente')} className={cn(segBtnCls(!isNova), 'h-7 px-3 text-[10px]')}>
              <Package size={12} strokeWidth={2.5} /> Caixa existente
            </button>
            <button type="button" onClick={() => switchMode('nova')} className={cn(segBtnCls(isNova), 'h-7 px-3 text-[10px]')}>
              <PackagePlus size={12} strokeWidth={2.5} /> Nova caixa
            </button>
          </div>

          {!isNova ? (
            <div>
              <label className={labelCls}>Caixa *</label>
              {selectedBox ? (
                <div className="h-11 flex items-center gap-2.5 px-2.5 bg-white dark:bg-[#1E1E18] border border-[#E0D8BF] dark:border-white/[0.10]">
                  <Package size={14} className="text-on-surface/35 shrink-0" />
                  <div className="flex-1 min-w-0">
                    <p className="text-[12.5px] font-black font-mono text-on-surface truncate">{selectedBox.code}</p>
                    <p className="text-[10px] font-semibold text-on-surface/45 truncate">
                      {selectedBox.shelfName ?? 'Sem prateleira'}{selectedBox.description ? ` · ${selectedBox.description}` : ''}
                    </p>
                  </div>
                  <span className="text-[10.5px] font-bold text-on-surface/50 shrink-0">Na caixa: <b className="font-mono text-on-surface">{currentInSelected}</b></span>
                  <button type="button" onClick={() => { setSelectedBox(null); setTimeout(() => searchRef.current?.focus(), 0); }} className={iconBtnCls} title="Trocar caixa">
                    <X size={11} strokeWidth={2.5} />
                  </button>
                </div>
              ) : boxes.length === 0 && !loading ? (
                <p className="text-[11px] font-semibold text-on-surface/50">
                  Nenhuma caixa cadastrada nesta loja.{' '}
                  <button type="button" onClick={() => switchMode('nova')} className="font-black text-[#D81E1E] hover:underline">Criar a primeira</button>
                </p>
              ) : (
                <div className="relative">
                  <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-on-surface/30 pointer-events-none" />
                  <input
                    ref={searchRef}
                    value={search}
                    onChange={e => { setSearch(e.target.value); setError(''); setSuccess(''); }}
                    onKeyDown={e => e.key === 'Enter' && onSearchEnter()}
                    placeholder="Código da caixa, prateleira ou descrição (ou bipe a etiqueta)…"
                    className={cn(inputCls, 'pl-8')}
                  />
                  {results.length > 0 && (
                    <div className="mt-1 max-h-[264px] overflow-y-auto bg-white dark:bg-[#2E2E28] border border-[#E0D8BF] dark:border-white/[0.10]">
                      {results.map((b, i) => (
                        <button
                          type="button"
                          key={b.id}
                          onClick={() => pickBox(b)}
                          className={cn(
                            'w-full h-11 flex items-center gap-2.5 px-2.5 text-left hover:bg-[#FFF8D0] dark:hover:bg-[#FFE500]/[0.06] transition-colors',
                            i > 0 && 'border-t border-[#E0D8BF] dark:border-white/[0.08]',
                          )}
                        >
                          <Package size={14} className="text-on-surface/35 shrink-0" />
                          <div className="flex-1 min-w-0">
                            <p className="text-[12px] font-black font-mono text-on-surface truncate">{b.code}</p>
                            <p className="text-[10px] font-semibold text-on-surface/45 truncate">
                              {b.shelfName ?? 'Sem prateleira'}{b.description ? ` · ${b.description}` : ''}
                            </p>
                          </div>
                          {(qtyByBox[b.id] ?? 0) > 0 && (
                            <span className="text-[10px] font-bold text-on-surface/45 shrink-0">já tem: <b className="font-mono">{qtyByBox[b.id]}</b></span>
                          )}
                        </button>
                      ))}
                    </div>
                  )}
                  <button type="button" onClick={() => switchMode('nova')} className="mt-1 text-[10.5px] font-black text-[#D81E1E] hover:underline">
                    Não achou a caixa? Criar nova
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className={cn(highlightBoxCls, 'p-2.5 flex flex-col gap-2.5')}>
              <div>
                <label className={labelCls}>Código da nova caixa *</label>
                <div className="flex gap-2">
                  <input
                    ref={codeRef}
                    value={newCode}
                    onChange={e => { setNewCode(e.target.value.toUpperCase()); setError(''); setSuccess(''); }}
                    onKeyDown={e => e.key === 'Enter' && qtyRef.current?.select()}
                    placeholder="Ex: 01"
                    className={cn(inputCls, 'font-mono flex-1', duplicate && '!border-[#D81E1E]')}
                  />
                  <button
                    type="button"
                    onClick={handleGenerate}
                    disabled={generating}
                    title="Gerar o próximo código da sequência (01, 02, 03…)"
                    className={cn(btnCls, 'h-[34px] px-3 shrink-0')}
                  >
                    {generating ? <Loader2 size={13} strokeWidth={2.5} className="animate-spin" /> : <Wand2 size={13} strokeWidth={2.5} />}
                    Gerar
                  </button>
                </div>
                {duplicate && (
                  <p className="text-[10.5px] font-bold text-[#D81E1E] mt-1">
                    A caixa {duplicate.code} já existe nesta loja.{' '}
                    <button type="button" onClick={() => pickBox(duplicate)} className="underline font-black">Usar esta caixa</button>
                  </p>
                )}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className={labelCls}>Prateleira</label>
                  <select value={newShelfId} onChange={e => setNewShelfId(e.target.value)} className={cn(inputCls, 'cursor-pointer')}>
                    <option value="">Sem prateleira</option>
                    {shelves.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Descrição (opcional)</label>
                  <input
                    value={newDescription}
                    onChange={e => setNewDescription(e.target.value)}
                    placeholder="Ex: Utilidades pequenas"
                    className={inputCls}
                  />
                </div>
              </div>
              <p className="text-[10.5px] font-semibold text-on-surface/45">
                A caixa é criada em {company?.nome_fantasia}. A etiqueta pode ser impressa depois em Estoque.
              </p>
            </div>
          )}

          <div className="flex gap-3 items-end flex-wrap">
            <div>
              <label className={labelCls}>Quantidade *</label>
              <div className="flex items-center gap-1">
                <button type="button" onClick={() => setQty(String(Math.max(1, qtyNum - 1)))} className={cn(iconBtnCls, 'w-[34px] h-[34px]')}><Minus size={12} strokeWidth={2.5} /></button>
                <input
                  ref={qtyRef}
                  type="number"
                  min={1}
                  inputMode="numeric"
                  value={qty}
                  onChange={e => { setQty(e.target.value.replace(/\D/g, '')); setError(''); }}
                  onKeyDown={e => e.key === 'Enter' && handleSave()}
                  className={cn(inputCls, noSpinCls, 'w-20 text-center font-mono')}
                />
                <button type="button" onClick={() => setQty(String(qtyNum + 1))} className={cn(iconBtnCls, 'w-[34px] h-[34px]')}><Plus size={12} strokeWidth={2.5} /></button>
              </div>
            </div>
            <div className="flex-1 min-w-[160px]">
              <label className={labelCls}>Observação (opcional)</label>
              <input
                value={note}
                onChange={e => setNote(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && handleSave()}
                placeholder="Ex: Reposição da nota 1234"
                className={inputCls}
              />
            </div>
          </div>

          {error && <p className="text-[11px] font-bold text-[#D81E1E]">{error}</p>}
          {success && (
            <p className="flex items-center gap-1.5 text-[11px] font-bold text-[#1F8A4C] dark:text-[#4ADE80]">
              <CheckCircle2 size={13} strokeWidth={2.5} /> {success}
            </p>
          )}

          <button
            type="button"
            onClick={handleSave}
            disabled={saving || loading || qtyNum <= 0 || (isNova ? (!newCode.trim() || !!duplicate) : !selectedBox)}
            className={cn(btnPrimaryCls, 'w-full')}
          >
            {isNova ? <PackagePlus size={14} strokeWidth={2.5} /> : <ArrowDownToLine size={14} strokeWidth={2.5} />}
            {saving ? 'Salvando…' : isNova ? 'Criar caixa e adicionar' : 'Adicionar à caixa'}
          </button>
        </div>
      </div>
    </div>
  );
}
