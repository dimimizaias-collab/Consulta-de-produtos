'use client';

import { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Package, X, Printer, Edit2, ListPlus } from 'lucide-react';
import { cn } from '@/lib/utils';
import { supabase } from '@/lib/supabase';
import { BoxLabelModal } from './BoxLabelModal';
import { ManageBoxContentsModal } from './ManageBoxContentsModal';
import { type StorageBox } from './AddEditBoxModal';
import { type BoxContent } from './ManageBoxContentsModal';
import {
  modalBackdropCls, modalCls, barCls, barChipCls, barTitleCls, barSubtitleCls, closeBtnCls,
  sectionCls, sectionHeadCls, sectionTitleCls, sectionCountCls, rowCls, footerCls, btnCls, btnPrimaryCls,
} from '../labelUi';

interface BoxDetailModalProps {
  isOpen: boolean;
  onClose: () => void;
  box: StorageBox | null;
  allProducts: any[];
  onContentsChanged: () => void;
  onEdit?: (box: StorageBox) => void;
}

export function BoxDetailModal({ isOpen, onClose, box, allProducts, onContentsChanged, onEdit }: BoxDetailModalProps) {
  const [contents, setContents] = useState<BoxContent[]>([]);
  const [loading, setLoading] = useState(false);
  const [showLabel, setShowLabel] = useState(false);
  const [showManage, setShowManage] = useState(false);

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
    if (isOpen && box) fetchContents();
  }, [isOpen, box]);

  const handleManageSaved = () => { fetchContents(); onContentsChanged(); };

  const subtitle = [box?.shelfName ?? 'Sem prateleira', box?.description].filter(Boolean).join(' · ');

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
              className={cn(modalCls, 'max-w-md')}
            >
              <div className={barCls}>
                <div className={barChipCls}><Package size={15} strokeWidth={2.5} /></div>
                <div className="flex-1 min-w-0">
                  <p className={cn(barTitleCls, 'font-mono')}>{box?.code}</p>
                  <p className={barSubtitleCls}>{subtitle}</p>
                </div>
                <button onClick={onClose} className={closeBtnCls}><X size={14} strokeWidth={2.5} /></button>
              </div>

              <div className="flex-1 overflow-y-auto p-3.5">
                <div className={sectionCls}>
                  <div className={sectionHeadCls}>
                    <span className={sectionTitleCls}>Conteúdo</span>
                    <span className={sectionCountCls}>
                      {contents.length} {contents.length === 1 ? 'produto' : 'produtos'}
                    </span>
                  </div>
                  {loading ? (
                    <p className="text-[12px] font-semibold text-on-surface/40 text-center py-6">Carregando…</p>
                  ) : contents.length === 0 ? (
                    <div className="flex flex-col items-center gap-2 py-7 text-on-surface/40">
                      <Package size={26} strokeWidth={1.5} />
                      <p className="text-[12px] font-bold">Nenhum produto nesta caixa.</p>
                      <button
                        onClick={() => setShowManage(true)}
                        className="text-[11px] font-black uppercase tracking-[0.05em] text-[#D81E1E] hover:underline"
                      >
                        Adicionar produtos
                      </button>
                    </div>
                  ) : (
                    <div className="p-2">
                      {contents.map((c, i) => (
                        <div key={c.id} className={cn(rowCls(i === 0), 'h-11 flex items-center gap-2.5 px-2.5')}>
                          <div className="w-7 h-7 shrink-0 overflow-hidden bg-on-surface/[0.06] border border-[#E0D8BF] dark:border-white/[0.10] flex items-center justify-center">
                            {c.product?.image
                              ? <img src={c.product.image} alt="" className="w-full h-full object-cover" />
                              : <Package size={13} className="text-on-surface/30" />}
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="text-[12.5px] font-bold text-on-surface truncate">{c.product?.name ?? 'Produto removido'}</p>
                            <p className="text-[10px] font-mono text-on-surface/40 truncate">{c.product?.ean || c.product?.sku || '—'}</p>
                          </div>
                          <span className="font-mono text-[12.5px] font-medium text-on-surface shrink-0">× {c.quantity}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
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
                <button onClick={() => setShowManage(true)} className={cn(btnPrimaryCls, 'flex-1')}>
                  <ListPlus size={14} strokeWidth={2.5} /> Conteúdo
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <BoxLabelModal
        isOpen={showLabel}
        onClose={() => setShowLabel(false)}
        boxCode={box?.code ?? ''}
        scanCode={box?.scanCode}
        shelfName={box?.shelfName}
      />
      <ManageBoxContentsModal
        isOpen={showManage}
        onClose={() => setShowManage(false)}
        onSaved={handleManageSaved}
        box={box}
        allProducts={allProducts}
      />
    </>
  );
}
