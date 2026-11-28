'use client';

import { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Printer, X } from 'lucide-react';
import QRCode from 'qrcode';

interface BoxLabelModalProps {
  isOpen: boolean;
  onClose: () => void;
  boxCode: string;
  shelfName?: string;
}

// Cada "quadradinho" do QR com 0,75 mm = 6 pontos exatos numa térmica de 203 dpi.
const QR_MODULE_MM = 0.75;
const QR_MARGIN = 4; // zona de silêncio exigida pela norma (4 módulos)

const QR_OPTIONS = {
  type: 'svg' as const,
  errorCorrectionLevel: 'M' as const,
  margin: QR_MARGIN,
  color: { dark: '#000000', light: '#ffffff' },
};

function qrSizeMm(text: string): number {
  const size = QRCode.create(text, { errorCorrectionLevel: 'M' }).modules.size;
  return (size + QR_MARGIN * 2) * QR_MODULE_MM;
}

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function BoxLabelModal({ isOpen, onClose, boxCode, shelfName }: BoxLabelModalProps) {
  const [qrSvg, setQrSvg] = useState('');

  useEffect(() => {
    if (!isOpen || !boxCode) { setQrSvg(''); return; }
    let cancelled = false;
    QRCode.toString(boxCode, QR_OPTIONS)
      .then(svg => { if (!cancelled) setQrSvg(svg); })
      .catch(() => { if (!cancelled) setQrSvg(''); });
    return () => { cancelled = true; };
  }, [isOpen, boxCode]);

  const handlePrint = () => {
    if (!qrSvg) return;
    const sizeMm = qrSizeMm(boxCode).toFixed(2);
    const win = window.open('', '_blank', 'width=400,height=400');
    if (!win) return;
    win.document.write(`
      <html><head><title>Etiqueta ${escapeHtml(boxCode)}</title>
      <style>
        @page { margin: 0; }
        * { box-sizing: border-box; margin: 0; padding: 0; }
        body { display: flex; align-items: center; justify-content: center; min-height: 100vh; background: #fff; font-family: Arial, Helvetica, sans-serif; color: #000; }
        .label { display: flex; flex-direction: column; align-items: center; padding: 2mm 0; }
        .qr { width: ${sizeMm}mm; height: ${sizeMm}mm; }
        .qr svg { display: block; width: 100%; height: 100%; shape-rendering: crispEdges; }
        .code { font-family: 'Courier New', monospace; font-size: 18px; font-weight: 700; letter-spacing: 0.04em; margin-top: 1mm; }
        .shelf { font-size: 9px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.10em; margin-top: 0.5mm; }
      </style></head>
      <body><div class="label">
        <div class="qr">${qrSvg}</div>
        <p class="code">${escapeHtml(boxCode)}</p>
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
              <div className="flex flex-col items-center gap-2 border-2 border-dashed border-on-surface/[0.14] rounded-2xl p-5 bg-white dark:bg-[#252520]">
                {qrSvg ? (
                  <div
                    className="w-40 h-40 [&>svg]:w-full [&>svg]:h-full rounded-lg overflow-hidden"
                    dangerouslySetInnerHTML={{ __html: qrSvg }}
                  />
                ) : (
                  <div className="w-40 h-40 rounded-lg bg-on-surface/[0.05]" />
                )}
                <p className="font-mono text-2xl font-black text-on-surface tracking-wide">{boxCode}</p>
                {shelfName && (
                  <p className="text-[11px] font-black text-on-surface/40 uppercase tracking-[0.10em] text-center">{shelfName}</p>
                )}
              </div>
            </div>

            {/* Footer */}
            <div className="px-5 pb-5">
              <button
                onClick={handlePrint}
                disabled={!qrSvg}
                className="w-full py-3 rounded-xl text-sm font-black bg-[#1A1A0E] text-[#FFE500] hover:bg-[#2A2A1E] dark:bg-[#FFE500] dark:text-[#1A1A0E] dark:hover:bg-[#F5DB00] transition-colors flex items-center justify-center gap-2 active:scale-[0.97] disabled:opacity-40"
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
