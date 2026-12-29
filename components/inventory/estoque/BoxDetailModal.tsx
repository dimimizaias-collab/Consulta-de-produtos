'use client';

import { useState, useEffect, useMemo } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Package, X, Printer, Edit2, ArrowLeftRight, ArrowDownToLine, ArrowUpFromLine, History, Boxes, Search } from 'lucide-react';
import { cn } from '@/lib/utils';
import { supabase } from '@/lib/supabase';
import { BoxLabelModal } from './BoxLabelModal';
import type { BoxPrintRequestConfig } from './boxLabel';
import { MoveBoxItemsModal, type BoxContent, type MoveType } from './MoveBoxItemsModal';
import { type StorageBox } from './AddEditBoxModal';
import {
  modalBackdropCls, modalCls, barCls, barChipCls, barTitleCls, barSubtitleCls, closeBtnCls,
  sectionCls, sectionHeadCls, sectionTitleCls, sectionCountCls, rowCls, inputCls, segCls, segBtnCls,
  footerCls, btnCls, btnPrimaryCls,
} from '../labelUi';

type Movement = {
  id: string;
  productId: string | null;
  productName: string | null;
  productEan: string | null;
  type: MoveType;
  quantity: number;
  quantityAfter: number;
  note: string | null;
  userName: string | null;
  createdAt: string;
};

type Tab = 'conteudo' | 'historico';
type HistFilter = 'todos' | MoveType;

interface BoxDetailModalProps {
  isOpen: boolean;
  onClose: () => void;
  box: StorageBox | null;
  allProducts: any[];
  onContentsChanged: () => void;
  onEdit?: (box: StorageBox) => void;
  /** Produto cadastrado pelo módulo de entrada (ainda fora da lista geral). */
  onProductCreated?: (product: any) => void;
  boxPrintRequest?: BoxPrintRequestConfig;
}

const fmtDate = (iso: string) => {
  const d = new Date(iso);
  return {
    date: d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' }),
    time: d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
  };
};

const tabBtnCls = (active: boolean) => cn(
  'h-10 px-4 flex items-center gap-2 text-[11px] font-black uppercase tracking-[0.06em] border-b-[2.5px] -mb-px transition-colors duration-[130ms]',
  active ? 'border-[#D81E1E] text-on-surface' : 'border-transparent text-on-surface/45 hover:text-on-surface/80',
);

const typeBadge = (t: MoveType) => (
  <span className={cn(
    'inline-flex items-center gap-1 h-[22px] px-2 text-[9.5px] font-black uppercase tracking-[0.06em] border',
    t === 'entrada'
      ? 'bg-[#1F8A4C]/[0.10] text-[#1F7A44] border-[#1F8A4C]/30 dark:text-[#4ADE80] dark:border-[#4ADE80]/25'
      : 'bg-[#D81E1E]/[0.08] text-[#C21A1A] border-[#D81E1E]/30 dark:text-[#F87171] dark:border-[#F87171]/25',
  )}>
    {t === 'entrada' ? <ArrowDownToLine size={10} strokeWidth={3} /> : <ArrowUpFromLine size={10} strokeWidth={3} />}
    {t === 'entrada' ? 'Entrada' : 'Retirada'}
  </span>
);

