'use client';

import { useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Printer, X } from 'lucide-react';
import JsBarcode from 'jsbarcode';

interface BoxLabelModalProps {
  isOpen: boolean;
  onClose: () => void;
  boxCode: string;
  shelfName?: string;
}

export function BoxLabelModal({ isOpen, onClose, boxCode, shelfName }: BoxLabelModalProps) {
  const barcodeRef = useRef<SVGSVGElement>(null);

  useEffect(() => {
    if (isOpen && barcodeRef.current && boxCode) {
      try {
        JsBarcode(barcodeRef.current, boxCode, {
          format: 'CODE128',
          width: 2,
          height: 56,
          displayValue: false,
          margin: 10,
          background: '#ffffff',
          lineColor: '#000000',
        });
      } catch {
        // ignore invalid barcode chars
      }
    }
  }, [isOpen, boxCode]);

  // Barcode de impressão: preto puro, cada barra com largura em mm múltipla do
  // ponto da térmica (0,125 mm a 203 dpi) e zona de silêncio — sem isso as
  // barras saem com larguras desiguais/sem margem e a leitora não decodifica.
  const buildPrintBarcode = (): string | null => {
    const MODULE_MM = 0.375; // 3 pontos a 203 dpi
    const HEIGHT_MM = 15;
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    try {
      JsBarcode(svg, boxCode, {
        format: 'CODE128',
        width: 1,
        height: 100,
        displayValue: false,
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
    svg.setAttribute('height', `${HEIGHT_MM}mm`);
    return svg.outerHTML;
  };

  const escapeHtml = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  const handlePrint = () => {
    const barcode = buildPrintBarcode();
    if (!barcode) return;
    const win = window.open('', '_blank', 'width=400,height=300');
    if (!win) return;
    win.document.write(`
      <html><head><title>Etiqueta ${escapeHtml(boxCode)}</title>
      <style>
        @page { margin: 0; }
        * { box-sizing: border-box; margin: 0; padding: 0; }
        body { display: flex; align-items: center; justify-content: center; min-height: 100vh; background: #fff; font-family: Arial, Helvetica, sans-serif; color: #000; }
        .label { text-align: center; padding: 3mm 0; }
        .code { font-family: 'Courier New', monospace; font-size: 22px; font-weight: 700; letter-spacing: 0.04em; margin-bottom: 2mm; }
        .bc { display: inline-block; background: #fff; padding: 1mm 4mm; margin-bottom: 2mm; }
        .bc svg { display: block; }
        .shelf { font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.10em; }
      </style></head>
      <body><div class="label">
        <p class="code">${escapeHtml(boxCode)}</p>
        <div class="bc">${barcode}</div>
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
          className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
          onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
        >
          <motion.div
            initial={{ opacity: 0, y: 20, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 20, scale: 0.97 }}
            transition={{ duration: 0.22, ease: [0.23, 1, 0.32, 1] }}
            className="w-full max-w-xs bg-[#FDFAF0] dark:bg-[#1E1E18] rounded-3xl overflow-hidden shadow-2xl border border-on-surface/[0.06]"
          >
            {/* Header */}
            <div className="bg-[#FFE500] border-b border-[#D4C000] px-5 py-4 flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-black/[0.09] flex items-center justify-center shrink-0">
                <Printer size={16} strokeWidth={2.5} color="#1A1A0E" />
              </div>
              <div className="flex-1">
                <p className="text-[9px] font-black uppercase tracking-[0.14em] text-[#1A1A0E]/50 mb-0.5">Impressão</p>
                <p className="text-base font-black text-[#1A1A0E]">Etiqueta da Caixa</p>
              </div>
              <button
                onClick={onClose}
                className="w-7 h-7 rounded-[9px] bg-black/[0.08] border border-black/[0.10] flex items-center justify-center text-[#1A1A0E]/40 hover:bg-red-500/10 hover:text-red-600 transition-colors"
              >
                <X size={13} strokeWidth={2.5} />
              </button>
            </div>

            {/* Label preview */}
            <div className="p-5">
              <div
                id="label-print-area"
                className="flex flex-col items-center gap-3 border-2 border-dashed border-on-surface/[0.14] rounded-2xl p-6 bg-white dark:bg-[#252520]"
              >
                <p className="font-mono text-3xl font-black text-on-surface tracking-wide">{boxCode}</p>
                <svg ref={barcodeRef} className="w-full max-w-[200px]" />
                <div className="w-full h-px bg-on-surface/[0.08]" />
                {shelfName && (
                  <p className="text-[11px] font-black text-on-surface/40 uppercase tracking-[0.10em] text-center">{shelfName}</p>
                )}
              </div>
            </div>

            {/* Footer */}
            <div className="px-5 pb-5">
              <button
                onClick={handlePrint}
                className="w-full py-3 rounded-xl text-sm font-black bg-[#1A1A0E] text-[#FFE500] hover:bg-[#2A2A1E] dark:bg-[#FFE500] dark:text-[#1A1A0E] dark:hover:bg-[#F5DB00] transition-colors flex items-center justify-center gap-2 active:scale-[0.97]"
              >
                <Printer size={14} strokeWidth={2.5} />
                Imprimir
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
