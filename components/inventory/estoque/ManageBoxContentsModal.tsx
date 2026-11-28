'use client';

import { useState, useEffect, useMemo } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { ListPlus, X, Search, Plus, Minus, Trash2, Package } from 'lucide-react';
import { cn } from '@/lib/utils';
import { supabase } from '@/lib/supabase';
import { type StorageBox } from './AddEditBoxModal';
import {
  modalBackdropCls, modalCls, barCls, barChipCls, barTitleCls, barSubtitleCls, closeBtnCls,
  sectionCls, sectionHeadCls, sectionTitleCls, sectionCountCls, rowCls, inputCls,
  iconBtnCls, deleteBtnCls, footerCls, btnPrimaryCls,
} from '../labelUi';

export type BoxContent = {
  id: string;
  boxId: string;
  productId: string;
  quantity: number;
  product?: any;
};

interface ManageBoxContentsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSaved: () => void;
  box: StorageBox | null;
  allProducts: any[];
}

export function ManageBoxContentsModal({ isOpen, onClose, onSaved, box, allProducts }: ManageBoxContentsModalProps) {
  const [contents, setContents] = useState<BoxContent[]>([]);
  const [search, setSearch] = useState('');
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(false);

  const fetchContents = async () => {
    if (!box) return;
    setLoading(true);
    const { data } = await supabase.from('box_contents').select('*').eq('box_id', box.id);
    setContents((data ?? []).map((r: any) => ({
      id: r.id, boxId: r.box_id, productId: r.product_id, quantity: r.quantity,
      product: allProducts.find(p => p.id === r.product_id),
    })));
    setLoading(false);
  };

  useEffect(() => {
    if (isOpen && box) { fetchContents(); setSearch(''); }
  }, [isOpen, box]);

  const filteredProducts = useMemo(() => {
    if (!search.trim()) return [];
    const q = search.toLowerCase();
    return allProducts
      .filter(p =>
        (p.name?.toLowerCase().includes(q) || p.ean?.toLowerCase().includes(q) || p.sku?.toLowerCase().includes(q)) &&
        !contents.find(c => c.productId === p.id)
      )
      .slice(0, 8);
  }, [search, allProducts, contents]);

  const addProduct = async (product: any) => {
    if (!box) return;
    setSaving(true);
    try {
      const { data } = await supabase
        .from('box_contents')
        .insert([{ box_id: box.id, product_id: product.id, quantity: 1 }])
        .select()
        .single();
      if (data) {
        setContents(prev => [...prev, { id: data.id, boxId: data.box_id, productId: data.product_id, quantity: data.quantity, product }]);
      }
      setSearch('');
    } finally {
      setSaving(false);
    }
  };

  const updateQty = async (contentId: string, delta: number) => {
    const item = contents.find(c => c.id === contentId);
    if (!item) return;
    const newQty = Math.max(1, item.quantity + delta);
    await supabase.from('box_contents').update({ quantity: newQty, updated_at: new Date().toISOString() }).eq('id', contentId);
    setContents(prev => prev.map(c => c.id === contentId ? { ...c, quantity: newQty } : c));
  };

  const removeContent = async (contentId: string) => {
    await supabase.from('box_contents').delete().eq('id', contentId);
    setContents(prev => prev.filter(c => c.id !== contentId));
  };

  const handleClose = () => { onSaved(); onClose(); };

  const thumb = (p: any) => (
    <div className="w-7 h-7 shrink-0 overflow-hidden bg-on-surface/[0.06] border border-[#E0D8BF] dark:border-white/[0.10] flex items-center justify-center">
      {p?.image ? <img src={p.image} alt="" className="w-full h-full object-cover" /> : <Package size={13} className="text-on-surface/30" />}
    </div>
  );

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
        >
          <div className={modalBackdropCls} onClick={handleClose} />
          <motion.div
            initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.97 }}
            transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
            className={cn(modalCls, 'max-w-md')}
          >
            <div className={barCls}>
              <div className={barChipCls}><ListPlus size={15} strokeWidth={2.5} /></div>
              <div className="flex-1 min-w-0">
                <p className={cn(barTitleCls, 'font-mono')}>{box?.code}</p>
                <p className={barSubtitleCls}>Conteúdo da caixa</p>
              </div>
              <button onClick={handleClose} className={closeBtnCls}><X size={14} strokeWidth={2.5} /></button>
            </div>

            <div className="flex-1 overflow-y-auto p-3.5 flex flex-col gap-3">
              {/* Busca para adicionar */}
              <div className="relative">
                <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-on-surface/30 pointer-events-none" />
                <input
                  autoFocus
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  placeholder="Buscar produto para adicionar…"
                  className={cn(inputCls, 'pl-8')}
                />
                <AnimatePresence>
                  {filteredProducts.length > 0 && (
                    <motion.div
                      initial={{ opacity: 0, y: -4, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -4, scale: 0.97 }}
                      transition={{ duration: 0.13, ease: [0.23, 1, 0.32, 1] }}
                      className="absolute top-[calc(100%+4px)] left-0 right-0 z-10 bg-white dark:bg-[#2E2E28] border border-[#E0D8BF] dark:border-white/[0.10] shadow-xl"
                    >
                      {filteredProducts.map((p, i) => (
                        <button
                          key={p.id}
                          onClick={() => addProduct(p)}
                          disabled={saving}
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
                          <Plus size={13} className="text-[#D81E1E] shrink-0" />
                        </button>
                      ))}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              <div className={sectionCls}>
                <div className={sectionHeadCls}>
                  <span className={sectionTitleCls}>Na caixa</span>
                  <span className={sectionCountCls}>{contents.length}</span>
                </div>
                {loading ? (
                  <p className="text-[12px] font-semibold text-on-surface/40 text-center py-6">Carregando…</p>
                ) : contents.length === 0 ? (
                  <p className="text-[12px] font-semibold text-on-surface/40 text-center py-6">Nenhum produto nesta caixa ainda.</p>
                ) : (
                  <div className="p-2">
                    {contents.map((c, i) => (
                      <div key={c.id} className={cn(rowCls(i === 0), 'h-11 flex items-center gap-2.5 px-2.5')}>
                        {thumb(c.product)}
                        <div className="flex-1 min-w-0">
                          <p className="text-[12px] font-bold text-on-surface truncate">{c.product?.name ?? c.productId}</p>
                          <p className="text-[10px] font-mono text-on-surface/40 truncate">{c.product?.ean || c.product?.sku || '—'}</p>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button onClick={() => updateQty(c.id, -1)} className={iconBtnCls}><Minus size={11} strokeWidth={2.5} /></button>
                          <span className="font-mono text-[12.5px] font-medium text-on-surface w-8 text-center">{c.quantity}</span>
                          <button onClick={() => updateQty(c.id, 1)} className={iconBtnCls}><Plus size={11} strokeWidth={2.5} /></button>
                        </div>
                        <button onClick={() => removeContent(c.id)} className={deleteBtnCls} title="Remover"><Trash2 size={12} strokeWidth={2.5} /></button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className={footerCls}>
              <button onClick={handleClose} className={cn(btnPrimaryCls, 'flex-1')}>Concluído</button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
