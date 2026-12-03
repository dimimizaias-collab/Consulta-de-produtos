'use client';

import { useState, useMemo, useCallback, useRef, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { X, Search, Printer, Check, Plus, Trash2, ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { jsPDF } from 'jspdf';

const blockWheelChange = (e: React.WheelEvent<HTMLInputElement>) => e.currentTarget.blur();

// Carrega o logo e devolve também a proporção (largura / altura) da imagem.
function loadImageAsDataUrl(src: string): Promise<{ dataUrl: string; ratio: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) { reject(new Error('no canvas context')); return; }
      ctx.drawImage(img, 0, 0);
      resolve({ dataUrl: canvas.toDataURL('image/png'), ratio: img.naturalWidth / img.naturalHeight });
    };
    img.onerror = reject;
    img.src = src;
  });
}

// ── Modelo único de placa ──────────────────────────────────────────────────
// Igual ao arquivo de referência (placas-preco-9x9cm-A4.pdf): placa quadrada
// de 9×9 cm, 6 por folha A4 (2 colunas × 3 linhas). Fundo amarelo, borda
// vermelha arredondada, descrição em MAIÚSCULO no topo, preço grande no
// centro (R$ pequeno + inteiro grande + centavos elevados) e logo no canto
// inferior direito. Medidas em mm; tamanhos de fonte em pt.
const PLACA = {
  size: 90,              // lado da placa
  cols: 2,
  rows: 3,
  marginL: 15,           // (210 − 2×90) / 2 — centraliza a grade na A4
  marginT: 13.5,         // (297 − 3×90) / 2
  inset: 3.6,            // recuo da borda vermelha até a linha de corte
  borderW: 1.2,          // espessura da borda vermelha
  radius: 5,
  padX: 7,               // margem lateral do texto
  titleCenterY: 24,      // centro vertical da descrição, a partir do topo da placa
  titleMaxLines: 2,
  titleSizes: [14, 12, 10, 8.5], // pt — tenta do maior ao menor até caber em 2 linhas
  priceBaseY: 66,        // linha de base do preço, a partir do topo da placa
  priceMain: 66,         // pt — inteiro
  priceDec: 30,          // pt — centavos
  pricePrefix: 18,       // pt — "R$"
  maxPriceW: 74,         // mm — largura máxima do preço (reduz proporcionalmente se passar)
  logoW: 13,             // mm
} as const;

const COLOR_YELLOW = [255, 229, 0] as const;     // #FFE500
const COLOR_RED = [238, 43, 43] as const;        // #EE2B2B — borda, preço, "R$"
const COLOR_TEXT = [28, 28, 26] as const;        // #1C1C1A — descrição

const ptToMm = (pt: number) => pt * 0.352778;

// Descrição sempre em MAIÚSCULO (inclusive nomes editados à mão).
const toUpperPt = (s: string) => s.toLocaleUpperCase('pt-BR');

const formatPrice = (n: number) =>
  n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function splitPrice(n: number): { int: string; dec: string } {
  const [int, dec] = formatPrice(n).split(',');
  return { int, dec: dec ?? '00' };
}

interface PlacaSelection {
  qty: number;
  priceOverride?: string;
  nameOverride?: string;
}

interface CustomPlaca {
  id: string;
  name: string;
  price: string;
  qty: number;
}

// Uma placa a ser impressa (já com nome em maiúsculo e preço numérico).
interface QueueEntry {
  name: string;
  price: number;
}

interface PlacaPrintModalProps {
  isOpen: boolean;
  onClose: () => void;
  products: any[];
}

let customPlacaIdCounter = 0;
function nextCustomPlacaId(): string {
  customPlacaIdCounter += 1;
  return `custom-${Date.now()}-${customPlacaIdCounter}`;
}

// Escolhe o maior tamanho de título que cabe em no máximo 2 linhas.
function fitTitle(doc: jsPDF, text: string, maxW: number): { lines: string[]; pt: number } {
  doc.setFont('helvetica', 'bold');
  let last = { lines: [text], pt: PLACA.titleSizes[PLACA.titleSizes.length - 1] };
  for (const pt of PLACA.titleSizes) {
    doc.setFontSize(pt);
    const lines = doc.splitTextToSize(text, maxW) as string[];
    last = { lines, pt };
    if (lines.length <= PLACA.titleMaxLines) return last;
  }
  return { lines: last.lines.slice(0, PLACA.titleMaxLines), pt: last.pt };
}

