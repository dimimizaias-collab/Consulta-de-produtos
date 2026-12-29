'use client';

import { useState } from 'react';
import { motion } from 'motion/react';
import { Printer, X, List } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  modalBackdropCls, modalCls, barCls, barChipCls, barTitleCls, barSubtitleCls, closeBtnCls,
  sectionCls, sectionHeadCls, sectionTitleCls, sectionCountCls, rowCls, footerCls, btnCls, btnPrimaryCls,
} from '../labelUi';
import { printBoxLabels, type BoxPrintItem } from './boxLabel';

interface BoxPrintQueueModalProps {
  items: BoxPrintItem[];
  companyName?: string | null;
  onClose: () => void;
  /** Chamado depois que a janela de impressão abriu — o pedido sai de Requisições. */
  onPrinted: () => void;
}

// Pedido de etiquetas de caixa aberto a partir de Requisições: confere e imprime tudo de uma vez.
export function BoxPrintQueueModal({ items, companyName, onClose, onPrinted }: BoxPrintQueueModalProps) {
  const [error, setError] = useState('');
  const total = items.reduce((acc, it) => acc + (it.qty || 0), 0);

  const handlePrint = () => {
    const failure = printBoxLabels(items.map(it => ({
      boxCode: it.box_code, scanCode: it.scan_code, shelfName: it.shelf_name, qty: it.qty,
    })));
    if (failure) { setError(failure); return; }
    onPrinted();
  };

  return (
    <div className="fixed inset-0 z-[600] flex items-center justify-center p-4">
      <div onClick={onClose} className={modalBackdropCls} />
      <motion.div
        initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
        className={cn(modalCls, 'max-w-[420px]')}
      >
        <div className={barCls}>
          <div className={barChipCls}><Printer size={15} strokeWidth={2.5} /></div>
          <div className="flex-1 min-w-0">
            <p className={barTitleCls}>Etiquetas de caixa</p>
            <p className={barSubtitleCls}>Pedido de impressão{companyName ? ` · ${companyName}` : ''}</p>
          </div>
          <button onClick={onClose} title="Fechar" className={closeBtnCls}><X size={14} strokeWidth={2.5} /></button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-3.5 flex flex-col gap-2.5">
          <div className={sectionCls}>
            <div className={sectionHeadCls}>
              <List size={12} strokeWidth={2.4} className="text-[#D81E1E] shrink-0" />
              <span className={sectionTitleCls}>Caixas no pedido</span>
              <span className={sectionCountCls}>{items.length}</span>
            </div>
            <div className="p-2.5">
              {items.map((it, idx) => (
                <div key={it.box_id} className={cn('flex items-center gap-2.5 px-2.5 py-2', rowCls(idx === 0))}>
                  <div className="flex-1 min-w-0">
                    <p className="text-[12.5px] font-extrabold text-on-surface truncate">{it.name}</p>
                    <p className="text-[10.5px] font-mono text-on-surface/45 truncate">{[it.scan_code, it.shelf_name].filter(Boolean).join(' · ')}</p>
                  </div>
                  <span className="font-mono text-[12px] font-bold text-on-surface shrink-0">×{it.qty}</span>
                </div>
              ))}
            </div>
          </div>
          {error && <p className="text-[11px] font-bold text-[#D81E1E]">{error}</p>}
        </div>

        <div className={footerCls}>
          <button onClick={onClose} className={btnCls}>Cancelar</button>
          <button onClick={handlePrint} disabled={total === 0} className={cn(btnPrimaryCls, 'flex-1')}>
            <Printer size={14} strokeWidth={2.5} /> Imprimir · {total} etiqueta{total !== 1 ? 's' : ''}
          </button>
        </div>
      </motion.div>
    </div>
  );
}