export function BoxDetailModal({ isOpen, onClose, box, allProducts, onContentsChanged, onEdit, onProductCreated, boxPrintRequest }: BoxDetailModalProps) {
  const [tab, setTab] = useState<Tab>('conteudo');
  const [rawContents, setContents] = useState<BoxContent[]>([]);
  const [loading, setLoading] = useState(false);
  const [movements, setMovements] = useState<Movement[]>([]);
  const [histLoading, setHistLoading] = useState(false);
  const [histError, setHistError] = useState('');
  const [histFilter, setHistFilter] = useState<HistFilter>('todos');
  const [histSearch, setHistSearch] = useState('');
  const [showLabel, setShowLabel] = useState(false);
  const [move, setMove] = useState<{ type: MoveType; productId: string | null } | null>(null);

  const fetchContents = async () => {
    if (!box) return;
    setLoading(true);
    const { data } = await supabase.from('box_contents').select('*').eq('box_id', box.id);
    setContents((data ?? []).map((r: any) => ({
      id: r.id, boxId: r.box_id, productId: r.product_id, quantity: r.quantity,
      product: allProducts.find(p => p.id === r.product_id),
    })).sort((a, b) => (a.product?.name ?? '').localeCompare(b.product?.name ?? '', 'pt-BR')));
    setLoading(false);
  };

  const fetchMovements = async () => {
    if (!box) return;
    setHistLoading(true);
    setHistError('');
    const { data, error } = await supabase
      .from('storage_box_movements')
      .select('*')
      .eq('box_id', box.id)
      .order('created_at', { ascending: false })
      .limit(500);
    if (error) {
      console.error('[estoque] histórico falhou', error);
      setHistError(error.code === 'PGRST205' || error.code === '42P01'
        ? 'Histórico indisponível: tabela storage_box_movements não encontrada. Rode a migração 20261202_estoque_movimentacoes.sql no Supabase.'
        : `Histórico indisponível: ${error.message}`);
      setMovements([]);
    } else {
      setMovements((data ?? []).map((r: any) => ({
        id: r.id, productId: r.product_id, productName: r.product_name, productEan: r.product_ean,
        type: r.type, quantity: r.quantity, quantityAfter: r.quantity_after, note: r.note,
        userName: r.user_name, createdAt: r.created_at,
      })));
    }
    setHistLoading(false);
  };

  useEffect(() => {
    if (isOpen && box) {
      setTab('conteudo'); setHistFilter('todos'); setHistSearch('');
      fetchContents(); fetchMovements();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, box]);

  const handleMoved = () => { fetchContents(); fetchMovements(); onContentsChanged(); };

  // Produto resolvido no render: um produto recém-cadastrado aparece assim que entra na lista.
  const contents = useMemo(
    () => rawContents
      .map(c => ({ ...c, product: allProducts.find(p => p.id === c.productId) ?? c.product }))
      .sort((a, b) => (a.product?.name ?? '').localeCompare(b.product?.name ?? '', 'pt-BR')),
    [rawContents, allProducts],
  );

  const totalUnits = contents.reduce((s, c) => s + c.quantity, 0);

  const filteredMovements = useMemo(() => {
    const q = histSearch.trim().toLowerCase();
    return movements.filter(m =>
      (histFilter === 'todos' || m.type === histFilter) &&
      (!q || m.productName?.toLowerCase().includes(q) || m.productEan?.toLowerCase().includes(q)
        || m.userName?.toLowerCase().includes(q) || m.note?.toLowerCase().includes(q)),
    );
  }, [movements, histFilter, histSearch]);

  const subtitle = [box?.shelfName ?? 'Sem prateleira', box?.description].filter(Boolean).join(' · ');

  const thumb = (p: any) => (
    <div className="w-8 h-8 shrink-0 overflow-hidden bg-on-surface/[0.06] border border-[#E0D8BF] dark:border-white/[0.10] flex items-center justify-center">
      {p?.image ? <img src={p.image} alt="" className="w-full h-full object-cover" /> : <Package size={14} className="text-on-surface/30" />}
    </div>
  );

  const smallBtn = 'h-7 px-2.5 flex items-center gap-1.5 border text-[10px] font-black uppercase tracking-[0.05em] active:scale-[0.96] transition-all duration-[130ms]';

  return (
    <>
      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="fixed inset-0 z-50 flex items-center justify-center p-4"
          >
            <div className={modalBackdropCls} onClick={onClose} />
            <motion.div
              initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.97 }}
              transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
              className={cn(modalCls, 'max-w-[1180px] h-[min(860px,calc(100vh-32px))] max-h-none')}
            >
              <div className={barCls}>
                <div className={barChipCls}><Package size={15} strokeWidth={2.5} /></div>
                <div className="flex-1 min-w-0">
                  <p className={cn(barTitleCls, 'font-mono')}>{box?.code}</p>
                  <p className={barSubtitleCls}>{subtitle}</p>
                </div>
                <button onClick={onClose} className={closeBtnCls}><X size={14} strokeWidth={2.5} /></button>
              </div>

              {/* Abas */}
              <div className="flex items-center gap-1 px-3.5 border-b border-[#DDD2B0] dark:border-white/[0.08] shrink-0">
                <button onClick={() => setTab('conteudo')} className={tabBtnCls(tab === 'conteudo')}>
                  <Boxes size={13} strokeWidth={2.5} /> Conteúdo
                  <span className="font-mono text-[10px] text-on-surface/45">{contents.length}</span>
                </button>
                <button onClick={() => setTab('historico')} className={tabBtnCls(tab === 'historico')}>
                  <History size={13} strokeWidth={2.5} /> Histórico
                  <span className="font-mono text-[10px] text-on-surface/45">{movements.length}</span>
                </button>
                {tab === 'conteudo' && contents.length > 0 && (
                  <span className="ml-auto text-[11px] font-bold text-on-surface/50 hidden sm:block">
                    <b className="font-mono text-on-surface">{totalUnits}</b> {totalUnits === 1 ? 'unidade' : 'unidades'} na caixa
                  </span>
                )}
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto p-3.5">
                {tab === 'conteudo' ? (
                  <div className={sectionCls}>
                    <div className={cn(sectionHeadCls, 'gap-3')}>
                      <span className={cn(sectionTitleCls, 'flex-1')}>Produto</span>
                      <span className={cn(sectionTitleCls, 'w-40 hidden md:block')}>EAN / SKU</span>
                      <span className={cn(sectionTitleCls, 'w-20 text-right')}>Qtd.</span>
                      <span className={cn(sectionTitleCls, 'w-[196px] text-right hidden sm:block')}>Movimentar</span>
                    </div>
                    {loading ? (
                      <p className="text-[12px] font-semibold text-on-surface/40 text-center py-10">Carregando…</p>
                    ) : contents.length === 0 ? (
                      <div className="flex flex-col items-center gap-2 py-14 text-on-surface/40">
                        <Package size={30} strokeWidth={1.5} />
                        <p className="text-[12.5px] font-bold">Nenhum produto nesta caixa.</p>
                        <button
                          onClick={() => setMove({ type: 'entrada', productId: null })}
                          className="text-[11px] font-black uppercase tracking-[0.05em] text-[#D81E1E] hover:underline"
                        >
                          Registrar entrada
                        </button>
                      </div>
                    ) : (
                      <div className="p-2">
                        {contents.map((c, i) => (
                          <div key={c.id} className={cn(rowCls(i === 0), 'min-h-[52px] flex items-center gap-3 px-2.5 py-1.5')}>
                            <div className="flex-1 min-w-0 flex items-center gap-2.5">
                              {thumb(c.product)}
                              <div className="min-w-0">
                                <p className="text-[13px] font-bold text-on-surface truncate">{c.product?.name ?? 'Produto removido'}</p>
                                <p className="text-[10px] font-mono text-on-surface/40 truncate md:hidden">{c.product?.ean || c.product?.sku || '—'}</p>
                              </div>
                            </div>
                            <span className="w-40 hidden md:block text-[11px] font-mono text-on-surface/55 truncate">{c.product?.ean || c.product?.sku || '—'}</span>
                            <span className="w-20 text-right font-mono text-[14px] font-semibold text-on-surface">{c.quantity}</span>
                            <div className="w-[196px] hidden sm:flex justify-end gap-1.5">
                              <button
                                onClick={() => setMove({ type: 'entrada', productId: c.productId })}
                                className={cn(smallBtn, 'border-[#1F8A4C]/30 bg-[#1F8A4C]/[0.07] text-[#1F7A44] hover:bg-[#1F8A4C]/[0.14] dark:text-[#4ADE80]')}
                              >
                                <ArrowDownToLine size={11} strokeWidth={2.75} /> Entrada
                              </button>
                              <button
                                onClick={() => setMove({ type: 'retirada', productId: c.productId })}
                                className={cn(smallBtn, 'border-[#D81E1E]/30 bg-[#D81E1E]/[0.06] text-[#C21A1A] hover:bg-[#D81E1E]/[0.13] dark:text-[#F87171]')}
                              >
                                <ArrowUpFromLine size={11} strokeWidth={2.75} /> Retirada
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="flex flex-col gap-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <div className={segCls}>
                        {(['todos', 'entrada', 'retirada'] as HistFilter[]).map(f => (
                          <button key={f} onClick={() => setHistFilter(f)} className={cn(segBtnCls(histFilter === f), 'h-7 px-3 text-[10px]')}>
                            {f === 'todos' ? 'Todos' : f === 'entrada' ? 'Entradas' : 'Retiradas'}
                          </button>
                        ))}
                      </div>
                      <div className="relative flex-1 min-w-[200px] max-w-sm">
                        <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-on-surface/30 pointer-events-none" />
                        <input
                          value={histSearch}
                          onChange={e => setHistSearch(e.target.value)}
                          placeholder="Produto, EAN, usuário ou observação…"
                          className={cn(inputCls, 'pl-8')}
                        />
                      </div>
                    </div>

                    <div className={sectionCls}>
                      <div className={cn(sectionHeadCls, 'gap-3')}>
                        <span className={cn(sectionTitleCls, 'w-[84px]')}>Data</span>
                        <span className={cn(sectionTitleCls, 'w-[86px]')}>Tipo</span>
                        <span className={cn(sectionTitleCls, 'flex-1')}>Produto</span>
                        <span className={cn(sectionTitleCls, 'w-14 text-right')}>Qtd.</span>
                        <span className={cn(sectionTitleCls, 'w-14 text-right hidden md:block')}>Saldo</span>
                        <span className={cn(sectionTitleCls, 'w-40 hidden lg:block')}>Usuário</span>
                        <span className={cn(sectionCountCls, 'ml-0')}>{filteredMovements.length}</span>
                      </div>
                      {histLoading ? (
                        <p className="text-[12px] font-semibold text-on-surface/40 text-center py-10">Carregando…</p>
                      ) : histError ? (
                        <p className="text-[12px] font-bold text-[#D81E1E] text-center py-10 px-4">{histError}</p>
                      ) : filteredMovements.length === 0 ? (
                        <div className="flex flex-col items-center gap-2 py-14 text-on-surface/40">
                          <History size={30} strokeWidth={1.5} />
                          <p className="text-[12.5px] font-bold">
                            {movements.length === 0 ? 'Nenhuma movimentação registrada nesta caixa.' : 'Nada encontrado com esse filtro.'}
                          </p>
                        </div>
                      ) : (
                        <div className="p-2">
                          {filteredMovements.map((m, i) => {
                            const { date, time } = fmtDate(m.createdAt);
                            const p = m.productId ? allProducts.find(x => x.id === m.productId) : null;
                            return (
                              <div key={m.id} className={cn(rowCls(i === 0), 'min-h-[52px] flex items-center gap-3 px-2.5 py-1.5')}>
                                <div className="w-[84px] shrink-0 leading-tight">
                                  <p className="text-[11.5px] font-mono font-semibold text-on-surface">{date}</p>
                                  <p className="text-[10px] font-mono text-on-surface/45">{time}</p>
                                </div>
                                <div className="w-[86px] shrink-0">{typeBadge(m.type)}</div>
                                <div className="flex-1 min-w-0">
                                  <p className="text-[12.5px] font-bold text-on-surface truncate">{p?.name ?? m.productName ?? 'Produto removido'}</p>
                                  <p className="text-[10px] text-on-surface/45 truncate">
                                    <span className="font-mono">{m.productEan || p?.ean || '—'}</span>
                                    {m.note && <span className="font-semibold"> · {m.note}</span>}
                                    <span className="lg:hidden font-semibold"> · {m.userName ?? '—'}</span>
                                  </p>
                                </div>
                                <span className={cn(
                                  'w-14 text-right font-mono text-[13.5px] font-semibold shrink-0',
                                  m.type === 'entrada' ? 'text-[#1F7A44] dark:text-[#4ADE80]' : 'text-[#C21A1A] dark:text-[#F87171]',
                                )}>
                                  {m.type === 'entrada' ? '+' : '−'}{m.quantity}
                                </span>
                                <span className="w-14 text-right font-mono text-[12px] text-on-surface/60 shrink-0 hidden md:block">{m.quantityAfter}</span>
                                <span className="w-40 text-[11.5px] font-semibold text-on-surface/70 truncate hidden lg:block">{m.userName ?? '—'}</span>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>

              <div className={footerCls}>
                <button onClick={() => setShowLabel(true)} className={btnCls}>
                  <Printer size={13} strokeWidth={2.5} /> Etiqueta
                </button>
                {onEdit && box && (
                  <button onClick={() => onEdit(box)} className={btnCls}>
                    <Edit2 size={13} strokeWidth={2.5} /> Editar
                  </button>
                )}
                <button
                  onClick={() => setMove({ type: 'entrada', productId: null })}
                  className={cn(btnPrimaryCls, 'ml-auto flex-1 sm:flex-none sm:min-w-[240px]')}
                >
                  <ArrowLeftRight size={14} strokeWidth={2.5} /> Entrada / Retirada
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <BoxLabelModal
        isOpen={showLabel}
        onClose={() => setShowLabel(false)}
        box={box}
        printRequest={boxPrintRequest}
      />
      <MoveBoxItemsModal
        isOpen={!!move}
        onClose={() => setMove(null)}
        onMoved={handleMoved}
        box={box}
        allProducts={allProducts}
        contents={contents}
        initialType={move?.type ?? 'entrada'}
        initialProductId={move?.productId ?? null}
        onProductCreated={onProductCreated}
      />
    </>
  );
}