// Desenha uma placa completa em (x, y) no PDF.
function drawPlaca(doc: jsPDF, x: number, y: number, entry: QueueEntry, logo: { dataUrl: string; ratio: number } | null) {
  const S = PLACA.size;
  const ins = PLACA.inset;

  // Linha de corte (cinza tracejada) — o papel é liso, o usuário recorta à mão
  doc.setDrawColor(180, 180, 180);
  doc.setLineWidth(0.15);
  doc.setLineDashPattern([1, 1], 0);
  doc.rect(x, y, S, S);
  doc.setLineDashPattern([], 0);

  // Fundo amarelo com borda vermelha arredondada
  doc.setFillColor(...COLOR_YELLOW);
  doc.setDrawColor(...COLOR_RED);
  doc.setLineWidth(PLACA.borderW);
  doc.roundedRect(x + ins, y + ins, S - ins * 2, S - ins * 2, PLACA.radius, PLACA.radius, 'FD');

  // Descrição (MAIÚSCULO), centralizada no bloco superior
  const { lines, pt } = fitTitle(doc, toUpperPt(entry.name || '—'), S - PLACA.padX * 2);
  const lineH = ptToMm(pt) * 1.2;
  const blockH = lines.length * lineH;
  const titleTop = y + PLACA.titleCenterY - blockH / 2;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(pt);
  doc.setTextColor(...COLOR_TEXT);
  doc.text(lines, x + S / 2, titleTop + lineH * 0.8, { align: 'center' });

  // Preço: "R$" + inteiro grande + centavos menores e elevados
  const { int, dec } = splitPrice(entry.price);
  const prefixTxt = 'R$ ';
  let mainPt: number = PLACA.priceMain;
  let decPt: number = PLACA.priceDec;
  let prefPt: number = PLACA.pricePrefix;
  const measure = () => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(prefPt);
    const pW = doc.getTextWidth(prefixTxt);
    doc.setFontSize(mainPt);
    const iW = doc.getTextWidth(int);
    doc.setFontSize(decPt);
    const dW = doc.getTextWidth(',' + dec);
    return { pW, iW, dW, total: pW + iW + dW };
  };
  let m = measure();
  if (m.total > PLACA.maxPriceW) {
    const k = PLACA.maxPriceW / m.total;
    mainPt *= k; decPt *= k; prefPt *= k;
    m = measure();
  }

  const baseY = y + PLACA.priceBaseY;
  let cx = x + S / 2 - m.total / 2;
  doc.setTextColor(...COLOR_RED);
  doc.setFontSize(prefPt);
  doc.text(prefixTxt, cx, baseY);
  cx += m.pW;
  doc.setFontSize(mainPt);
  doc.text(int, cx, baseY);
  cx += m.iW;
  // Topo dos centavos alinhado ao topo dos algarismos do inteiro
  const raise = ptToMm((mainPt - decPt) * 0.72);
  doc.setFontSize(decPt);
  doc.text(',' + dec, cx, baseY - raise);

  // Logo Universo — canto inferior direito
  if (logo) {
    try {
      const lw = PLACA.logoW;
      const lh = lw / logo.ratio;
      doc.addImage(logo.dataUrl, 'PNG', x + S - ins - lw - 2, y + S - ins - lh - 2, lw, lh);
    } catch { /* segue sem logo se falhar */ }
  }
}

