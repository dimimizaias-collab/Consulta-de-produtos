'use client';

import { useState, useEffect, useMemo, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { ArrowLeftRight, ArrowDownToLine, ArrowUpFromLine, X, Search, Plus, Minus, Package, CheckCircle2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { supabase } from '@/lib/supabase';
import { type StorageBox } from './AddEditBoxModal';
import { getCurrentActor } from './currentActor';
import {
  modalBackdropCls, modalCls, barCls, barChipCls, barTitleCls, barSubtitleCls, closeBtnCls,
  labelCls, inputCls, noSpinCls, segCls, segBtnCls, iconBtnCls, footerCls, btnCls, btnPrimaryCls, highlightBoxCls,
} from '../labelUi';

export type BoxContent = {
  id: string;
  boxId: string;
  productId: string;
  quantity: number;
  product?: any;
};

export type MoveType = 'entrada' | 'retirada';

interface MoveBoxItemsModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** Chamado após cada movimentação registrada (para recarregar conteúdo e histórico). */
  onMoved: () => void;
  box: StorageBox | null;
  allProducts: any[];
  contents: BoxContent[];
  initialType?: MoveType;
  initialProductId?: string | null;
}

const thumb = (p: any) => (
  <div className="w-8 h-8 shrink-0 overflow-hidden bg-on-surface/[0.06] border border-[#E0D8BF] dark:border-white/[0.10] flex items-center justify-center">
    {p?.image ? <img src={p.image} alt="" className="w-full h-full object-cover" /> : <Package size={14} className="text-on-surface/30" />}
  </div>
);

export function MoveBoxItemsModal({ isOpen, onClose, onMoved, box, allProducts, contents, initialType = 'entrada', initialProductId }: MoveBoxItemsModalProps) {
  const [type, setType] = useState<MoveType>(initialType);
  const [product, setProduct] = useState<any>(null);
  const [search, setSearch] = useState('');
  const [qty, setQty] = useState('1');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const qtyRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    setType(initialType);
    setProduct(initialProductId ? allProducts.find(p => p.id === initialProductId) ?? null : null);
    setSearch(''); setQty('1'); setNote(''); setError(''); setSuccess('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, initialType, initialProductId]);

  const inBox = (productId?: string) => contents.find(c => c.productId === productId)?.quantity ?? 0;
  const current = product ? inBox(product.id) : 0;
  const qtyNum = Math.max(0, parseInt(qty, 10) || 0);
  const after = type === 'entrada' ? current + qtyNum : current - qtyNum;
  const overdraw = type === 'retirada' && !!product && qtyNum > current;

  // Retirada: só produtos que estão na caixa. Entrada: qualquer produto do cadastro.
  const pool = useMemo(
    () => type === 'retirada' ? contents.map(c => c.product).filter(Boolean) : allProducts,
    [type, contents, allProducts],
  );

  const results = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return type === 'retirada' ? pool.slice(0, 8) : [];
    return pool
      .filter((p: any) => p.name?.toLowerCase().includes(q) || p.ean?.toLowerCase().includes(q) || p.sku?.toLowerCase().includes(q))
      .slice(0, 8);
  }, [search, pool, type]);

  const pick = (p: any) => {
    setProduct(p); setSearch(''); setError(''); setSuccess('');
    setTimeout(() => qtyRef.current?.select(), 0);
  };

  const onSearchEnter = () => {
    const q = search.trim().toLowerCase();
    if (!q) return;
    const exact = pool.find((p: any) => p.ean?.toLowerCase() === q || p.sku?.toLowerCase() === q);
    if (exact) pick(exact);
    else if (results.length === 1) pick(results[0]);
    else if (type === 'retirada' && allProducts.some(p => p.ean?.toLowerCase() === q))
      setError('Esse produto não está nesta caixa.');
  };

  const switchType = (t: MoveType) => {
    setType(t); setError(''); setSuccess('');
    if (t === 'retirada' && product && inBox(product.id) === 0) setProduct(null);
  };

  const handleSave = async () => {
    if (!box || !product) { setError('Escolha um produto.'); return; }
    if (qtyNum <= 0) { setError('Informe uma quantidade maior que zero.'); return; }
    if (overdraw) { setError(`A caixa tem só ${current} unidade(s) deste produto.`); return; }
    setSaving(true); setError('');
    try {
      const actor = await getCurrentActor();
      const { error: rpcError } = await supabase.rpc('box_move', {
        p_box_id: box.id,
        p_product_id: product.id,
        p_type: type,
        p_quantity: qtyNum,
        p_note: note.trim() || null,
        p_user_id: actor.id,
        p_user_name: actor.name,
      });
      if (rpcError) {
        if (rpcError.message?.includes('SALDO_INSUFICIENTE')) setError('Saldo insuficiente na caixa — o conteúdo mudou, confira e tente de novo.');
        else if (rpcError.code === 'PGRST202' || rpcError.message?.includes('box_move')) setError('Função box_move não encontrada no banco. Rode a migração 20261202_estoque_movimentacoes.sql no Supabase.');
        else setError('Não foi possível registrar a movimentação.');
        onMoved();
        return;
      }
      setSuccess(`${type === 'entrada' ? 'Entrada' : 'Retirada'} de ${qtyNum} × ${product.name} registrada.`);
      setProduct(null); setQty('1'); setNote('');
      onMoved();
      setTimeout(() => searchRef.current?.focus(), 0);
    } finally {
      setSaving(false);
    }
  };

  const isEntrada = type === 'entrada';

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="fixed inset-0 z-[60] flex items-center justify-center p-4"
        >
          <div className={modalBackdropCls} onClick={onClose} />
          <motion.div
            initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.97 }}
            transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
            className={cn(modalCls, 'max-w-lg')}
          >
            <div className={barCls}>
              <div className={barChipCls}><ArrowLeftRight size={15} strokeWidth={2.5} /></div>
              <div className="flex-1 min-w-0">
                <p className={cn(barTitleCls, 'font-mono')}>{box?.code}</p>
                <p className={barSubtitleCls}>Movimentar produtos</p>
              </div>
              <button onClick={onClose} className={closeBtnCls}><X size={14} strokeWidth={2.5} /></button>
            </div>

            <div className="flex-1 overflow-y-auto p-3.5 flex flex-col gap-3">
              <div className={cn(segCls, 'self-start')}>
                <button onClick={() => switchType('entrada')} className={cn(segBtnCls(isEntrada), 'h-7 px-3 text-[10px]')}>
                  <ArrowDownToLine size={12} strokeWidth={2.5} /> Entrada
                </button>
                <button onClick={() => switchType('retirada')} className={cn(segBtnCls(!isEntrada), 'h-7 px-3 text-[10px]')}>
                  <ArrowUpFromLine size={12} strokeWidth={2.5} /> Retirada
                </button>
              </div>

              <div>
                <label className={labelCls}>Produto *</label>
                {product ? (
                  <div className="h-12 flex items-center gap-2.5 px-2.5 bg-white dark:bg-[#1E1E18] border border-[#E0D8BF] dark:border-white/[0.10]">
                    {thumb(product)}
                    <div className="flex-1 min-w-0">
                      <p className="text-[12.5px] font-bold text-on-surface truncate">{product.name}</p>
                      <p className="text-[10px] font-mono text-on-surface/40 truncate">{product.ean || product.sku || '—'}</p>
                    </div>
                    <span className="text-[10.5px] font-bold text-on-surface/50 shrink-0">Na caixa: <b className="font-mono text-on-surface">{current}</b></span>
                    <button onClick={() => { setProduct(null); setTimeout(() => searchRef.current?.focus(), 0); }} className={iconBtnCls} title="Trocar produto">
                      <X size={11} strokeWidth={2.5} />
                    </button>
                  </div>
                ) : (
                  <div className="relative">
                    <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-on-surface/30 pointer-events-none" />
                    <input
                      ref={searchRef}
                      autoFocus
                      value={search}
                      onChange={e => { setSearch(e.target.value); setError(''); }}
                      onKeyDown={e => e.key === 'Enter' && onSearchEnter()}
                      placeholder={isEntrada ? 'Nome, EAN ou SKU (ou bipe o código)…' : 'Buscar produto da caixa…'}
                      className={cn(inputCls, 'pl-8')}
                    />
                    {results.length > 0 && (
                      <div className="absolute top-[calc(100%+4px)] left-0 right-0 z-10 max-h-[300px] overflow-y-auto bg-white dark:bg-[#2E2E28] border border-[#E0D8BF] dark:border-white/[0.10] shadow-xl">
                        {results.map((p: any, i: number) => (
                          <button
                            key={p.id}
                            onClick={() => pick(p)}
                            className={cn(
                              'w-full h-11 flex items-center gap-2.5 px-2.5 text-left hover:bg-[#FFF8D0] dark:hover:bg-[#FFE500]/[0.06] transition-colors',
                              i > 0 && 'border-t border-[#E0D8BF] dark:border-white/[0.08]',
                            )}
                          >
                            {thumb(p)}
                            <div className="flex-1 min-w-0">
                              <p className="text-[12px] font-bold text-on-surface truncate">{p.name}</p>
                              <p className="text-[10px] font-mono text-on-surface/40">{p.ean || p.sku || '—'}</p>
                            </div>
                            {inBox(p.id) > 0 && (
                              <span className="text-[10px] font-bold text-on-surface/45 shrink-0">na caixa: <b className="font-mono">{inBox(p.id)}</b></span>
                            )}
                          </button>
                        ))}
                      </div>
                    )}
                    {!isEntrada && contents.length === 0 && (
                      <p className="text-[10.5px] font-semibold text-on-surface/40 mt-1">A caixa está vazia — não há o que retirar.</p>
                    )}
                  </div>
                )}
              </div>

              <div className="flex gap-3 items-end">
                <div>
                  <label className={labelCls}>Quantidade *</label>
                  <div className="flex items-center gap-1">
                    <button onClick={() => setQty(String(Math.max(1, qtyNum - 1)))} className={cn(iconBtnCls, 'w-[34px] h-[34px]')}><Minus size={12} strokeWidth={2.5} /></button>
                    <input
                      ref={qtyRef}
                      type="number"
                      min={1}
                      inputMode="numeric"
                      value={qty}
                      onChange={e => { setQty(e.target.value.replace(/\D/g, '')); setError(''); }}
                      onKeyDown={e => e.key === 'Enter' && handleSave()}
                      className={cn(inputCls, noSpinCls, 'w-20 text-center font-mono', overdraw && '!border-[#D81E1E]')}
                    />
                    <button onClick={() => setQty(String(qtyNum + 1))} className={cn(iconBtnCls, 'w-[34px] h-[34px]')}><Plus size={12} strokeWidth={2.5} /></button>
                    {!isEntrada && product && current > 0 && (
                      <button onClick={() => setQty(String(current))} className={cn(btnCls, 'h-[34px] px-3 text-[10.5px]')}>Tudo</button>
                    )}
                  </div>
                </div>
                {product && qtyNum > 0 && (
                  <div className={cn(highlightBoxCls, 'h-[34px] px-3 flex items-center text-[11.5px] font-bold text-on-surface/70 ml-auto')}>
                    Fica na caixa:&nbsp;<b className={cn('font-mono text-[13px]', after < 0 ? 'text-[#D81E1E]' : 'text-on-surface')}>{Math.max(after, 0)}</b>
                  </div>
                )}
              </div>

              <div>
                <label className={labelCls}>Observação (opcional)</label>
                <input
                  value={note}
                  onChange={e => setNote(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && handleSave()}
                  placeholder={isEntrada ? 'Ex: Reposição da nota 1234' : 'Ex: Levado para a gôndola'}
                  className={inputCls}
                />
              </div>

              {overdraw && <p className="text-[11px] font-bold text-[#D81E1E]">A caixa tem só {current} unidade(s) deste produto.</p>}
              {error && <p className="text-[11px] font-bold text-[#D81E1E]">{error}</p>}
              {success && (
                <p className="flex items-center gap-1.5 text-[11px] font-bold text-[#1F8A4C] dark:text-[#4ADE80]">
                  <CheckCircle2 size={13} strokeWidth={2.5} /> {success}
                </p>
              )}
            </div>

            <div className={footerCls}>
              <button onClick={onClose} className={btnCls}>Concluído</button>
              <button
                onClick={handleSave}
                disabled={saving || !product || qtyNum <= 0 || overdraw}
                className={cn(btnPrimaryCls, 'flex-1')}
              >
                {isEntrada ? <ArrowDownToLine size={14} strokeWidth={2.5} /> : <ArrowUpFromLine size={14} strokeWidth={2.5} />}
                {saving ? 'Registrando…' : isEntrada ? 'Registrar entrada' : 'Registrar retirada'}
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
