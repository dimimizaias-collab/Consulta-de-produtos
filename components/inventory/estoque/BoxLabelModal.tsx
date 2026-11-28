'use client';

import { useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Printer, X, AlertTriangle } from 'lucide-react';
import JsBarcode from 'jsbarcode';
import { cn } from '@/lib/utils';
import {
  modalBackdropCls, modalCls, barCls, barChipCls, barTitleCls, barSubtitleCls, closeBtnCls,
  footerCls, btnCls, btnPrimaryCls,
} from '../labelUi';

interface BoxLabelModalProps {
  isOpen: boolean;
  onClose: () => void;
  boxCode: string;
  /** Número EAN-8 da caixa — é ele que vai no código de barras (só dígitos, como os produtos). */
  scanCode?: string | null;
  shelfName?: string;
}

// Cada barra fina com 0,375 mm = 3 pontos exatos numa térmica de 203 dpi.
const MODULE_MM = 0.375;
const BAR_HEIGHT_MM = 14;
const QUIET_MM = 3.5; // zona de silêncio: ≥ 7 módulos de cada lado (pede 7 no EAN-8)

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** SVG do EAN-8 com largura em mm. Retorna null se o número for inválido. */
function buildBarcodeSvg(scanCode: string): string | null {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  try {
    JsBarcode(svg, scanCode, {
      format: 'EAN8',
      width: 1,
      height: 100,
      displayValue: false,
      flat: true,
      margin: 0,
      background: '#ffffff',
      lineColor: '#000000',
    });
  } catch {
    return null;
  }
  const modules = parseFloat(svg.getAttribute('width') || '0');
  if (!modules) return null;
  svg.setAttribute('viewBox', `0 0 ${modules} 100`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('shape-rendering', 'crispEdges');
  svg.setAttribute('width', `${(modules * MODULE_MM).toFixed(3)}mm`);
  svg.setAttribute('height', `${BAR_HEIGHT_MM}mm`);
  return svg.outerHTML;
}

export function BoxLabelModal({ isOpen, onClose, boxCode, scanCode, shelfName }: BoxLabelModalProps) {
  const previewRef = useRef<SVGSVGElement>(null);
  const valid = !!scanCode && /^\d{8}$/.test(scanCode);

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
    if (!valid) return;
    const barcode = buildBarcodeSvg(scanCode!);
    if (!barcode) return;
    const win = window.open('', '_blank', 'width=400,height=400');
    if (!win) return;
    win.document.write(`
      <html><head><title>Etiqueta ${escapeHtml(boxCode)}</title>
      <style>
        @page { margin: 0; }
        * { box-sizing: border-box; margin: 0; padding: 0; }
        body { display: flex; align-items: center; justify-content: center; min-height: 100vh; background: #fff; font-family: Arial, Helvetica, sans-serif; color: #000; }
        .label { display: flex; flex-direction: column; align-items: center; padding: 2mm 0; }
        .code { font-family: 'Courier New', monospace; font-size: 20px; font-weight: 700; letter-spacing: 0.04em; margin-bottom: 1.5mm; }
        .bc { background: #fff; padding: 0 ${QUIET_MM}mm; }
        .bc svg { display: block; }
        .num { font-family: 'Courier New', monospace; font-size: 11px; font-weight: 700; letter-spacing: 0.25em; margin-top: 0.8mm; }
        .shelf { font-size: 9px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.10em; margin-top: 0.8mm; }
      </style></head>
      <body><div class="label">
        <p class="code">${escapeHtml(boxCode)}</p>
        <div class="bc">${barcode}</div>
        <p class="num">${escapeHtml(scanCode!)}</p>
        ${shelfName ? `<p class="shelf">${escapeHtml(shelfName)}</p>` : ''}
      </div></body></html>
    `);
    win.document.close();
    win.focus();
    setTimeout(() => { win.print(); win.close(); }, 300);
  };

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
            className={cn(modalCls, 'max-w-xs')}
          >
            <div className={barCls}>
              <div className={barChipCls}><Printer size={15} strokeWidth={2.5} /></div>
              <div className="flex-1 min-w-0">
                <p className={barTitleCls}>Etiqueta da caixa</p>
                <p className={barSubtitleCls}>Código de barras EAN-8</p>
              </div>
              <button onClick={onClose} className={closeBtnCls}><X size={14} strokeWidth={2.5} /></button>
            </div>

            <div className="p-3.5">
              <div className="flex flex-col items-center gap-1 p-4 bg-white border border-[#E0D8BF] dark:border-white/[0.10]">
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
            </div>

            <div className={footerCls}>
              <button onClick={onClose} className={btnCls}>Cancelar</button>
              <button onClick={handlePrint} disabled={!valid} className={cn(btnPrimaryCls, 'flex-1')}>
                <Printer size={14} strokeWidth={2.5} /> Imprimir
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