// Prévia de uma placa — mesma geometria do PDF, em % da largura (cqw).
function PlacaCardPreview({ entry }: { entry: QueueEntry }) {
  const name = entry.name || '—';
  const longName = name.length > 24;
  const { int, dec } = splitPrice(entry.price);
  const tight = int.length + dec.length > 5;

  return (
    <div className="relative aspect-square rounded-lg border border-dashed border-on-surface/25 bg-white overflow-hidden [container-type:inline-size]">
      <div
        className="absolute flex flex-col"
        style={{
          inset: '4cqw',
          borderRadius: '5.5cqw',
          border: '1.3cqw solid #EE2B2B',
          background: '#FFE500',
        }}
      >
        <p
          className="font-black text-center line-clamp-2 leading-[1.15]"
          style={{
            color: '#1C1C1A',
            fontSize: longName ? '4.6cqw' : '5.6cqw',
            padding: '0 7cqw',
            marginTop: '5cqw',
          }}
        >
          {name}
        </p>

        <div className="absolute left-0 right-0 flex items-center justify-center" style={{ top: '46cqw', height: '30cqw' }}>
          <p className="font-black leading-none whitespace-nowrap flex items-start" style={{ color: '#EE2B2B' }}>
            <span style={{ fontSize: tight ? '5.6cqw' : '7cqw' }}>R$&nbsp;</span>
            <span style={{ fontSize: tight ? '21cqw' : '26cqw' }}>{int}</span>
            <span style={{ fontSize: tight ? '8.5cqw' : '11.5cqw' }}>,{dec}</span>
          </p>
        </div>
      </div>

      <img
        src="/brand/logo-on-yellow.png"
        alt=""
        className="absolute opacity-90"
        style={{ width: '14.4cqw', right: '6.5cqw', bottom: '6.5cqw' }}
      />
    </div>
  );
}

