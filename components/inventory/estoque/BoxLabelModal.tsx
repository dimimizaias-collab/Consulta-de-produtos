'use client';

import { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Printer, X } from 'lucide-react';
import QRCode from 'qrcode';
import { cn } from '@/lib/utils';
import {
  modalBackdropCls, modalCls, barCls, barChipCls, barTitleCls, barSubtitleCls, closeBtnCls,
  footerCls, btnCls, btnPrimaryCls,
} from '../labelUi';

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
                <p className={barSubtitleCls}>QR code</p>
              </div>
              <button onClick={onClose} className={closeBtnCls}><X size={14} strokeWidth={2.5} /></button>
            </div>

            <div className="p-3.5">
              <div className="flex flex-col items-center gap-1.5 p-4 bg-white border border-[#E0D8BF] dark:border-white/[0.10]">
                {qrSvg ? (
                  <div className="w-40 h-40 [&>svg]:w-full [&>svg]:h-full" dangerouslySetInnerHTML={{ __html: qrSvg }} />
                ) : (
                  <div className="w-40 h-40 bg-black/[0.05]" />
                )}
                <p className="font-mono text-[22px] font-bold text-black tracking-wide">{boxCode}</p>
                {shelfName && (
                  <p className="text-[10px] font-black text-black/60 uppercase tracking-[0.10em] text-center">{shelfName}</p>
                )}
              </div>
              <p className="text-[10.5px] font-semibold text-on-surface/40 text-center mt-2">A leitora precisa ser 2D (imager) para ler QR.</p>
            </div>

            <div className={footerCls}>
              <button onClick={onClose} className={btnCls}>Cancelar</button>
              <button onClick={handlePrint} disabled={!qrSvg} className={cn(btnPrimaryCls, 'flex-1')}>
                <Printer size={14} strokeWidth={2.5} /> Imprimir
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
