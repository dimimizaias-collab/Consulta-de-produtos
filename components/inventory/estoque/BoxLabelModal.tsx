'use client';

import { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Printer, X, AlertTriangle, Send, Minus, Plus } from 'lucide-react';
import JsBarcode from 'jsbarcode';
import { cn } from '@/lib/utils';
import {
  modalBackdropCls, modalCls, barCls, barChipCls, barTitleCls, barSubtitleCls, closeBtnCls,
  footerCls, btnCls, btnPrimaryCls, labelCls, noSpinCls,
} from '../labelUi';
import { PrintAssigneePicker } from '../PrintAssigneePicker';
import { isValidScanCode, printBoxLabels, type BoxPrintRequestConfig } from './boxLabel';
import { type StorageBox } from './AddEditBoxModal';

interface BoxLabelModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** Caixa da etiqueta — o scanCode (EAN-8) é o que vai no código de barras. */
  box: StorageBox | null;
  /** Presente = oferece "Pedir impressão" (vai para Requisições, como nos produtos). */
  printRequest?: BoxPrintRequestConfig;
}

export function BoxLabelModal({ isOpen, onClose, box, printRequest }: BoxLabelModalProps) {
  const previewRef = useRef<SVGSVGElement>(null);
  const boxCode = box?.code ?? '';
  const scanCode = box?.scanCode;
  const shelfName = box?.shelfName;
  const valid = isValidScanCode(scanCode);

  const [requesting, setRequesting] = useState(false);
  const [qty, setQty] = useState(1);
  const [assigneeIds, setAssigneeIds] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  // Cada abertura começa limpa, na etiqueta.
  useEffect(() => {
    if (!isOpen) return;
    setRequesting(false); setQty(1); setAssigneeIds([]); setSubmitting(false); setError('');
  }, [isOpen, box?.id]);

  useEffect(() => {
    if (!isOpen || !valid || !previewRef.current) return;
    try {
      JsBarcode(previewRef.current, scanCode!, {
        format: 'EAN8', width: 2, height: 60, displayValue: false, flat: true,
        margin: 14, background: '#ffffff', lineColor: '#000000',
      });
    } catch { /* número inválido — o aviso abaixo cobre */ }
  }, [isOpen, scanCode, valid]);

  const handlePrint = () => {
    if (!isValidScanCode(scanCode)) return;
    setError(printBoxLabels([{ boxCode, scanCode, shelfName, qty: 1 }]) ?? '');
  };

  const handleRequest = async () => {
    if (!box || !printRequest || !isValidScanCode(scanCode) || qty < 1 || submitting) return;
    setSubmitting(true);
    try {
      await printRequest.onSubmit({
        companyId: box.companyId,
        item: {
          box_id: box.id,
          name: `Caixa ${box.code}`,
          box_code: box.code,
          scan_code: scanCode,
          shelf_name: shelfName || null,
          qty,
        },
      }, { assignees: printRequest.users.filter(u => assigneeIds.includes(u.id)) });
      onClose();
    } catch {
      // O aviso de erro é mostrado por quem enviou (onSubmit); a janela fica aberta.
      setSubmitting(false);
    }
  };

  const stepBtnCls = 'w-7 flex items-center justify-center text-on-surface/55 hover:text-on-surface hover:bg-on-surface/[0.05] transition-colors';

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
            className={cn(modalCls, 'max-w-[360px]')}
          >
            <div className={barCls}>
              <div className={barChipCls}><Printer size={15} strokeWidth={2.5} /></div>
              <div className="flex-1 min-w-0">
                <p className={barTitleCls}>{requesting ? 'Pedir impressão' : 'Etiqueta da caixa'}</p>
                <p className={barSubtitleCls}>{requesting ? 'Vai para Requisições' : 'Código de barras EAN-8'}</p>
              </div>
              <button onClick={onClose} title="Fechar" className={closeBtnCls}><X size={14} strokeWidth={2.5} /></button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto p-3.5 flex flex-col gap-2.5">
              <div className="shrink-0 flex flex-col items-center gap-1 p-4 bg-white border border-[#E0D8BF] dark:border-white/[0.10]">
                <p className="font-mono text-[22px] font-bold text-black tracking-wide">{boxCode}</p>
                {valid ? (
                  <>
                    <svg ref={previewRef} className="w-full max-w-[220px] h-auto" />
                    <p className="font-mono text-[12px] font-bold text-black tracking-[0.25em]">{scanCode}</p>
                  </>
                ) : (
                  <div className="flex items-center gap-2 px-3 py-2 border border-[rgba(251,191,36,0.55)] bg-[#FFFBEB] text-[11px] font-bold text-[#92400E]">
                    <AlertTriangle size={13} className="shrink-0" />
                    Caixa sem número de leitura. Rode a migração do estoque no Supabase.
                  </div>
                )}
                {shelfName && (
                  <p className="text-[10px] font-black text-black/60 uppercase tracking-[0.10em] text-center">{shelfName}</p>
                )}
              </div>

              {requesting && printRequest && (
                <>
                  <div>
                    <span className={labelCls}>Quantidade</span>
                    <div className="w-max flex items-stretch h-[30px] border border-[#E0D8BF] dark:border-white/[0.10] bg-white dark:bg-[#1E1E18]">
                      <button type="button" aria-label="Diminuir quantidade" onClick={() => setQty(q => Math.max(1, q - 1))} className={stepBtnCls}>
                        <Minus size={12} strokeWidth={2.6} />
                      </button>
                      <input
                        type="number"
                        min={1}
                        aria-label="Quantidade de etiquetas"
                        value={qty === 0 ? '' : qty}
                        onWheel={e => e.currentTarget.blur()}
                        onChange={e => {
                          const val = e.target.value === '' ? 0 : parseInt(e.target.value, 10);
                          if (!Number.isNaN(val)) setQty(Math.max(0, val));
                        }}
                        onBlur={() => { if (qty < 1) setQty(1); }}
                        className={cn('w-12 text-center text-[12.5px] font-extrabold text-on-surface bg-transparent outline-none caret-[#D81E1E] border-x border-[#E0D8BF] dark:border-white/[0.10]', noSpinCls)}
                      />
                      <button type="button" aria-label="Aumentar quantidade" onClick={() => setQty(q => q + 1)} className={stepBtnCls}>
                        <Plus size={12} strokeWidth={2.6} />
                      </button>
                    </div>
                  </div>
                  <PrintAssigneePicker
                    users={printRequest.users}
                    currentUserId={printRequest.currentUserId}
                    value={assigneeIds}
                    onChange={setAssigneeIds}
                  />
                </>
              )}

              {error && <p className="text-[11px] font-bold text-[#D81E1E]">{error}</p>}
            </div>

            <div className={footerCls}>
              {requesting ? (
                <>
                  <button onClick={() => setRequesting(false)} disabled={submitting} className={btnCls}>Voltar</button>
                  <button onClick={handleRequest} disabled={!valid || qty < 1 || submitting} className={cn(btnPrimaryCls, 'flex-1 px-2 whitespace-nowrap')}>
                    <Send size={14} strokeWidth={2.5} />
                    {submitting ? 'Enviando…' : `Pedir · ${qty} etiqueta${qty !== 1 ? 's' : ''}`}
                  </button>
                </>
              ) : (
                <>
                  {printRequest ? (
                    <button onClick={() => { setError(''); setRequesting(true); }} disabled={!valid} title="Pedir para outra pessoa imprimir (vai para Requisições)" className={cn(btnCls, 'flex-1 px-2 whitespace-nowrap')}>
                      <Send size={13} strokeWidth={2.5} /> Pedir impressão
                    </button>
                  ) : (
                    <button onClick={onClose} className={btnCls}>Cancelar</button>
                  )}
                  <button onClick={handlePrint} disabled={!valid} className={cn(btnPrimaryCls, 'flex-1 px-2')}>
                    <Printer size={14} strokeWidth={2.5} /> Imprimir
                  </button>
                </>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