export function PlacaPrintModal({ isOpen, onClose, products }: PlacaPrintModalProps) {
  const [search, setSearch] = useState('');
  const [selections, setSelections] = useState<Record<string, PlacaSelection>>({});
  const [customPlacas, setCustomPlacas] = useState<CustomPlaca[]>([]);
  const [activeTab, setActiveTab] = useState<'busca' | 'cards' | 'visualizacao'>('busca');
  const [previewPage, setPreviewPage] = useState(0);
  const lastCustomPlacaRef = useRef<HTMLDivElement | null>(null);
  const prevCustomPlacaCountRef = useRef(0);

  useEffect(() => {
    if (customPlacas.length > prevCustomPlacaCountRef.current) {
      lastCustomPlacaRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    prevCustomPlacaCountRef.current = customPlacas.length;
  }, [customPlacas.length]);

  const filteredProducts = useMemo(() => {
    const q = search.toLowerCase();
    return products.filter(p =>
      !q ||
      p.name?.toLowerCase().includes(q) ||
      p.sku?.toLowerCase().includes(q) ||
      p.ean?.toLowerCase().includes(q)
    );
  }, [products, search]);

  const selectedIds = useMemo(() => Object.keys(selections), [selections]);

  const totalPlacas = useMemo(() => {
    const fromProducts = selectedIds.reduce((acc, id) => acc + (selections[id]?.qty ?? 1), 0);
    const fromCustom = customPlacas.reduce((acc, cp) => acc + (cp.qty ?? 1), 0);
    return fromProducts + fromCustom;
  }, [selectedIds, selections, customPlacas]);

  const totalPerPage = PLACA.cols * PLACA.rows;
  const totalPages = totalPlacas > 0 ? Math.ceil(totalPlacas / totalPerPage) : 0;

  // Fila plana de placas — produtos cadastrados e placas avulsas juntos
  const placaQueue = useMemo(() => {
    const queue: QueueEntry[] = [];
    selectedIds.forEach(id => {
      const p = products.find(x => x.id === id);
      if (!p) return;
      const { qty, priceOverride, nameOverride } = selections[id];
      const price = priceOverride !== undefined ? (parseFloat(priceOverride.replace(',', '.')) || 0) : (p.price ?? 0);
      const name = toUpperPt(nameOverride || p.name || '');
      for (let i = 0; i < qty; i++) queue.push({ name, price });
    });
    customPlacas.forEach(cp => {
      const price = parseFloat(cp.price.replace(',', '.')) || 0;
      const name = toUpperPt(cp.name);
      for (let i = 0; i < (cp.qty || 1); i++) queue.push({ name, price });
    });
    return queue;
  }, [selectedIds, selections, products, customPlacas]);

  const clampedPreviewPage = totalPages > 0 ? Math.min(previewPage, totalPages - 1) : 0;
  const previewEntries = placaQueue.slice(clampedPreviewPage * totalPerPage, clampedPreviewPage * totalPerPage + totalPerPage);

  const toggleProduct = useCallback((id: string) => {
    setSelections(prev => {
      if (prev[id]) {
        const next = { ...prev };
        delete next[id];
        return next;
      }
      return { ...prev, [id]: { qty: 1 } };
    });
  }, []);

  const setQty = useCallback((id: string, qty: number) => {
    setSelections(prev => ({ ...prev, [id]: { ...prev[id], qty: Math.max(1, qty) } }));
  }, []);

  const setPriceOverrideFor = useCallback((id: string, priceOverride: string) => {
    setSelections(prev => ({ ...prev, [id]: { ...prev[id], priceOverride } }));
  }, []);

  const setNameOverrideFor = useCallback((id: string, nameOverride: string) => {
    setSelections(prev => ({ ...prev, [id]: { ...prev[id], nameOverride: nameOverride || undefined } }));
  }, []);

  const addCustomPlaca = useCallback(() => {
    setCustomPlacas(prev => [...prev, { id: nextCustomPlacaId(), name: '', price: '', qty: 1 }]);
  }, []);

  const removeCustomPlaca = useCallback((id: string) => {
    setCustomPlacas(prev => prev.filter(cp => cp.id !== id));
  }, []);

  const updateCustomPlaca = useCallback((id: string, patch: Partial<CustomPlaca>) => {
    setCustomPlacas(prev => prev.map(cp => cp.id === id ? { ...cp, ...patch } : cp));
  }, []);

  const selectAll = useCallback(() => {
    const next: Record<string, PlacaSelection> = {};
    products.forEach(p => {
      next[p.id] = selections[p.id] ?? { qty: 1 };
    });
    setSelections(next);
  }, [products, selections]);

  const clearAll = useCallback(() => setSelections({}), []);

  const handleClose = () => {
    setSearch('');
    setSelections({});
    setCustomPlacas([]);
    setActiveTab('busca');
    setPreviewPage(0);
    onClose();
  };

  const generatePlacaPDF = async () => {
    let logo: { dataUrl: string; ratio: number } | null = null;
    try {
      logo = await loadImageAsDataUrl('/brand/logo-on-yellow.png');
    } catch { /* segue sem logo se falhar */ }

    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const perPage = PLACA.cols * PLACA.rows;

    placaQueue.forEach((entry, idx) => {
      const pos = idx % perPage;
      if (idx > 0 && pos === 0) doc.addPage();
      const col = pos % PLACA.cols;
      const row = Math.floor(pos / PLACA.cols);
      drawPlaca(doc, PLACA.marginL + col * PLACA.size, PLACA.marginT + row * PLACA.size, entry, logo);
    });

    doc.save('placas.pdf');
  };

  const TABS = [
    { id: 'busca' as const, label: 'Busca' },
    { id: 'cards' as const, label: 'Cards' },
    { id: 'visualizacao' as const, label: 'Visualização' },
  ];

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="fixed inset-0 z-[600] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
            className="w-full max-w-lg bg-surface-container rounded-[2rem] overflow-hidden flex flex-col shadow-2xl shadow-black/40"
            style={{ maxHeight: 'min(780px, 90vh)' }}
          >
            {/* ── HEADER ── */}
            <div className="flex items-center justify-between px-7 pt-6 pb-5 border-b border-on-surface/[0.06] flex-shrink-0">
              <div className="flex flex-col gap-1">
                <span className="text-[9px] font-black uppercase tracking-[0.2em] text-on-surface/35">
                  Placas de preço
                </span>
                <span className="text-lg font-black text-on-surface leading-tight">
                  Imprimir Placas
                </span>
              </div>
              <button
                onClick={handleClose}
                className="w-9 h-9 rounded-full bg-on-surface/[0.06] hover:bg-on-surface/10 flex items-center justify-center text-on-surface/50 hover:text-on-surface transition-all active:scale-95"
              >
                <X size={16} />
              </button>
            </div>

            {/* ── TABS ── */}
            <div className="flex items-center gap-2 px-7 pt-4 pb-3 border-b border-on-surface/[0.06] flex-shrink-0">
              {TABS.map(tab => (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={cn(
                    'flex items-center gap-2 px-4 py-2 rounded-full text-[10px] font-black uppercase tracking-widest transition-all',
                    activeTab === tab.id
                      ? 'bg-on-surface text-surface-container shadow-lg shadow-black/10'
                      : 'text-on-surface/40 hover:bg-on-surface/5'
                  )}
                >
                  {tab.label}
                  {tab.id === 'cards' && (selectedIds.length + customPlacas.length) > 0 && (
                    <span className={cn(
                      'px-1.5 py-0.5 rounded-full text-[9px] font-black leading-none',
                      activeTab === tab.id ? 'bg-surface-container/25 text-surface-container' : 'bg-on-surface/10 text-on-surface/60'
                    )}>
                      {selectedIds.length + customPlacas.length}
                    </span>
                  )}
                </button>
              ))}
            </div>

            <div className="flex-1 overflow-y-auto px-7 py-5 flex flex-col gap-4 min-h-0">
              {/* ══════════ BUSCA ══════════ */}
              {activeTab === 'busca' && (
                <>
                  <div className="relative">
                    <Search size={14} className="absolute left-4 top-1/2 -translate-y-1/2 text-on-surface/30 pointer-events-none" />
                    <input
                      type="text"
                      value={search}
                      onChange={e => setSearch(e.target.value)}
                      placeholder="Buscar por nome, SKU ou EAN…"
                      className="w-full h-11 pl-10 pr-4 bg-on-surface/[0.04] border border-on-surface/[0.06] rounded-2xl text-sm font-medium text-on-surface placeholder:text-on-surface/30 outline-none focus:border-on-surface/20 transition-colors"
                    />
                  </div>

                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-black uppercase tracking-[0.18em] text-on-surface/35">Produtos</span>
                    <button
                      onClick={selectedIds.length === products.length ? clearAll : selectAll}
                      className="text-[11px] font-semibold text-on-surface/50 hover:text-on-surface transition-colors underline underline-offset-2"
                    >
                      {selectedIds.length === products.length ? 'Limpar seleção' : 'Selecionar todos'}
                    </button>
                  </div>

                  <div className="flex flex-col gap-2">
                    {filteredProducts.map(product => {
                      const isSelected = !!selections[product.id];
                      return (
                        <div
                          key={product.id}
                          className={cn(
                            'flex items-center gap-3 p-3.5 rounded-2xl border transition-all cursor-pointer',
                            isSelected
                              ? 'border-on-surface/10 bg-on-surface/[0.03]'
                              : 'border-on-surface/[0.05] bg-transparent hover:border-on-surface/10'
                          )}
                          onClick={() => toggleProduct(product.id)}
                        >
                          <div
                            className={cn(
                              'w-5 h-5 rounded-md border-2 flex-shrink-0 flex items-center justify-center transition-all',
                              isSelected ? 'bg-on-surface border-on-surface' : 'border-on-surface/20 bg-transparent'
                            )}
                          >
                            {isSelected && <Check size={11} strokeWidth={3} className="text-surface-container" />}
                          </div>

                          <div className="flex-1 min-w-0">
                            <p className="text-sm font-semibold text-on-surface truncate">{product.name}</p>
                            <p className="text-[11px] text-on-surface/40 mt-0.5">
                              {product.sku && `SKU: ${product.sku}`}
                              {product.sku && product.ean && ' · '}
                              {product.ean && `EAN: ${product.ean}`}
                              {!product.sku && !product.ean && 'Sem código'}
                            </p>
                          </div>
                        </div>
                      );
                    })}

                    {filteredProducts.length === 0 && (
                      <div className="py-12 text-center text-on-surface/30 text-sm font-medium">
                        Nenhum produto encontrado
                      </div>
                    )}
                  </div>
                </>
              )}

              {/* ══════════ CARDS ══════════ */}
              {activeTab === 'cards' && (
                <>
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-black uppercase tracking-[0.18em] text-on-surface/35">Placas</span>
                    <button
                      onClick={addCustomPlaca}
                      className="flex items-center gap-1.5 text-[11px] font-semibold text-on-surface/50 hover:text-on-surface transition-colors"
                    >
                      <Plus size={12} />
                      Adicionar placa
                    </button>
                  </div>

                  <div className="flex flex-col gap-2">
                    {selectedIds.map(id => {
                      const product = products.find(p => p.id === id);
                      const sel = selections[id];
                      if (!product || !sel) return null;
                      return (
                        <div
                          key={id}
                          className="flex flex-col gap-2.5 p-3.5 rounded-2xl border border-on-surface/10 bg-on-surface/[0.03]"
                        >
                          <div className="flex items-center gap-3">
                            <div className="flex-1 min-w-0">
                              <p className="text-sm font-semibold text-on-surface truncate">{product.name}</p>
                              <p className="text-[11px] text-on-surface/40 mt-0.5">
                                {product.sku && `SKU: ${product.sku}`}
                                {product.sku && product.ean && ' · '}
                                {product.ean && `EAN: ${product.ean}`}
                                {!product.sku && !product.ean && 'Sem código'}
                              </p>
                            </div>

                            <div className="flex items-center gap-2 flex-shrink-0">
                              <input
                                type="number"
                                min={1}
                                value={sel.qty === 1 ? '' : sel.qty}
                                placeholder="1"
                                onWheel={blockWheelChange}
                                onChange={e => {
                                  const val = parseInt(e.target.value);
                                  setQty(id, val > 0 ? val : 1);
                                }}
                                className="w-12 h-8 border border-on-surface/[0.10] rounded-lg text-center text-sm font-bold text-on-surface bg-transparent outline-none focus:border-on-surface/30 transition-colors [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                              />
                              <span className="text-[10px] text-on-surface/35 font-medium">un.</span>

                              <button
                                onClick={() => toggleProduct(id)}
                                className="w-8 h-8 shrink-0 rounded-lg flex items-center justify-center text-on-surface/30 hover:text-red-500 hover:bg-red-500/10 transition-colors"
                              >
                                <Trash2 size={14} />
                              </button>
                            </div>
                          </div>

                          <div className="flex items-center gap-2">
                            <input
                              type="text"
                              value={sel.nameOverride ?? product.name ?? ''}
                              onChange={e => setNameOverrideFor(id, e.target.value)}
                              placeholder="Descrição na placa"
                              className="flex-1 h-8 px-2.5 border border-on-surface/[0.10] rounded-lg text-xs font-semibold uppercase text-on-surface bg-transparent outline-none focus:border-on-surface/30 transition-colors"
                            />
                            <input
                              type="text"
                              inputMode="decimal"
                              value={sel.priceOverride !== undefined ? sel.priceOverride : String(product.price ?? 0)}
                              onChange={e => setPriceOverrideFor(id, e.target.value)}
                              placeholder="Preço"
                              className="w-24 h-8 px-2.5 border border-on-surface/[0.10] rounded-lg text-xs font-bold text-on-surface bg-transparent outline-none focus:border-on-surface/30 transition-colors"
                            />
                          </div>
                        </div>
                      );
                    })}

                    {customPlacas.map((cp, i) => (
                      <div
                        key={cp.id}
                        ref={i === customPlacas.length - 1 ? lastCustomPlacaRef : undefined}
                        className="flex flex-col gap-2 p-3.5 rounded-2xl border border-on-surface/10 bg-on-surface/[0.03]"
                      >
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            value={cp.name}
                            onChange={e => updateCustomPlaca(cp.id, { name: e.target.value })}
                            placeholder="Descrição na placa"
                            className="flex-1 h-8 px-2.5 border border-on-surface/[0.10] rounded-lg text-xs font-semibold uppercase text-on-surface bg-transparent outline-none focus:border-on-surface/30 transition-colors"
                          />
                          <input
                            type="number"
                            min={1}
                            value={cp.qty === 1 ? '' : cp.qty}
                            placeholder="1"
                            onWheel={blockWheelChange}
                            onChange={e => {
                              const val = parseInt(e.target.value);
                              updateCustomPlaca(cp.id, { qty: val > 0 ? val : 1 });
                            }}
                            className="w-12 h-8 border border-on-surface/[0.10] rounded-lg text-center text-sm font-bold text-on-surface bg-transparent outline-none focus:border-on-surface/30 transition-colors [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                          />
                          <button
                            onClick={() => removeCustomPlaca(cp.id)}
                            className="w-8 h-8 shrink-0 rounded-lg flex items-center justify-center text-on-surface/30 hover:text-red-500 hover:bg-red-500/10 transition-colors"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                        <input
                          type="text"
                          inputMode="decimal"
                          value={cp.price}
                          onChange={e => updateCustomPlaca(cp.id, { price: e.target.value })}
                          placeholder="Preço"
                          className="w-24 h-8 px-2.5 border border-on-surface/[0.10] rounded-lg text-xs font-bold text-on-surface bg-transparent outline-none focus:border-on-surface/30 transition-colors"
                        />
                      </div>
                    ))}

                    {selectedIds.length === 0 && customPlacas.length === 0 && (
                      <div className="py-12 text-center text-on-surface/30 text-sm font-medium">
                        Nenhuma placa ainda — selecione produtos na aba Busca ou use "Adicionar placa".
                      </div>
                    )}
                  </div>
                </>
              )}

              {/* ══════════ VISUALIZAÇÃO ══════════ */}
              {activeTab === 'visualizacao' && (
                placaQueue.length === 0 ? (
                  <div className="py-12 text-center text-on-surface/30 text-sm font-medium">
                    Nenhuma placa selecionada para visualizar.
                  </div>
                ) : (
                  <>
                    <div className="grid grid-cols-2 gap-2">
                      {previewEntries.map((entry, i) => (
                        <PlacaCardPreview key={i} entry={entry} />
                      ))}
                    </div>
                    {totalPages > 1 && (
                      <div className="flex items-center justify-center gap-4 pt-2">
                        <button
                          onClick={() => setPreviewPage(p => Math.max(0, p - 1))}
                          disabled={clampedPreviewPage === 0}
                          className="w-8 h-8 rounded-lg flex items-center justify-center text-on-surface/40 hover:text-on-surface disabled:opacity-20 disabled:cursor-not-allowed transition-colors"
                        >
                          <ChevronLeft size={16} />
                        </button>
                        <span className="text-[11px] font-semibold text-on-surface/50">
                          Página {clampedPreviewPage + 1} de {totalPages}
                        </span>
                        <button
                          onClick={() => setPreviewPage(p => Math.min(totalPages - 1, p + 1))}
                          disabled={clampedPreviewPage === totalPages - 1}
                          className="w-8 h-8 rounded-lg flex items-center justify-center text-on-surface/40 hover:text-on-surface disabled:opacity-20 disabled:cursor-not-allowed transition-colors"
                        >
                          <ChevronRight size={16} />
                        </button>
                      </div>
                    )}
                  </>
                )
              )}
            </div>

            {/* Footer */}
            <div className="flex items-center justify-between px-7 py-5 border-t border-on-surface/[0.06] flex-shrink-0">
              <span className="text-sm text-on-surface/40 font-medium">
                {totalPlacas > 0
                  ? `${totalPlacas} placa${totalPlacas > 1 ? 's' : ''} · ${totalPages} folha${totalPages !== 1 ? 's' : ''} A4`
                  : 'Nenhuma placa selecionada'}
              </span>
              <div className="flex gap-2">
                <button
                  onClick={handleClose}
                  className="h-10 px-5 rounded-2xl border border-on-surface/[0.08] text-[11px] font-black uppercase tracking-widest text-on-surface/50 hover:text-on-surface transition-colors active:scale-95"
                >
                  Cancelar
                </button>
                <button
                  onClick={generatePlacaPDF}
                  disabled={totalPlacas === 0}
                  className="h-10 px-6 rounded-2xl bg-on-surface text-surface-container text-[11px] font-black uppercase tracking-widest flex items-center gap-2 disabled:opacity-30 hover:opacity-80 transition-all active:scale-95"
                >
                  <Printer size={14} />
                  Gerar PDF
                </button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
