'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle, AlertTriangle, ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Ban, Boxes, Calendar, Camera, CheckCircle2,
  ChevronRight, Delete, Download, FileText, Filter, Hash, Layers, Link as LinkIcon,
  List, Keyboard, Minus, Package, Pencil, Plus, Ruler, Save, Search, ShieldCheck, Trash2, X, Zap,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { holdNote } from '@/lib/noteMerge';
import { NoteAutoSaveStatus, type NoteAutoSaveState } from '@/components/shared/NoteAutoSaveStatus';
import { countPendingShortages, isPendingShortage, type NoteDiscrepancy } from '@/lib/noteShortage';
import { getNoteStatus, PendingShortagesWarning, STATUS_META, StatusIcon, type ReviewNote, type NoteStatus } from '@/components/requests/LogisticsCenter';
import { EanProblemButton, type EanProblem } from '@/components/shared/EanProblemButton';
import type { EanCodeEntry } from '@/components/shared/EanCodesEditor';
import { MotherProductModal, saveMotherPackage, type MotherPackageDraft } from '@/components/inventory/MotherProductModal';
import { supabase } from '@/lib/supabase';

// Mesma forma de dados da Falta/Sobra do desktop (ver DiscrepancyData em app/page.tsx) —
// gravada em item.discrepancy por onDiscrepancyChange, então o cálculo de estoque na aprovação (que já lê esse
// campo hoje) funciona igual não importa se o registro veio do mobile ou do desktop.
type DiscrepancyData = NoteDiscrepancy | null;

const blockWheelChange = (e: React.WheelEvent<HTMLInputElement>) => e.currentTarget.blur();

// Verifica se um código bate com o EAN de uma embalagem-mãe (caixa/fardo) do produto
// (product.motherEans, anexado por fetchProducts em app/page.tsx). Espelha o mesmo helper
// do desktop — usado para aplicar o fator de conversão (units_per_child) ao vincular
// manualmente um item de nota pelo EAN da caixa.
function findMotherPackageByCode(product: any, code: string | null | undefined) {
  const c = (code || '').trim();
  if (!c || !product) return null;
  return (product.motherEans || []).find((m: any) => m.ean === c) || null;
}

// Código usado para buscar/vincular um item de nota a um produto: prioriza o EAN, mas cai
// para o Código do fornecedor (supplier_code) quando o EAN está vazio — espelha o mesmo
// helper do desktop (app/page.tsx).
function getNoteItemMatchCode(ean: string | null | undefined, supplierCode: string | null | undefined): string {
  const e = (ean || '').trim();
  return e || (supplierCode || '').trim();
}

// ─── types ───────────────────────────────────────────────────────────────────

export interface EanVariant {
  desc: string;
  ean: string;
  sku: string;
  qty: number;
}

// ─── Desconto / Acréscimo (paridade com adjColumns do desktop) ──────────────
type AdjType = 'pct' | 'fixed' | 'fixed_total';
export type AdjColumn = {
  id: string; name: string; kind: 'desconto' | 'acrescimo'; mode: 'geral' | 'individual';
  geralValue: number; geralType: AdjType; individualType: AdjType; items: string[];
};
function calcAdjColAmount(col: AdjColumn, cost: number, qty: number, idx: number): number {
  if (col.mode === 'geral') {
    return col.geralType === 'pct' ? cost * col.geralValue / 100 : col.geralValue;
  }
  const v = parseFloat(col.items[idx] ?? '');
  if (isNaN(v) || v <= 0) return 0;
  return col.individualType === 'pct' ? cost * v / 100
    : col.individualType === 'fixed_total' ? v / (qty || 1) : v;
}
function calcAdjTotals(cost: number, qty: number, idx: number, cols: AdjColumn[]) {
  let disc = 0, sur = 0;
  for (const col of cols) {
    const amt = calcAdjColAmount(col, cost, qty, idx);
    if (col.kind === 'desconto') disc += amt; else sur += amt;
  }
  return { disc, sur };
}

// Layout do teclado virtual de texto (Descrição) — mesmo padrão do teclado
// usado em MobileBulkTable.tsx, adaptado ao tema escuro/vermelho desta tela.
const DESC_KBD: Record<string, string[][]> = {
  abc: [
    ['q','w','e','r','t','y','u','i','o','p'],
    ['a','s','d','f','g','h','j','k','l'],
    ['SHIFT','z','x','c','v','b','n','m','⌫'],
    ['123','SPACE','↵'],
  ],
  '123': [
    ['1','2','3','4','5','6','7','8','9','0'],
    ['-','/',':', ';','(',')', '$','&','@','"'],
    ['#+=','.',',','?','!','\'','⌫'],
    ['ABC','SPACE','↵'],
  ],
  '#+=': [
    ['[',']','{','}','#','%','^','*','+','='],
    ['_','\\','|','~','<','>','€','£','¥','•'],
    ['123','.',',','?','!','\'','⌫'],
    ['ABC','SPACE','↵'],
  ],
};

interface MobileNoteViewProps {
  note: ReviewNote;
  products: any[];

  query: string;               setQuery: (query: string) => void;
  eans: string[];              setEans: React.Dispatch<React.SetStateAction<string[]>>;
  skus: string[];              setSkus: React.Dispatch<React.SetStateAction<string[]>>;
  qtys: (number | null)[];     setQtys: React.Dispatch<React.SetStateAction<(number | null)[]>>;
  itemPrices: (number | null)[]; setItemPrices: React.Dispatch<React.SetStateAction<(number | null)[]>>;
  sellPrices: number[];        setSellPrices: React.Dispatch<React.SetStateAction<number[]>>;
  verified: boolean[];         setVerified: React.Dispatch<React.SetStateAction<boolean[]>>;
  reviewTimestamps: (string | null)[]; setReviewTimestamps: React.Dispatch<React.SetStateAction<(string | null)[]>>;
  units: string[];
  multipliers: number[];
  distribuicao: string[];
  setDistribuicao: React.Dispatch<React.SetStateAction<string[]>>;
  distribMode: string[];
  setDistribMode: React.Dispatch<React.SetStateAction<string[]>>;

  mode: 'admin' | 'estoque';
  onModeChange: (mode: 'admin' | 'estoque') => void;
  adjColumns: AdjColumn[];
  onAddAdjColumn: (col: AdjColumn) => void;
  onRemoveAdjColumn: (id: string) => void;
  onDownload: () => void;

  setNote: (note: ReviewNote) => void;
  onDiscrepancyChange: (idx: number, value: NoteDiscrepancy | null) => void;
  /** Empresas cadastradas em Configurações > Dados — usadas no campo Empresa da aba Recebimento */
  companies?: { id: string; nome_fantasia: string }[];
  onClose: () => void;
  onSave: () => Promise<void>;
  savingNote: boolean;
  /** Salvamento automático (admin): quando presente, substitui o botão "Salvar nota". */
  autoSave?: NoteAutoSaveState | null;
  onRetryAutoSave?: () => void;
  onDelete: () => Promise<void>;
  /** Situação de Entrada — aba "Recebimento", só disponível no modo Administrador */
  onChangeStatus: (noteId: string, status: NoteStatus) => Promise<void> | void;
  savingStatus?: boolean;
  /** Adiciona uma linha em branco à nota — só disponível na situação "Registro" */
  onAddRow: () => void;
  onVarios: (idx: number) => void;
  eanProblems?: EanProblem[];
  onReportEanProblem?: (ean: string, desc: string, obs: string) => Promise<void>;
  eanVariants: EanVariant[][];
  setEanVariants: React.Dispatch<React.SetStateAction<EanVariant[][]>>;
  extraEans: EanCodeEntry[][];
  setExtraEans: React.Dispatch<React.SetStateAction<EanCodeEntry[][]>>;

  /** Menu de unidade da Quantidade (paridade com o desktop) */
  onUseTranslation: (idx: number) => Promise<void> | void;
  onSaveMeasure: (idx: number, unitName: string, multiplier: string) => Promise<boolean>;
  onResetMultiplier: (idx: number) => void;
  loadingUnitIdx?: number | null;
  savingMeasure?: boolean;

  /** Seletor de tradução — abre quando o produto vinculado tem mais de uma conversão cadastrada */
  translationChoiceIdx?: number | null;
  translationChoiceOptions?: { id: string; unit_name: string; multiplier: number }[];
  translationChoiceSelectedId?: string | null;
  onSelectTranslationChoice?: (id: string) => void;
  onConfirmTranslationChoice?: () => void;
  onCancelTranslationChoice?: () => void;
}

type Tab = 'itens' | 'detalhe' | 'resumo';

// ─── detect iOS ──────────────────────────────────────────────────────────────
function isIOS() {
  if (typeof navigator === 'undefined') return false;
  return /iPad|iPhone|iPod/.test(navigator.userAgent) && !(window as any).MSStream;
}

// ─── image resize helper ─────────────────────────────────────────────────────
function resizeImageBlob(file: File | Blob, maxWidth = 1500): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const scale = Math.min(1, maxWidth / img.width);
      const w = Math.round(img.width * scale);
      const h = Math.round(img.height * scale);
      const canvas = document.createElement('canvas');
      canvas.width = w; canvas.height = h;
      canvas.getContext('2d')!.drawImage(img, 0, 0, w, h);
      canvas.toBlob(
        blob => (blob ? resolve(blob) : reject(new Error('canvas.toBlob failed'))),
        'image/jpeg', 0.92,
      );
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('image load failed')); };
    img.src = url;
  });
}

// ─── barcode scanner ─────────────────────────────────────────────────────────

function BarcodeScanner({ onScan, onClose }: { onScan: (code: string) => void; onClose: () => void }) {
  return isIOS()
    ? <IOSBarcodeCapture onScan={onScan} onClose={onClose} />
    : <RealtimeBarcodeScanner onScan={onScan} onClose={onClose} />;
}

function IOSBarcodeCapture({ onScan, onClose }: { onScan: (code: string) => void; onClose: () => void }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [decoding, setDecoding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => inputRef.current?.click(), 80);
    return () => clearTimeout(t);
  }, []);

  async function handleCapture(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setDecoding(true); setError(null);
    try {
      const resized = await resizeImageBlob(file, 1500);
      const { readBarcodes } = await import('zxing-wasm/reader');
      const results = await readBarcodes(resized, {
        tryHarder: true,
        formats: ['EAN13','EAN8','Code128','Code39','UPCA','UPCE','QRCode','DataMatrix','PDF417','Aztec'],
      });
      if (!results.length || !results[0].text) throw new Error('not found');
      onScan(results[0].text);
    } catch {
      setError('Código não encontrado. Tente novamente com melhor iluminação e enquadramento.');
    } finally {
      setDecoding(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  return (
    <div className="fixed inset-0 z-[300] bg-[#0a0a08] flex flex-col">
      <div className="flex items-center justify-between px-4 pt-12 pb-4 bg-[#0a0a08]">
        <button onClick={onClose} className="w-10 h-10 flex items-center justify-center rounded-full bg-white/10 text-white active:bg-white/20">
          <X size={20} />
        </button>
        <span className="text-white font-black text-sm">Ler código de barras</span>
        <div className="w-10" />
      </div>
      <div className="flex-1 flex flex-col items-center justify-center px-8 gap-6">
        {decoding ? (
          <>
            <div className="w-16 h-16 rounded-full border-2 border-[#D81E1E]/30 border-t-[#D81E1E] animate-spin" />
            <p className="text-white/60 text-sm font-medium text-center">Decodificando...</p>
          </>
        ) : error ? (
          <>
            <div className="w-20 h-20 rounded-full bg-red-500/10 flex items-center justify-center">
              <AlertCircle size={36} className="text-red-400" />
            </div>
            <p className="text-white/80 text-sm font-bold text-center">{error}</p>
            <button onClick={() => inputRef.current?.click()}
              className="w-full max-w-xs py-4 bg-[#D81E1E] rounded-2xl text-white font-black flex items-center justify-center gap-2 active:scale-[0.97] transition-transform shadow-lg shadow-[#D81E1E]/25">
              <Camera size={18} /> Tentar novamente
            </button>
          </>
        ) : (
          <>
            <div className="w-28 h-28 rounded-[2rem] bg-[#D81E1E]/10 border border-[#D81E1E]/20 flex items-center justify-center">
              <Camera size={52} className="text-[#D81E1E]" />
            </div>
            <div className="text-center space-y-1">
              <p className="text-white font-black text-base">Câmera nativa do iPhone</p>
              <p className="text-white/40 text-xs font-medium leading-relaxed">
                Posicione o código de barras no centro e tire uma foto.
              </p>
            </div>
            <button onClick={() => inputRef.current?.click()}
              className="w-full max-w-xs py-4 bg-[#D81E1E] rounded-2xl text-white font-black flex items-center justify-center gap-2 active:scale-[0.97] transition-transform shadow-lg shadow-[#D81E1E]/25">
              <Camera size={18} /> Abrir câmera
            </button>
          </>
        )}
      </div>
      <div className="pb-10 text-center px-8">
        <p className="text-white/20 text-[10px] font-medium">Decoder ZXing C++ (WASM) — 1D + 2D, alta precisão</p>
      </div>
      <input ref={inputRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={handleCapture} />
    </div>
  );
}

function RealtimeBarcodeScanner({ onScan, onClose }: { onScan: (code: string) => void; onClose: () => void }) {
  const scannerRef = useRef<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [started, setStarted] = useState(false);

  useEffect(() => {
    let stopped = false;
    (async () => {
      try {
        const { Html5Qrcode, Html5QrcodeSupportedFormats } = await import('html5-qrcode');
        const scanner = new Html5Qrcode('mobile-barcode-reader', {
          formatsToSupport: [
            Html5QrcodeSupportedFormats.EAN_13, Html5QrcodeSupportedFormats.EAN_8,
            Html5QrcodeSupportedFormats.CODE_128, Html5QrcodeSupportedFormats.CODE_39,
            Html5QrcodeSupportedFormats.UPC_A, Html5QrcodeSupportedFormats.UPC_E,
          ],
          verbose: false,
        });
        scannerRef.current = scanner;
        await scanner.start(
          { facingMode: 'environment' },
          { fps: 20, qrbox: { width: 300, height: 120 }, aspectRatio: 1.777 },
          (text: string) => { if (!stopped) onScan(text); },
          () => {},
        );
        if (!stopped) setStarted(true);
      } catch (e: any) {
        setError(e?.message || 'Sem acesso à câmera');
      }
    })();
    return () => { stopped = true; scannerRef.current?.stop().catch(() => {}); };
  }, []);

  return (
    <div className="fixed inset-0 z-[300] bg-black flex flex-col">
      <div className="flex items-center justify-between px-4 py-3 bg-black/90">
        <button onClick={onClose} className="w-10 h-10 flex items-center justify-center rounded-full bg-white/10 text-white active:bg-white/20">
          <X size={20} />
        </button>
        <span className="text-white font-black text-sm">Ler código de barras</span>
        <div className="w-10" />
      </div>
      <div className="flex-1 relative">
        <div id="mobile-barcode-reader" className="w-full h-full" />
        {started && !error && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <div className="w-[300px] h-[120px] relative">
              {(['top-0 left-0 border-t-4 border-l-4','top-0 right-0 border-t-4 border-r-4','bottom-0 left-0 border-b-4 border-l-4','bottom-0 right-0 border-b-4 border-r-4'] as const).map((cls, i) => (
                <div key={i} className={cn('absolute w-6 h-6 border-[#D81E1E] rounded-sm', cls)} />
              ))}
              <motion.div
                animate={{ top: ['20%','75%','20%'] }}
                transition={{ duration: 2, repeat: Infinity, ease: 'easeInOut' }}
                className="absolute left-0 right-0 h-0.5 bg-[#D81E1E]/80 shadow-[0_0_8px_#D81E1E]"
              />
            </div>
          </div>
        )}
        {!started && !error && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/60">
            <div className="w-8 h-8 border-2 border-white/20 border-t-white rounded-full animate-spin" />
          </div>
        )}
        {error && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/80 px-8">
            <AlertCircle size={40} className="text-red-400" />
            <p className="text-white text-sm font-bold text-center">{error}</p>
            <button onClick={onClose} className="mt-2 px-6 py-3 bg-white/10 rounded-xl text-white font-bold text-sm">Fechar</button>
          </div>
        )}
      </div>
      <div className="px-4 py-4 bg-black/90 text-center">
        <p className="text-white/40 text-xs font-medium">Aponte para o código de barras e aguarde</p>
      </div>
    </div>
  );
}

// ─── linking panel ────────────────────────────────────────────────────────────

function LinkingPanel({ idx, item, products, onLink, onClose, motherDraft, onOpenMotherModal, onRemoveMotherDraft, onCreateAndLink, creating, linkError }: {
  idx: number; item: any; products: any[];
  onLink: (product: any) => void; onClose: () => void;
  motherDraft: MotherPackageDraft | null;
  onOpenMotherModal: () => void;
  onRemoveMotherDraft: () => void;
  onCreateAndLink: (name: string, eanVal: string) => void;
  creating: boolean;
  linkError: string;
}) {
  const [subTab, setSubTab] = useState<'produto' | 'mae'>('produto');
  const [q, setQ] = useState(() => getNoteItemMatchCode(item?.ean, item?.supplier_code));
  // Nome/EAN do produto filho a ser criado — editáveis pelo usuário (antes disso o filho era
  // criado direto com a descrição bruta do item, sem chance de edição, e ficava idêntico ao
  // que tivesse sido digitado no rascunho do Produto Mãe).
  const [childName, setChildName] = useState(() => item?.original_description || item?.description || '');
  const [childEan, setChildEan] = useState(() => getNoteItemMatchCode(item?.ean, item?.supplier_code) || item?.ean || '');
  // Modo travado "Vincular Produto Filho": assim que existe um rascunho de Produto Mãe
  // pendente, o painel trava nessa etapa (sem seletor de abas) até o filho ser escolhido ou
  // criado — mesmo comportamento do modal desktop (ver resolveMode em app/page.tsx).
  const resolveMode = !!motherDraft;
  const results = q.trim().length < 2 ? [] : products.filter(p => {
    const s = q.toLowerCase();
    return (
      p.name?.toLowerCase().includes(s) ||
      p.sku?.toLowerCase().includes(s) ||
      p.ean?.toLowerCase().includes(s) ||
      (p.extraEans || []).some((e: any) => e.ean?.toLowerCase().includes(s)) ||
      (p.motherEans || []).some((e: any) => e.ean?.toLowerCase().includes(s))
    );
  }).slice(0, 10);

  return (
    <motion.div
      initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }}
      transition={{ duration: 0.28, ease: [0.23, 1, 0.32, 1] }}
      className="absolute inset-0 z-20 bg-[#141410] flex flex-col"
    >
      <div className="flex items-center gap-3 px-4 py-4 border-b border-white/[0.07] shrink-0">
        <button onClick={onClose} className="w-9 h-9 flex items-center justify-center rounded-full bg-white/[0.06] text-white/60">
          <X size={18} />
        </button>
        <div>
          <p className="text-xs font-black text-white/90">
            {resolveMode ? 'Vincular Produto Filho' : subTab === 'mae' ? 'Produto Mãe' : 'Vincular produto'}
          </p>
          <p className="text-[10px] text-white/35 font-medium truncate max-w-[220px]">{item.original_description || item.description || 'Item ' + (idx + 1)}</p>
        </div>
      </div>

      {!resolveMode && (
        <div className="flex gap-1.5 p-3 pb-0 shrink-0">
          <button
            onClick={() => setSubTab('produto')}
            className={cn('flex-1 flex items-center justify-center gap-1.5 py-2 rounded-xl text-[11px] font-extrabold uppercase tracking-wide transition-colors', subTab === 'produto' ? 'bg-white/[0.08] text-[#f2f0e3]' : 'bg-white/[0.03] text-white/35')}
          >
            <Package size={13} />Produto
          </button>
          <button
            onClick={() => setSubTab('mae')}
            className={cn('flex-1 flex items-center justify-center gap-1.5 py-2 rounded-xl text-[11px] font-extrabold uppercase tracking-wide transition-colors', subTab === 'mae' ? 'bg-white/[0.08] text-[#f2f0e3]' : 'bg-white/[0.03] text-white/35')}
          >
            <Boxes size={13} />Produto Mãe
          </button>
        </div>
      )}

      {resolveMode && motherDraft && (
        <div className="px-4 pt-3 shrink-0">
          <div className="w-full flex items-center gap-3 px-4 py-3 rounded-2xl border-2 border-[#D81E1E] bg-[#D81E1E]/[0.08] text-left">
            <div className="w-9 h-9 rounded-xl bg-[#D81E1E]/15 text-[#f87171] flex items-center justify-center shrink-0">
              <Boxes size={16} />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-xs font-extrabold text-[#f87171] truncate">Produto Mãe salvo: {motherDraft.name}</p>
              <p className="text-[10px] text-white/40 truncate">1 emb. = {motherDraft.unitsPerChild} un{motherDraft.ean ? ` · EAN ${motherDraft.ean}` : ''}</p>
            </div>
          </div>
          <div className="flex gap-2 mt-2">
            <button onClick={onOpenMotherModal} className="text-[10px] font-black text-white/40 bg-white/[0.05] px-2.5 py-1.5 rounded-lg">Editar</button>
            <button onClick={onRemoveMotherDraft} className="text-[10px] font-black text-white/40 bg-white/[0.05] px-2.5 py-1.5 rounded-lg">Remover</button>
          </div>
        </div>
      )}

      {(resolveMode || subTab === 'produto') ? (
        <>
          <div className="px-4 py-3 border-b border-white/[0.07] shrink-0">
            <div className="flex items-center gap-2 bg-white/[0.06] rounded-xl px-3 py-2.5 border border-white/[0.07]">
              <Search size={14} className="text-white/30 shrink-0" />
              <input autoFocus value={q} onChange={e => setQ(e.target.value)}
                placeholder={resolveMode ? 'Buscar produto filho...' : 'Nome, SKU ou EAN...'}
                className="flex-1 bg-transparent text-sm text-[#f2f0e3] placeholder:text-white/25 outline-none font-medium" />
              {q && <button onClick={() => setQ('')}><X size={13} className="text-white/30" /></button>}
            </div>
          </div>
          <div className="flex-1 overflow-y-auto">
            {q.trim().length < 2 ? (
              <div className="flex flex-col items-center justify-center py-10 text-white/20">
                <Search size={32} className="mb-3 opacity-40" />
                <p className="text-xs font-bold">Digite pelo menos 2 letras</p>
              </div>
            ) : results.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-10 text-white/20">
                <p className="text-xs font-bold">Nenhum produto encontrado</p>
              </div>
            ) : (
              <div className="py-2">
                {results.map(p => (
                  <button key={p.id} onClick={() => onLink(p)}
                    className="w-full flex items-center gap-3 px-4 py-3 hover:bg-white/[0.04] active:bg-white/[0.07] transition-colors text-left border-b border-white/[0.04]">
                    <div className="w-9 h-9 rounded-xl bg-white/[0.06] border border-white/[0.06] flex items-center justify-center shrink-0 text-white/20 text-xs font-black overflow-hidden">
                      {p.image ? <img src={p.image} className="w-full h-full object-cover" /> : <span>{p.name?.[0]?.toUpperCase() || '?'}</span>}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-bold text-[#f2f0e3] truncate">{p.name}</p>
                      <p className="text-[10px] text-white/35 font-medium">{[p.sku, p.ean].filter(Boolean).join(' · ') || 'sem código'}</p>
                    </div>
                    <ChevronRight size={14} className="text-white/20 shrink-0" />
                  </button>
                ))}
              </div>
            )}
            <div className="p-4 pt-2">
              <div className="rounded-2xl border-2 border-dashed border-white/[0.14] p-3 space-y-2">
                <p className="text-[10px] font-black uppercase tracking-wide text-white/35 px-0.5">
                  {resolveMode ? 'Novo produto filho' : 'Novo produto'}
                </p>
                <input
                  value={childName}
                  onChange={e => setChildName(e.target.value)}
                  placeholder="Nome do produto"
                  className="w-full bg-white/[0.06] rounded-xl px-3 py-2.5 text-sm text-[#f2f0e3] placeholder:text-white/25 outline-none font-medium border border-white/[0.07]"
                />
                <input
                  value={childEan}
                  onChange={e => setChildEan(e.target.value)}
                  placeholder="EAN (opcional)"
                  className="w-full bg-white/[0.06] rounded-xl px-3 py-2.5 text-sm text-[#f2f0e3] placeholder:text-white/25 outline-none font-medium border border-white/[0.07]"
                />
                <button
                  onClick={() => onCreateAndLink(childName, childEan)}
                  disabled={creating || !childName.trim()}
                  className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl bg-white/[0.05] text-left active:bg-white/[0.08] transition-colors disabled:opacity-50"
                >
                  <div className="w-8 h-8 rounded-lg bg-white/[0.06] text-white/40 flex items-center justify-center shrink-0">
                    <Plus size={15} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-extrabold text-white/70">{creating ? 'Criando...' : 'Criar e vincular'}</p>
                    <p className="text-[10px] text-white/35 leading-tight mt-0.5">Se o filho ainda não existe no cadastro</p>
                  </div>
                </button>
              </div>
              {linkError && <p className="text-[11px] text-[#f87171] font-medium mt-2 px-1">{linkError}</p>}
            </div>
          </div>
        </>
      ) : (
        <div className="p-4 space-y-3">
          <button
            onClick={onOpenMotherModal}
            className="w-full flex items-center gap-3 px-4 py-3 rounded-2xl border-2 border-dashed border-[#D81E1E]/40 text-left active:bg-white/[0.03] transition-colors"
          >
            <div className="w-9 h-9 rounded-xl bg-[#D81E1E]/[0.14] text-[#f87171] flex items-center justify-center shrink-0">
              <Boxes size={16} />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-xs font-extrabold text-white/70">Definir Produto Mãe</p>
              <p className="text-[10px] text-white/35 leading-tight mt-0.5">Nome, sufixo, EAN e unidades por embalagem</p>
            </div>
          </button>
          <div className="flex items-start gap-2 px-3.5 py-2.5 rounded-xl bg-white/[0.03] border border-dashed border-white/[0.1]">
            <AlertCircle size={13} className="text-white/30 shrink-0 mt-[1px]" />
            <p className="text-[10.5px] font-semibold text-white/40 leading-relaxed">
              Pode ser definido antes ou depois do produto — troque de aba a qualquer momento. Ao salvar, o vínculo do produto filho é finalizado numa etapa dedicada.
            </p>
          </div>
        </div>
      )}
    </motion.div>
  );
}

// ─── main component ───────────────────────────────────────────────────────────

export function MobileNoteView({
  note, products,
  query, setQuery,
  eans, setEans, skus, setSkus, qtys, setQtys,
  itemPrices, setItemPrices, sellPrices, setSellPrices,
  verified, setVerified, reviewTimestamps, setReviewTimestamps, units, multipliers, distribuicao, setDistribuicao,
  distribMode, setDistribMode,
  mode, onModeChange, adjColumns, onAddAdjColumn, onRemoveAdjColumn, onDownload,
  setNote, onDiscrepancyChange, companies = [], onClose, onSave, savingNote, autoSave = null, onRetryAutoSave, onDelete, onVarios,
  onChangeStatus, savingStatus = false, onAddRow,
  eanProblems = [],
  onReportEanProblem,
  eanVariants, setEanVariants,
  extraEans, setExtraEans,
  onUseTranslation, onSaveMeasure, onResetMultiplier,
  loadingUnitIdx = null, savingMeasure = false,
  translationChoiceIdx = null, translationChoiceOptions = [], translationChoiceSelectedId = null,
  onSelectTranslationChoice, onConfirmTranslationChoice, onCancelTranslationChoice,
}: MobileNoteViewProps) {
  const [tab, setTab] = useState<Tab>('itens');
  const [noteEditorTab, setNoteEditorTab] = useState<'produtos' | 'recebimento'>('produtos');
  const [statusConfirm, setStatusConfirm] = useState<NoteStatus | null>(null);
  const [activeIdx, setActiveIdx] = useState(0);
  const [itemFilter, setItemFilter] = useState<'todos' | 'sem_ean' | 'pendentes' | 'faltas' | 'duplicados' | 'sem_preco_venda' | 'sem_unidade'>('todos');
  const [filterPanelOpen, setFilterPanelOpen] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [exitConfirm, setExitConfirm] = useState(false);
  const [distribMenuOpen, setDistribMenuOpen] = useState(false);
  const [adjDialog, setAdjDialog] = useState<{
    kind: 'desconto' | 'acrescimo'; name: string; method: 'geral' | 'individual';
    geralValue: string; geralType: 'pct' | 'fixed';
  } | null>(null);
  const isAdmin = mode === 'admin';
  const [scannerOpen, setScannerOpen] = useState(false);
  const [linkingPanel, setLinkingPanel] = useState(false);
  const [motherModalOpen, setMotherModalOpen] = useState(false);
  const [linkCreating, setLinkCreating] = useState(false);
  const [linkError, setLinkError] = useState('');

  // ─── Editar Produto vinculado — sheet inferior, abre ao tocar no nome em verde ──
  // (necessário pra corrigir EAN/nome errados aplicados ao produto filho, ex.: pelo
  // atalho de criação rápida antes de ter campos editáveis)
  const [productEditOpen, setProductEditOpen] = useState(false);
  const [productEditName, setProductEditName] = useState('');
  const [productEditSku, setProductEditSku] = useState('');
  const [productEditEan, setProductEditEan] = useState('');
  const [productEditSaving, setProductEditSaving] = useState(false);
  const [productEditError, setProductEditError] = useState('');

  // ─── Falta/Sobra (divergência) — sheet inferior, mesmo dado (item.discrepancy) do desktop ──
  const [discrepancySheetOpen, setDiscrepancySheetOpen] = useState(false);
  const [discrepancyTab, setDiscrepancyTab] = useState<'falta' | 'sobra'>('falta');
  const [discrepancyQty, setDiscrepancyQty] = useState('');
  const [discrepancyMissingAll, setDiscrepancyMissingAll] = useState(false);
  const [discrepancyObs, setDiscrepancyObs] = useState('');
  const [discrepancyDisregarded, setDiscrepancyDisregarded] = useState(false);
  const [numpadTarget, setNumpadTarget] = useState<'search' | 'venda' | null>(null);
  const [numpadValue, setNumpadValue] = useState('');
  const [unitMenuOpen, setUnitMenuOpen] = useState(false);
  const [measureFormOpen, setMeasureFormOpen] = useState(false);
  const [measureUnit, setMeasureUnit] = useState('');
  const [measureMult, setMeasureMult] = useState('');
  const detailScrollRef = useRef<HTMLDivElement>(null);
  const eanInputRef = useRef<HTMLInputElement>(null);

  // menu suspenso do botão "+" do EAN (Adicionar variação / Adicionar código)
  const [eanMenuOpen, setEanMenuOpen] = useState(false);
  const [eanMenuPos, setEanMenuPos] = useState({ top: 0, left: 0 });
  const eanMenuBtnRef = useRef<HTMLButtonElement>(null);

  // teclado virtual de texto para os campos de Descrição dos códigos adicionais —
  // fica oculto até o usuário clicar no botão de teclado da linha
  const [descKbdRowIdx, setDescKbdRowIdx] = useState<number | null>(null);
  const [descKbdMode, setDescKbdMode] = useState<'abc' | '123' | '#+='>('abc');
  const [descKbdShift, setDescKbdShift] = useState(true);

  const items = note.items as any[];
  const totalItems = items.length;

  // value helpers
  const ean      = (i: number) => eans[i]       ?? items[i]?.ean           ?? '';
  const sku      = (i: number) => skus[i]       ?? items[i]?.sku           ?? '';
  const qty      = (i: number) => qtys[i]       ?? items[i]?.qty           ?? 0;
  const cost     = (i: number) => { const raw = itemPrices[i] ?? items[i]?.price ?? 0; const mult = multipliers[i] ?? items[i]?.multiplier ?? 1; return raw / (mult || 1); };
  const sell     = (i: number) => sellPrices[i] ?? items[i]?.product_price ?? 0;
  const isVerif  = (i: number) => verified[i]   ?? items[i]?.verified      ?? false;
  const reviewTs = (i: number) => reviewTimestamps[i] ?? items[i]?.review_timestamp ?? null;
  const unit     = (i: number) => units[i]      ?? items[i]?.unit          ?? 'UN';
  const mult     = (i: number) => multipliers[i] ?? items[i]?.multiplier   ?? 1;
  const markup   = (i: number) => { const c = cost(i); const s = sell(i); return c > 0 && s > 0 ? ((s - c) / c * 100).toFixed(1) : null; };

  // Progresso das 3 etapas do controle logístico "OK" (paridade com a tabela desktop):
  // 1) cadastrado (vinculado a produto interno), 2) precificado (preço de venda definido),
  // 3) atualizado (confirmação manual do usuário, é o que `verified`/`review_timestamp` guardam).
  const stageProgress = (i: number) => {
    const stage1 = !!items[i]?.product_id;
    const stage2 = sell(i) > 0;
    const stage3 = isVerif(i);
    return { stage1, stage2, stage3, completed: (stage1 ? 1 : 0) + (stage2 ? 1 : 0) + (stage3 ? 1 : 0) };
  };
  // "Verificado" (progresso agregado) agora exige as 3 etapas completas, não só o check manual.
  const verifiedCount = items.reduce((s, _, i) => s + (stageProgress(i).completed === 3 ? 1 : 0), 0);

  // totals for Resumo tab
  const totalCost  = items.reduce((s, _, i) => s + cost(i) * qty(i), 0);
  const totalRevenue = items.reduce((s, _, i) => s + sell(i) * qty(i), 0);
  const totalMarkup = totalRevenue > 0 && totalCost > 0
    ? ((totalRevenue - totalCost) / totalCost * 100).toFixed(1) : null;

  // EANs (do item ou de suas variantes) que aparecem em mais de um item da nota
  const duplicateEanSet = useMemo(() => {
    const count: Record<string, number> = {};
    items.forEach((_, i) => {
      const variants = eanVariants[i] ?? [];
      const codes = variants.length > 0 ? variants.map(v => v.ean) : [ean(i)];
      codes.forEach(e => { const v = (e || '').trim(); if (v) count[v] = (count[v] ?? 0) + 1; });
    });
    return new Set(Object.entries(count).filter(([, n]) => n > 1).map(([e]) => e));
  }, [items, eans, eanVariants]);

  const itemHasNoEan = (i: number) => {
    const variants = eanVariants[i] ?? [];
    return variants.length > 0 ? variants.every(v => !v.ean?.trim()) : !ean(i).trim();
  };
  const itemHasDupEan = (i: number) => {
    const variants = eanVariants[i] ?? [];
    const codes = variants.length > 0 ? variants.map(v => v.ean) : [ean(i)];
    return codes.some(e => (e || '').trim() && duplicateEanSet.has(e.trim()));
  };
  const itemHasNoSellPrice = (i: number) => sell(i) <= 0;
  const itemHasNoUnit = (i: number) => mult(i) === 1;

  const semEanCount = items.reduce((s, _, i) => s + (itemHasNoEan(i) ? 1 : 0), 0);
  const pendentesCount = items.reduce((s, _, i) => s + (stageProgress(i).completed < 3 ? 1 : 0), 0);
  const duplicadosCount = items.reduce((s, _, i) => s + (itemHasDupEan(i) ? 1 : 0), 0);
  const semPrecoVendaCount = items.reduce((s, _, i) => s + (itemHasNoSellPrice(i) ? 1 : 0), 0);
  const semUnidadeCount = items.reduce((s, _, i) => s + (itemHasNoUnit(i) ? 1 : 0), 0);

  const pendingShortages = countPendingShortages(items);

  const filteredItems = items.map((item, i) => ({ item, i })).filter(({ item, i }) => {
    if (itemFilter === 'sem_ean' && !itemHasNoEan(i)) return false;
    if (itemFilter === 'pendentes' && stageProgress(i).completed === 3) return false;
    if (itemFilter === 'faltas' && !isPendingShortage(item.discrepancy)) return false;
    if (itemFilter === 'duplicados' && !itemHasDupEan(i)) return false;
    if (itemFilter === 'sem_preco_venda' && !itemHasNoSellPrice(i)) return false;
    if (itemFilter === 'sem_unidade' && !itemHasNoUnit(i)) return false;
    if (!query.trim()) return true;
    const q = query.toLowerCase();
    return (item.original_description || item.description || '').toLowerCase().includes(q)
      || (item.supplier_code || '').toLowerCase().includes(q)
      || ean(i).toLowerCase().includes(q)
      || sku(i).toLowerCase().includes(q)
      || (item.name || '').toLowerCase().includes(q);
  });

  const currentVariants: EanVariant[] = eanVariants[activeIdx] ?? [];
  const currentExtraEans: EanCodeEntry[] = extraEans[activeIdx] ?? [];

  // Auto-focus EAN when entering Detalhe or navigating between items
  useEffect(() => {
    if (isAdmin) return;
    if (tab !== 'detalhe') return;
    if ((eanVariants[activeIdx]?.length ?? 0) > 0) return;
    const t = setTimeout(() => eanInputRef.current?.focus(), 150);
    return () => clearTimeout(t);
  }, [tab, activeIdx, isAdmin]);

  function handleNumpadKey(key: string) {
    setNumpadValue(prev => {
      let next: string;
      if (key === '⌫') {
        next = prev.slice(0, -1);
      } else if (key === '.' && prev.includes('.')) {
        return prev;
      } else {
        next = prev + key;
      }
      if (numpadTarget === 'search') {
        setQuery(next);
      } else if (numpadTarget === 'venda') {
        const num = parseFloat(next) || 0;
        setSellPrices(p => { const u = [...p]; u[activeIdx] = num; return u; });
      }
      return next;
    });
  }

  function openNumpad(target: 'search' | 'venda') {
    const initial = target === 'search' ? query : (sell(activeIdx) > 0 ? sell(activeIdx).toFixed(2) : '');
    setNumpadValue(initial);
    setNumpadTarget(target);
  }

  // Fecha o teclado nativo ao pressionar Enter/Concluir — em iOS o teclado
  // "decimal" não exibe tecla de retorno, então isso ajuda sobretudo Android;
  // tocar fora do campo continua fechando normalmente em qualquer aparelho.
  function blurOnEnter(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter') e.currentTarget.blur();
  }

  function updateVariant(variantIdx: number, patch: Partial<EanVariant>) {
    setEanVariants(prev => {
      const u = [...prev];
      const vv = [...(u[activeIdx] ?? [])];
      vv[variantIdx] = { ...vv[variantIdx], ...patch };
      u[activeIdx] = vv;
      return u;
    });
  }

  function addVariant() {
    setEanVariants(prev => {
      const u = [...prev];
      u[activeIdx] = [...(u[activeIdx] ?? []), { desc: '', ean: '', sku: '', qty: 0 }];
      return u;
    });
  }

  function removeVariant(variantIdx: number) {
    setEanVariants(prev => {
      const u = [...prev];
      u[activeIdx] = (u[activeIdx] ?? []).filter((_, j) => j !== variantIdx);
      return u;
    });
  }

  // ─── códigos EAN adicionais (mesmo item, códigos de barras extras) ─────────
  function updateExtraEan(entryIdx: number, patch: Partial<EanCodeEntry>) {
    setExtraEans(prev => {
      const u = [...prev];
      const ee = [...(u[activeIdx] ?? [])];
      ee[entryIdx] = { ...ee[entryIdx], ...patch };
      u[activeIdx] = ee;
      return u;
    });
  }

  function addExtraEan() {
    setExtraEans(prev => {
      const u = [...prev];
      u[activeIdx] = [...(u[activeIdx] ?? []), { ean: '', description: '' }];
      return u;
    });
  }

  function removeExtraEan(entryIdx: number) {
    setExtraEans(prev => {
      const u = [...prev];
      u[activeIdx] = (u[activeIdx] ?? []).filter((_, j) => j !== entryIdx);
      return u;
    });
    setDescKbdRowIdx(prev => {
      if (prev === null || prev === entryIdx) return null;
      return prev > entryIdx ? prev - 1 : prev;
    });
  }

  // ─── menu suspenso do botão "+" (Adicionar variação / Adicionar código) ────
  function openEanMenu() {
    const rect = eanMenuBtnRef.current?.getBoundingClientRect();
    if (rect) {
      const menuWidth = 224;
      const left = Math.max(12, Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 12));
      setEanMenuPos({ top: rect.bottom + 8, left });
    }
    setEanMenuOpen(true);
  }
  function closeEanMenu() {
    setEanMenuOpen(false);
  }
  function toggleEanMenu() {
    if (eanMenuOpen) closeEanMenu(); else openEanMenu();
  }
  function selectEanMenu(which: 'variant' | 'codigo') {
    closeEanMenu();
    if (which === 'variant') addVariant();
    else addExtraEan();
  }

  // ─── teclado virtual de texto (Descrição dos códigos adicionais) ───────────
  function handleDescKey(key: string) {
    if (descKbdRowIdx === null) return;
    const cur = currentExtraEans[descKbdRowIdx]?.description ?? '';
    if (key === '⌫') { updateExtraEan(descKbdRowIdx, { description: cur.slice(0, -1) }); return; }
    if (key === 'SHIFT') { setDescKbdShift(v => !v); return; }
    if (key === 'SPACE') { updateExtraEan(descKbdRowIdx, { description: cur + ' ' }); return; }
    if (key === '↵') { setDescKbdRowIdx(null); return; }
    if (key === '123') { setDescKbdMode('123'); return; }
    if (key === 'ABC') { setDescKbdMode('abc'); return; }
    if (key === '#+=') { setDescKbdMode('#+='); return; }
    const char = descKbdMode === 'abc' ? (descKbdShift ? key.toUpperCase() : key) : key;
    updateExtraEan(descKbdRowIdx, { description: cur + char });
    if (descKbdMode === 'abc' && descKbdShift) setDescKbdShift(false);
  }
  function toggleDescKbd(entryIdx: number) {
    setDescKbdRowIdx(prev => (prev === entryIdx ? null : entryIdx));
    setDescKbdMode('abc');
    setDescKbdShift(true);
  }

  function openDetail(i: number) {
    setActiveIdx(i);
    setLinkingPanel(false);
    setNumpadTarget(null);
    setUnitMenuOpen(false);
    setMeasureFormOpen(false);
    setEanMenuOpen(false);
    setDescKbdRowIdx(null);
    setTab('detalhe');
    setTimeout(() => detailScrollRef.current?.scrollTo({ top: 0 }), 50);
  }

  function handleScan(code: string) {
    setEans(prev => { const u = [...prev]; u[activeIdx] = code; return u; });
    setScannerOpen(false);
  }

  const handleLinkProduct = holdNote(async (product: any) => {
    // Produto Mãe pendente deste item (aba "Produto Mãe") — vincular a um produto JÁ EXISTENTE
    // também precisa gravar a embalagem de vez, senão o rascunho fica órfão (ver mesmo
    // comportamento em confirmNoteItemLink/app/page.tsx).
    const pendingMotherDraft: MotherPackageDraft | null = items[activeIdx]?.mother_draft || null;
    if (pendingMotherDraft) {
      try {
        await saveMotherPackage({ childProductId: product.id, draft: pendingMotherDraft });
      } catch (err: any) {
        setLinkError(err?.message || 'Erro ao salvar Produto Mãe.');
        return;
      }
    }
    // Preço já preenchido na linha: mantém, sem perguntar. Vazio: continua vazio — o preço
    // cadastrado no dicionário só aparece como sugestão (placeholder) no campo de Preço Venda.
    const existing = sellPrices[activeIdx] ?? items[activeIdx]?.product_price ?? 0;
    const sellPrice = existing > 0 ? existing : 0;
    const updatedItems = [...items];
    // Se o Código da linha bate com o EAN de uma embalagem-mãe (caixa/fardo) do produto
    // encontrado, aplica o mesmo fator de conversão (units_per_child) que a importação
    // automática e o vínculo manual no desktop já aplicam — senão a quantidade de caixas
    // ficaria gravada como se fossem unidades avulsas.
    const code = getNoteItemMatchCode(eans[activeIdx] ?? updatedItems[activeIdx]?.ean, updatedItems[activeIdx]?.supplier_code);
    const motherMatch = findMotherPackageByCode(product, code);
    let conversion: any = {};
    if (motherMatch) {
      const mult = Number(motherMatch.unitsPerChild) || 1;
      // Lê o que está AO VIVO na grade (arrays qtys/itemPrices/multipliers, mesmos usados pelos
      // helpers qty()/cost()/mult() acima), não updatedItems[activeIdx].qty/price "cru" — este só
      // é sincronizado de volta ao objeto do item em certos pontos (ex: salvar/aprovar a nota),
      // podendo estar desatualizado (null/0 numa linha em branco, ou valor anterior à edição)
      // enquanto o usuário ainda está digitando Qtd./Preço Custo antes de vincular.
      const liveQty = qtys[activeIdx] ?? updatedItems[activeIdx].qty;
      const livePrice = itemPrices[activeIdx] ?? updatedItems[activeIdx].price;
      const liveMultiplier = multipliers[activeIdx] ?? updatedItems[activeIdx].multiplier;
      const originalQty = updatedItems[activeIdx].original_qty ?? Math.round((liveQty || 0) / (liveMultiplier || 1));
      const originalPrice = updatedItems[activeIdx].original_price ?? (livePrice || 0) * (liveMultiplier || 1);
      conversion = {
        multiplier: mult,
        qty: originalQty * mult,
        original_qty: originalQty,
        // price fica com o valor bruto (preço da caixa, não dividido) — o custo por unidade
        // do produto filho é sempre recalculado como price / multiplier (ver cost() acima e
        // o mesmo comentário em confirmNoteItemLink no desktop). Dividir aqui também dobraria
        // a divisão e o Preço Custo apareceria igual ao valor digitado em Valor Total.
        price: originalPrice,
        original_price: originalPrice,
        mother_package_id: motherMatch.motherPackageId,
        mother_package_name: motherMatch.motherPackageName,
        mother_package_ean: motherMatch.ean,
      };
    }
    updatedItems[activeIdx] = {
      ...updatedItems[activeIdx],
      product_id: product.id,
      name: product.name,
      sku: product.sku || updatedItems[activeIdx].sku,
      ean: product.ean || updatedItems[activeIdx].ean,
      product_price: sellPrice,
      status_translation: motherMatch ? 'Traduzido (Caixa)' : updatedItems[activeIdx].status_translation,
      mother_draft: null,
      ...conversion,
    };
    setNote({ ...note, items: updatedItems });
    setSkus(prev => { const u = [...prev]; u[activeIdx] = product.sku || items[activeIdx]?.sku || ''; return u; });
    setEans(prev => { const u = [...prev]; u[activeIdx] = product.ean || items[activeIdx]?.ean || ''; return u; });
    setSellPrices(prev => { const u = [...prev]; u[activeIdx] = sellPrice; return u; });
    if (motherMatch) {
      setQtys(prev => { const u = [...prev]; u[activeIdx] = conversion.qty; return u; });
      setItemPrices(prev => { const u = [...prev]; u[activeIdx] = conversion.price; return u; });
    }
    setLinkError('');
    setLinkingPanel(false);
  });

  // Cria o produto filho com nome/EAN informados pelo usuário no painel (editáveis, para não
  // colidir com o que foi digitado no rascunho do Produto Mãe) e já vincula ao item da nota.
  const handleCreateAndLink = holdNote(async (nameInput: string, eanInput: string) => {
    const item = items[activeIdx];
    const pendingMotherDraft: MotherPackageDraft | null = item?.mother_draft || null;
    const name = (nameInput || item.original_description || item.description || '').trim().toLowerCase();
    if (!name) {
      setLinkError('Informe o nome do produto para criá-lo.');
      return;
    }
    const eanVal = (eanInput ?? eans[activeIdx] ?? item.ean ?? '').trim();
    const price = sellPrices[activeIdx] ?? item.product_price ?? 0;
    setLinkCreating(true);
    setLinkError('');
    try {
      const { data: created, error } = await supabase.from('products')
        .insert({ name, sku: null, ean: eanVal || null, count: 0, is_low: true, status: 'Fora de Estoque', price: 0, brand: item.brand || null })
        .select('id, name, sku, ean, price').single();
      if (error) throw error;
      if (pendingMotherDraft) {
        await saveMotherPackage({ childProductId: created.id, draft: pendingMotherDraft });
      }
      const updatedItems = [...items];
      updatedItems[activeIdx] = {
        ...updatedItems[activeIdx],
        name: created.name,
        sku: created.sku || updatedItems[activeIdx].sku,
        ean: created.ean || updatedItems[activeIdx].ean,
        product_id: created.id,
        product_price: price,
        status_translation: 'Identificado (SKU/EAN)',
        mother_draft: null,
      };
      setNote({ ...note, items: updatedItems });
      setSkus(prev => { const u = [...prev]; u[activeIdx] = created.sku || ''; return u; });
      setEans(prev => { const u = [...prev]; u[activeIdx] = created.ean || ''; return u; });
      setSellPrices(prev => { const u = [...prev]; u[activeIdx] = price; return u; });
      setLinkingPanel(false);
    } catch (err: any) {
      const msg = err?.message || '';
      setLinkError(msg.includes('ean') ? 'Este EAN já está cadastrado em outro produto.' : (msg || 'Erro ao criar produto.'));
    } finally {
      setLinkCreating(false);
    }
  });

  function openProductEdit() {
    const item = items[activeIdx];
    if (!item?.product_id) return;
    setProductEditName(item.name || '');
    setProductEditSku(item.sku || skus[activeIdx] || '');
    setProductEditEan(item.ean || eans[activeIdx] || '');
    setProductEditError('');
    setProductEditOpen(true);
  }

  // Corrige diretamente o cadastro do produto vinculado (nome/SKU/EAN) — inclusive o EAN
  // gravado errado no filho pelo antigo atalho de criação rápida sem edição.
  const handleSaveProductEdit = holdNote(async () => {
    const item = items[activeIdx];
    if (!item?.product_id) return;
    const name = productEditName.trim();
    if (!name) {
      setProductEditError('Informe o nome do produto.');
      return;
    }
    const skuVal = productEditSku.trim();
    const eanVal = productEditEan.trim();
    setProductEditSaving(true);
    setProductEditError('');
    try {
      const { error } = await supabase.from('products')
        .update({ name, sku: skuVal || null, ean: eanVal || null })
        .eq('id', item.product_id);
      if (error) throw error;
      const updatedItems = [...items];
      updatedItems[activeIdx] = { ...updatedItems[activeIdx], name, sku: skuVal, ean: eanVal };
      setNote({ ...note, items: updatedItems });
      setSkus(prev => { const u = [...prev]; u[activeIdx] = skuVal; return u; });
      setEans(prev => { const u = [...prev]; u[activeIdx] = eanVal; return u; });
      setProductEditOpen(false);
    } catch (err: any) {
      const msg = err?.message || '';
      setProductEditError(msg.includes('ean') ? 'Este EAN já está cadastrado em outro produto.' : (msg || 'Erro ao salvar produto.'));
    } finally {
      setProductEditSaving(false);
    }
  });

  const activeItem = items[activeIdx];

  // Outra pessoa incluiu/excluiu linhas: continua no mesmo item, não na mesma posição.
  const followRef = useRef<{ idx: number; uid: string | undefined }>({ idx: activeIdx, uid: undefined });
  useLayoutEffect(() => {
    const last = followRef.current;
    if (last.idx === activeIdx && last.uid && items[activeIdx]?.uid !== last.uid) {
      const pos = items.findIndex((it: any) => it.uid === last.uid);
      if (pos >= 0) { followRef.current = { idx: pos, uid: last.uid }; setActiveIdx(pos); return; }
    }
    followRef.current = { idx: activeIdx, uid: items[activeIdx]?.uid };
  }, [items, activeIdx]);

  // ─── Produto Mãe pendente / Falta-Sobra — gravados direto no item (item.mother_draft /
  // item.discrepancy), igual ao desktop, então a aprovação da nota (que já lê os dois campos
  // hoje) funciona sem qualquer mudança independente de onde o registro foi feito. ──────────
  const getMotherDraft = (i: number): MotherPackageDraft | null => items[i]?.mother_draft || null;
  const getDiscrepancy = (i: number): DiscrepancyData => (items[i]?.discrepancy as DiscrepancyData) ?? null;

  function saveMotherDraft(i: number, draft: MotherPackageDraft | null) {
    const updated = [...items];
    updated[i] = { ...updated[i], mother_draft: draft };
    setNote({ ...note, items: updated });
  }

  function openDiscrepancySheet() {
    const d = getDiscrepancy(activeIdx);
    setDiscrepancyTab(d?.type ?? 'falta');
    setDiscrepancyQty(d && !d.missingAll ? String(d.qty || '') : '');
    setDiscrepancyMissingAll(d?.type === 'falta' ? !!d.missingAll : false);
    setDiscrepancyObs(d?.obs ?? '');
    setDiscrepancyDisregarded(!!d?.disregarded);
    setDiscrepancySheetOpen(true);
  }

  function handleSaveDiscrepancy() {
    const qtyNum = discrepancyTab === 'falta' && discrepancyMissingAll ? 0 : (parseFloat(discrepancyQty) || 0);
    onDiscrepancyChange(activeIdx, {
      type: discrepancyTab,
      qty: qtyNum,
      missingAll: discrepancyTab === 'falta' && discrepancyMissingAll,
      obs: discrepancyObs.trim(),
      disregarded: discrepancyDisregarded,
    });
    setDiscrepancySheetOpen(false);
  }

  function handleClearDiscrepancy() {
    onDiscrepancyChange(activeIdx, null);
    setDiscrepancySheetOpen(false);
  }

  // ─── avatar / badge helpers ───────────────────────────────────────────────
  function avatarClass(i: number) {
    return stageProgress(i).completed === 3
      ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400'
      : 'bg-white/[0.06] border-white/[0.08] text-white/40';
  }

  // ─── bottom tab bar items ─────────────────────────────────────────────────
  const TABS: { id: Tab; label: string; icon: React.ReactNode }[] = [
    { id: 'itens',   label: 'Itens',   icon: <List size={20} /> },
    { id: 'detalhe', label: 'Detalhe', icon: <FileText size={20} /> },
    { id: 'resumo',  label: 'Resumo',  icon: <CheckCircle2 size={20} /> },
  ];

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 20 }}
      transition={{ duration: 0.22, ease: [0.23, 1, 0.32, 1] }}
      className="fixed inset-0 z-[200] bg-[#0e0e0a] flex flex-col overflow-hidden"
    >
      {/* ── SCANNER ─────────────────────────────────────────────────── */}
      <AnimatePresence>
        {scannerOpen && <BarcodeScanner onScan={handleScan} onClose={() => setScannerOpen(false)} />}
      </AnimatePresence>

      {/* ── NUMPAD ──────────────────────────────────────────────────── */}
      <AnimatePresence>
        {numpadTarget && !isAdmin && (
          <motion.div
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ duration: 0.22, ease: [0.23, 1, 0.32, 1] }}
            className="absolute bottom-0 left-0 right-0 z-30 bg-[#161610] border-t border-white/[0.08] rounded-t-3xl overflow-hidden"
          >
            <div className="flex items-center justify-between px-5 pt-4 pb-2 border-b border-white/[0.05]">
              <div className="flex-1 min-w-0">
                <p className="text-[9px] font-black text-white/30 uppercase tracking-wider mb-0.5">
                  {numpadTarget === 'search' ? 'Buscar' : 'Preço de venda'}
                </p>
                <p className="text-2xl font-black text-[#f2f0e3] font-mono tracking-wider truncate">
                  {numpadValue || (numpadTarget === 'venda' ? '0,00' : '—')}
                </p>
              </div>
              <button
                onClick={() => setNumpadTarget(null)}
                className="ml-4 w-9 h-9 flex items-center justify-center rounded-full bg-white/[0.07] text-white/50 active:bg-white/10 transition-colors shrink-0"
              >
                <X size={16} />
              </button>
            </div>
            <div className="grid grid-cols-3">
              {(['1','2','3','4','5','6','7','8','9','.','0','⌫'] as const).map(key => (
                <button
                  key={key}
                  onPointerDown={e => { e.preventDefault(); handleNumpadKey(key); }}
                  className={cn(
                    'h-14 flex items-center justify-center text-xl font-bold border-b border-r border-white/[0.04] active:bg-white/[0.08] transition-colors select-none',
                    key === '⌫' ? 'text-white/40 text-lg' : 'text-[#f2f0e3]'
                  )}
                >
                  {key}
                </button>
              ))}
            </div>
            <div className="pb-6" />
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── UNIDADE & MEDIDA (sheet) ────────────────────────────────── */}
      <AnimatePresence>
        {unitMenuOpen && (
          <motion.div
            key="unit-menu-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            className="absolute inset-0 z-40 bg-black/60"
            onClick={() => { setUnitMenuOpen(false); setMeasureFormOpen(false); }}
          />
        )}
        {unitMenuOpen && (
          <motion.div
            key="unit-menu-sheet"
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ duration: 0.22, ease: [0.23, 1, 0.32, 1] }}
            className="absolute bottom-0 left-0 right-0 z-50 bg-[#161610] border-t border-white/[0.08] rounded-t-3xl overflow-hidden"
          >
              <div className="flex items-center justify-between px-5 pt-4 pb-3 border-b border-white/[0.05]">
                <div className="flex-1 min-w-0">
                  <p className="text-[9px] font-black text-white/30 uppercase tracking-wider mb-0.5">
                    Unidade &amp; Medida
                  </p>
                  <p className="text-sm font-black text-[#f2f0e3] truncate">
                    {activeItem?.original_description || activeItem?.description || activeItem?.name || `Item ${activeIdx + 1}`}
                  </p>
                  <p className="text-[10px] text-white/35 font-medium mt-0.5">
                    Unidade atual: <span className="font-black text-white/60">{unit(activeIdx)}</span>
                    {mult(activeIdx) !== 1 && <span className="font-black text-amber-400"> ×{mult(activeIdx)}</span>}
                  </p>
                </div>
                <button
                  onClick={() => { setUnitMenuOpen(false); setMeasureFormOpen(false); }}
                  className="ml-4 w-9 h-9 flex items-center justify-center rounded-full bg-white/[0.07] text-white/50 active:bg-white/10 transition-colors shrink-0"
                >
                  <X size={16} />
                </button>
              </div>

              {!measureFormOpen ? (
                <div className="p-4 pb-8 space-y-2">
                  <button
                    onClick={() => {
                      setMeasureUnit(unit(activeIdx));
                      setMeasureMult('');
                      setMeasureFormOpen(true);
                    }}
                    className="w-full flex items-center gap-3 px-4 py-3.5 rounded-2xl bg-white/[0.04] border border-white/[0.07] text-left active:bg-white/[0.08] transition-colors"
                  >
                    <div className="w-9 h-9 rounded-xl bg-[#D81E1E]/10 border border-[#D81E1E]/20 flex items-center justify-center shrink-0">
                      <Ruler size={16} className="text-[#f87171]" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-black text-[#f2f0e3]">Adicionar medida</p>
                      <p className="text-[10px] text-white/35 font-medium">Definir quantas UN equivalem a 1 unidade do fornecedor</p>
                    </div>
                  </button>

                  <button
                    onClick={async () => {
                      await onUseTranslation(activeIdx);
                      setUnitMenuOpen(false);
                    }}
                    disabled={loadingUnitIdx === activeIdx}
                    className="w-full flex items-center gap-3 px-4 py-3.5 rounded-2xl bg-white/[0.04] border border-white/[0.07] text-left active:bg-white/[0.08] transition-colors disabled:opacity-50"
                  >
                    <div className="w-9 h-9 rounded-xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center shrink-0">
                      {loadingUnitIdx === activeIdx
                        ? <span className="w-4 h-4 border-2 border-amber-400/30 border-t-amber-400 rounded-full animate-spin" />
                        : <Zap size={16} className="text-amber-400" />
                      }
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-black text-[#f2f0e3]">Usar tradução</p>
                      <p className="text-[10px] text-white/35 font-medium">Aplicar medida já cadastrada para o produto vinculado</p>
                    </div>
                  </button>

                  <button
                    onClick={() => {
                      onResetMultiplier(activeIdx);
                      setUnitMenuOpen(false);
                    }}
                    className="w-full flex items-center gap-3 px-4 py-3.5 rounded-2xl bg-white/[0.04] border border-white/[0.07] text-left active:bg-white/[0.08] transition-colors"
                  >
                    <div className="w-9 h-9 rounded-xl bg-white/[0.05] border border-white/[0.08] flex items-center justify-center shrink-0">
                      <Pencil size={15} className="text-white/40" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-black text-white/70">Manual</p>
                      <p className="text-[10px] text-white/35 font-medium">Zerar multiplicador (×1) e ajustar valores manualmente</p>
                    </div>
                  </button>
                </div>
              ) : (
                <div className="p-4 pb-8 space-y-3">
                  <p className="text-[11px] text-white/40 font-medium leading-relaxed">
                    Defina quantas unidades internas equivalem a 1 unidade do fornecedor.
                  </p>
                  <div>
                    <label className="text-[9px] font-black text-white/30 uppercase tracking-wider mb-1 block">Unidade do fornecedor</label>
                    <input
                      type="text"
                      value={measureUnit}
                      onChange={e => setMeasureUnit(e.target.value)}
                      placeholder="Ex: CX, PCT, FD..."
                      className="w-full bg-white/[0.04] border border-white/[0.08] rounded-xl px-4 py-3 text-sm font-bold text-[#f2f0e3] focus:outline-none focus:border-[#D81E1E]/60 placeholder:text-white/20"
                    />
                  </div>
                  <div>
                    <label className="text-[9px] font-black text-white/30 uppercase tracking-wider mb-1 block">Multiplicador (qtd. por unidade)</label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={measureMult}
                      onChange={e => setMeasureMult(e.target.value)}
                      placeholder="Ex: 12"
                      className="w-full bg-white/[0.04] border border-white/[0.08] rounded-xl px-4 py-3 text-sm font-bold text-[#f2f0e3] focus:outline-none focus:border-[#D81E1E]/60 placeholder:text-white/20"
                    />
                  </div>
                  <div className="flex gap-2 pt-1">
                    <button
                      onClick={() => setMeasureFormOpen(false)}
                      className="flex-1 py-3 bg-white/[0.05] border border-white/[0.07] rounded-xl text-white/60 text-sm font-bold active:bg-white/10 transition-colors"
                    >
                      Voltar
                    </button>
                    <button
                      onClick={async () => {
                        const ok = await onSaveMeasure(activeIdx, measureUnit, measureMult.replace(',', '.'));
                        if (ok) { setMeasureFormOpen(false); setUnitMenuOpen(false); }
                      }}
                      disabled={savingMeasure}
                      className="flex-1 py-3 bg-[#D81E1E] rounded-xl text-white text-sm font-black active:scale-[0.97] transition-transform disabled:opacity-50"
                    >
                      {savingMeasure ? 'Salvando...' : 'Salvar'}
                    </button>
                  </div>
                </div>
              )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── ESCOLHER TRADUÇÃO (sheet) — quando o produto vinculado tem mais de uma
           conversão cadastrada, "Usar tradução" abre este seletor em vez de aplicar
           a primeira cega. Tocar num card só seleciona; a conversão só é aplicada
           ao confirmar. ─────────────────────────────────────────────────────── */}
      <AnimatePresence>
        {translationChoiceIdx === activeIdx && (
          <motion.div
            key="translation-choice-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            className="absolute inset-0 z-40 bg-black/60"
            onClick={onCancelTranslationChoice}
          />
        )}
        {translationChoiceIdx === activeIdx && (
          <motion.div
            key="translation-choice-sheet"
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ duration: 0.22, ease: [0.23, 1, 0.32, 1] }}
            className="absolute bottom-0 left-0 right-0 z-50 bg-[#1E1E18] border-t border-white/[0.07] rounded-t-3xl overflow-hidden max-h-[88%] flex flex-col"
          >
            <div className="w-9 h-1 rounded-full bg-white/[0.18] mx-auto mt-2.5 mb-0.5 shrink-0" />
            <div className="shrink-0 bg-[#252520] border-b border-white/[0.07] px-4 pt-3.5 pb-4 flex items-start gap-3">
              <div className="w-[38px] h-[38px] rounded-xl bg-[#D81E1E]/[0.13] text-[#D81E1E] flex items-center justify-center shrink-0 mt-0.5">
                <Zap size={17} />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-[9.5px] font-black text-[#FFE500] uppercase tracking-wider mb-0.5">Escolher tradução</p>
                <p className="text-[15px] font-black text-[#f2f0e3] leading-tight mb-1">Mais de uma medida cadastrada</p>
                <p className="inline-block text-[11px] font-bold text-white/75 bg-white/[0.08] rounded-lg px-2 py-1 font-mono truncate max-w-full">
                  "{activeItem?.original_description || activeItem?.description || activeItem?.name || `Item ${activeIdx + 1}`}"
                </p>
              </div>
              <button
                onClick={onCancelTranslationChoice}
                className="w-[30px] h-[30px] flex items-center justify-center rounded-full bg-white/[0.08] text-white/45 active:bg-white/[0.14] transition-colors shrink-0"
              >
                <X size={14} />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto px-4 pt-4 pb-2">
              <p className="text-[11px] text-white/30 font-semibold leading-relaxed mb-3 mx-0.5">
                Este produto tem <span className="text-[#f2f0e3] font-black">{translationChoiceOptions.length} conversões</span> cadastradas.
                Toque para selecionar a que corresponde à embalagem desta nota e confirme abaixo.
              </p>
              {translationChoiceOptions.map(opt => {
                const selected = opt.id === translationChoiceSelectedId;
                const item = activeItem;
                const originalQty = item?.original_qty ?? Math.round((item?.qty ?? 0) / (item?.multiplier || 1));
                const previewQty = Math.round(originalQty * Number(opt.multiplier) * 100) / 100;
                return (
                  <button
                    key={opt.id}
                    onClick={() => onSelectTranslationChoice?.(opt.id)}
                    className={cn(
                      'w-full flex items-center gap-3 px-3.5 py-3 rounded-2xl border-[1.5px] text-left transition-colors mb-2.5 last:mb-0',
                      selected ? 'border-[#D81E1E] bg-[#D81E1E]/[0.06]' : 'border-white/[0.08] bg-[#252520] active:bg-white/[0.05]'
                    )}
                  >
                    <div className={cn(
                      'w-[52px] h-[52px] rounded-2xl flex flex-col items-center justify-center shrink-0',
                      selected ? 'bg-[#D81E1E]/[0.16] text-[#f87171]' : 'bg-white/[0.06] text-[#f2f0e3]'
                    )}>
                      <span className="text-[13px] font-black">{opt.unit_name}</span>
                      <span className="text-[10px] font-extrabold opacity-65 font-mono mt-0.5">×{opt.multiplier}</span>
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-[13px] font-extrabold text-[#f2f0e3]">
                        {opt.unit_name} com {opt.multiplier} unidade{Number(opt.multiplier) === 1 ? '' : 's'}
                      </p>
                      <p className="text-[10px] font-bold text-white/35 mt-1 font-mono">
                        {originalQty} {opt.unit_name} → <span className="text-white/60">{previewQty} UN</span>
                      </p>
                    </div>
                    <div className={cn(
                      'w-[22px] h-[22px] rounded-full border-2 flex items-center justify-center shrink-0 text-[11px] font-black',
                      selected ? 'border-[#D81E1E] bg-[#D81E1E] text-white' : 'border-white/[0.18] text-transparent'
                    )}>
                      {selected && '✓'}
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="shrink-0 flex gap-2.5 px-4 pt-3 pb-7 border-t border-white/[0.06]">
              <button
                onClick={onCancelTranslationChoice}
                className="flex-1 py-3 rounded-2xl bg-white/[0.07] border border-white/[0.1] text-white/50 text-[12.5px] font-black active:bg-white/[0.12] transition-colors"
              >
                Cancelar
              </button>
              <button
                onClick={onConfirmTranslationChoice}
                disabled={!translationChoiceSelectedId}
                className="flex-[1.4] py-3 rounded-2xl bg-[#D81E1E] text-white text-[12.5px] font-black active:scale-[0.98] transition-transform disabled:opacity-40"
              >
                ✓ Confirmar tradução
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── MENU DO BOTÃO "+" DO EAN (Adicionar variação / Adicionar código) ──
           Renderizado no nível raiz (não dentro do card "Identificação", que tem
           overflow-hidden) e posicionado via coordenadas calculadas do botão,
           para não ser cortado pelo card. ────────────────────────────────── */}
      <AnimatePresence>
        {eanMenuOpen && (
          <>
            <div className="fixed inset-0 z-40" onClick={closeEanMenu} />
            <motion.div
              initial={{ opacity: 0, y: -6, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -6, scale: 0.97 }}
              transition={{ duration: 0.13, ease: [0.23, 1, 0.32, 1] }}
              style={{ top: eanMenuPos.top, left: eanMenuPos.left }}
              className="fixed z-50 w-56 bg-[#252520] border border-white/[0.1] rounded-2xl shadow-2xl p-1.5"
            >
              <button
                onClick={() => selectEanMenu('variant')}
                className="w-full flex items-center gap-2.5 px-2.5 py-2.5 rounded-xl text-left active:bg-white/[0.06] transition-colors"
              >
                <span className="w-[30px] h-[30px] rounded-[9px] bg-white/[0.06] text-white/55 flex items-center justify-center shrink-0">
                  <Layers size={15} />
                </span>
                <span className="min-w-0">
                  <span className="block text-xs font-extrabold text-[#f2f0e3]">Adicionar variação</span>
                  <span className="block text-[9.5px] font-semibold text-white/30 mt-0.5">Este item vira mais de um produto</span>
                </span>
              </button>
              <div className="h-px bg-white/[0.06] mx-1.5 my-1" />
              <button
                onClick={() => selectEanMenu('codigo')}
                className="w-full flex items-center gap-2.5 px-2.5 py-2.5 rounded-xl text-left active:bg-white/[0.06] transition-colors"
              >
                <span className="w-[30px] h-[30px] rounded-[9px] bg-[#D81E1E]/[0.13] text-[#f87171] flex items-center justify-center shrink-0">
                  <Hash size={15} />
                </span>
                <span className="min-w-0">
                  <span className="block text-xs font-extrabold text-[#f2f0e3]">Adicionar código</span>
                  <span className="block text-[9.5px] font-semibold text-white/30 mt-0.5">Outro código de barras p/ este item</span>
                </span>
              </button>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* ── TECLADO VIRTUAL DE TEXTO (Descrição do código adicional) ───────
           Oculto até o usuário clicar no botão de teclado da linha. ──────── */}
      <AnimatePresence>
        {descKbdRowIdx !== null && !isAdmin && (
          <motion.div
            key="desc-keyboard"
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ duration: 0.22, ease: [0.23, 1, 0.32, 1] }}
            className="fixed bottom-0 left-0 right-0 z-50 bg-[#161610] border-t border-white/[0.08] select-none"
          >
            <div className="flex items-center justify-between px-4 pt-3 pb-2 border-b border-white/[0.05]">
              <p className="text-[9px] font-black text-white/30 uppercase tracking-wider">
                Descrição — Código {descKbdRowIdx + 1}
              </p>
              <button
                onClick={() => setDescKbdRowIdx(null)}
                className="w-8 h-8 flex items-center justify-center rounded-full bg-white/[0.07] text-white/50 active:bg-white/10 transition-colors shrink-0"
              >
                <X size={14} />
              </button>
            </div>
            <div className="pt-2 pb-2 px-0.5 space-y-[6px]">
              {DESC_KBD[descKbdMode].map((row, ri) => (
                <div key={ri} className={cn(
                  'flex gap-[6px] justify-center',
                  ri === 0 ? 'px-0.5' : ri === 1 ? 'px-3' : 'px-0.5',
                )}>
                  {row.map(key => {
                    const isShiftKey = key === 'SHIFT';
                    const isDelete   = key === '⌫';
                    const isSpace    = key === 'SPACE';
                    const isModeKey  = ['123', 'ABC', '#+='].includes(key);
                    const isReturn   = key === '↵';
                    const isSpecial  = isShiftKey || isDelete || isSpace || isModeKey || isReturn;
                    const displayKey = descKbdMode === 'abc' && !isSpecial
                      ? (descKbdShift ? key.toUpperCase() : key)
                      : key;
                    return (
                      <motion.button
                        key={key + ri}
                        type="button"
                        onPointerDown={e => { e.preventDefault(); handleDescKey(key); }}
                        whileTap={{ scale: isSpecial ? 0.88 : 0.82 }}
                        transition={{ type: 'spring', stiffness: 400, damping: 17 }}
                        className={cn(
                          'h-[43px] rounded-[10px] flex items-center justify-center',
                          isSpace ? 'flex-1 text-sm font-medium' :
                          isModeKey ? 'w-[44px] text-[11px] font-bold' :
                          isReturn ? 'w-[44px] text-base' :
                          (isShiftKey || isDelete) ? 'w-[44px]' : 'flex-1 text-[17px] font-normal',
                          (isShiftKey && descKbdShift)
                            ? 'bg-[#D81E1E] text-white'
                            : isSpecial
                              ? 'bg-white/[0.06] text-white/60'
                              : 'bg-white/[0.09] text-[#f2f0e3]',
                        )}
                      >
                        {isShiftKey
                          ? <span className={cn('text-lg leading-none', descKbdShift ? 'font-black' : 'font-light')}>⇧</span>
                          : isDelete  ? <Delete size={15} />
                          : isSpace   ? 'espaço'
                          : isReturn  ? '↵'
                          : displayKey
                        }
                      </motion.button>
                    );
                  })}
                </div>
              ))}
            </div>
            <div className="pb-6" />
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── TOP BAR ─────────────────────────────────────────────────── */}
      <div className="shrink-0 bg-[#1a1a14] border-b border-white/[0.07] px-4 pt-4 pb-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 min-w-0">
            <button
              onClick={() => setExitConfirm(true)}
              className="w-9 h-9 flex items-center justify-center rounded-full bg-white/[0.06] text-white/60 active:bg-white/10 transition-colors shrink-0"
            >
              <X size={18} />
            </button>
            <div className="min-w-0">
              <p className="text-[15px] font-black text-[#f2f0e3] leading-tight truncate">
                {note.fileName || 'Nota sem nome'}
              </p>
              <p className="text-[10px] text-white/35 font-medium">
                {note.noteNumber && `${note.noteNumber} · `}{totalItems} itens
              </p>
            </div>
          </div>
          {/* situação + progress chip */}
          <div className="flex items-center gap-2 shrink-0 ml-2">
            {(() => {
              const status = getNoteStatus(note);
              const meta = STATUS_META[status];
              return (
                <span className={cn('flex items-center gap-1 px-2 py-1 rounded-full text-[9px] font-black uppercase tracking-wide border', meta.bg, meta.fg, meta.border)}>
                  <StatusIcon status={status} size={10} />
                  {meta.label}
                </span>
              );
            })()}
            <div className="flex items-center gap-1.5">
              <span className="text-emerald-400 font-black text-sm">{verifiedCount}</span>
              <span className="text-white/25 text-xs font-bold">/ {totalItems}</span>
            </div>
          </div>
        </div>
        {/* progress bar */}
        <div className="mt-2.5 h-1 bg-white/[0.06] rounded-full overflow-hidden">
          <motion.div
            className="h-full bg-emerald-500 rounded-full"
            animate={{ width: totalItems > 0 ? `${(verifiedCount / totalItems) * 100}%` : '0%' }}
            transition={{ duration: 0.4, ease: [0.23, 1, 0.32, 1] }}
          />
        </div>
      </div>

      {/* ── ABAS Produtos / Recebimento (só no modo Administrador) ────── */}
      {isAdmin && (
        <div className="shrink-0 flex gap-1 px-3 py-2 bg-[#0e0e0a]">
          <button
            onClick={() => setNoteEditorTab('produtos')}
            className={cn(
              'flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-[11px] font-black uppercase tracking-wide transition-colors',
              noteEditorTab === 'produtos' ? 'bg-[#D81E1E]/12 text-[#f87171] border border-[#D81E1E]/30' : 'bg-white/[0.05] text-white/40 border border-transparent'
            )}
          >
            <FileText size={13} /> Produtos <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-white/10">{totalItems}</span>
          </button>
          <button
            onClick={() => setNoteEditorTab('recebimento')}
            className={cn(
              'flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-[11px] font-black uppercase tracking-wide transition-colors',
              noteEditorTab === 'recebimento' ? 'bg-[#D81E1E]/12 text-[#f87171] border border-[#D81E1E]/30' : 'bg-white/[0.05] text-white/40 border border-transparent'
            )}
          >
            <Calendar size={13} /> Recebimento
          </button>
        </div>
      )}

      {/* ── ABA RECEBIMENTO ─────────────────────────────────────────── */}
      {isAdmin && noteEditorTab === 'recebimento' && (
        <div className="flex-1 overflow-auto px-4 py-4">
          <label className="block text-[9px] font-black uppercase tracking-wider text-white/35 mb-1.5">
            Empresa <span className="text-[#D81E1E]">*</span>
          </label>
          <select
            value={note.companyId || ''}
            onChange={e => setNote({ ...note, companyId: e.target.value || null })}
            className={cn(
              'w-full border rounded-xl px-3.5 py-3 text-[13px] font-bold text-[#f2f0e3] outline-none transition-colors',
              note.companyId ? 'bg-white/[0.05] border-white/[0.10] focus:border-[#D81E1E]/50' : 'bg-[#D81E1E]/[0.10] border-[#D81E1E]/50'
            )}
            style={{ colorScheme: 'dark' }}
          >
            <option value="">Selecionar...</option>
            {companies.map(c => (
              <option key={c.id} value={c.id}>{c.nome_fantasia}</option>
            ))}
          </select>
          {!note.companyId && (
            <p className="text-[10px] font-bold text-[#D81E1E] mt-1.5 flex items-center gap-1.5">
              <AlertTriangle size={10} /> Campo obrigatório
            </p>
          )}
          <div className="mb-5" />

          <label className="block text-[9px] font-black uppercase tracking-wider text-white/35 mb-1.5">Data de recebimento</label>
          <input
            type="date"
            value={note.receivedDate || ''}
            onChange={e => setNote({ ...note, receivedDate: e.target.value || undefined })}
            className="w-full bg-white/[0.05] border border-white/[0.10] rounded-xl px-3.5 py-3 text-[13px] font-bold text-[#f2f0e3] outline-none focus:border-[#D81E1E]/50"
            style={{ colorScheme: 'dark' }}
          />
          <p className="text-[10px] text-white/30 font-medium mt-1.5">Necessária para colocar a nota em "Revisão"</p>

          <p className="text-[10px] font-black uppercase tracking-wider text-white/40 mt-6 mb-2.5">Situação de Entrada</p>
          <div className="grid grid-cols-2 gap-2.5">
            {(Object.keys(STATUS_META) as NoteStatus[]).map(key => {
              const meta = STATUS_META[key];
              const isActive = getNoteStatus(note) === key;
              return (
                <button
                  key={key}
                  onClick={() => setStatusConfirm(key)}
                  className={cn(
                    'relative flex flex-col items-start gap-2 p-3.5 rounded-2xl border-2 text-left transition-colors',
                    isActive ? cn(meta.bg, meta.border) : 'border-white/[0.08] bg-[#1a1a14]'
                  )}
                >
                  {isActive && (
                    <span className={cn('absolute top-2.5 right-2.5 w-4 h-4 rounded-full flex items-center justify-center', meta.fg)} style={{ backgroundColor: 'currentColor' }}>
                      <CheckCircle2 size={10} className="text-[#0e0e0a]" />
                    </span>
                  )}
                  <span className={cn('w-8 h-8 rounded-lg flex items-center justify-center', meta.bg, meta.fg)}>
                    <StatusIcon status={key} size={15} />
                  </span>
                  <span className="text-[11.5px] font-black text-[#f2f0e3] leading-tight">{meta.label}</span>
                  <span className="text-[9.5px] font-medium text-white/32 leading-snug">{meta.desc}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* ── SHEET DE CONFIRMAÇÃO DE SITUAÇÃO ────────────────────────── */}
      <AnimatePresence>
        {statusConfirm && (() => {
          const meta = STATUS_META[statusConfirm];
          const blockedByMissingDate = statusConfirm === 'revisao' && !note.receivedDate;
          const blockedByMissingPrice = statusConfirm === 'aprovada' && note.items.some((item: any, idx: number) => {
            if (!item.product_id) return false;
            // Produto que não veio não precisa de preço, igual ao desktop.
            if (item.discrepancy?.type === 'falta' && item.discrepancy.missingAll) return false;
            const price = sellPrices[idx] ?? item.product_price;
            return !(price > 0);
          });
          return (
            <>
              <motion.div
                key="status-confirm-backdrop"
                initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                transition={{ duration: 0.15 }}
                className="absolute inset-0 z-50 bg-black/60"
                onClick={() => setStatusConfirm(null)}
              />
              <motion.div
                key="status-confirm-sheet"
                initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }}
                transition={{ duration: 0.22, ease: [0.23, 1, 0.32, 1] }}
                className="absolute bottom-0 left-0 right-0 z-50 bg-[#161610] border-t border-white/[0.08] rounded-t-3xl overflow-hidden p-5 pb-8"
              >
                <div className={cn('w-11 h-11 rounded-2xl flex items-center justify-center mb-3', meta.bg, meta.fg)}>
                  <StatusIcon status={statusConfirm} size={20} />
                </div>
                {blockedByMissingDate ? (
                  <>
                    <p className="text-sm font-black text-[#f2f0e3] mb-1.5">Falta a data de recebimento</p>
                    <p className="text-[11px] text-white/40 font-medium leading-relaxed mb-4">
                      Para colocar essa nota em Revisão é preciso preencher a "Data de recebimento" acima.
                    </p>
                    <button
                      onClick={() => setStatusConfirm(null)}
                      className="w-full py-3 bg-white/[0.07] rounded-xl text-white/60 text-sm font-bold"
                    >
                      Entendi
                    </button>
                  </>
                ) : blockedByMissingPrice ? (
                  <>
                    <p className="text-sm font-black text-[#f2f0e3] mb-1.5">Faltam preços de venda</p>
                    <p className="text-[11px] text-white/40 font-medium leading-relaxed mb-4">
                      Existem produtos vinculados nesta nota sem "Preço Venda" preenchido. Preencha o preço de todos os itens vinculados antes de aprovar.
                    </p>
                    <button
                      onClick={() => setStatusConfirm(null)}
                      className="w-full py-3 bg-white/[0.07] rounded-xl text-white/60 text-sm font-bold"
                    >
                      Entendi
                    </button>
                  </>
                ) : (
                  <>
                    <p className="text-sm font-black text-[#f2f0e3] mb-1.5">Mudar situação da nota?</p>
                    <p className="text-[11px] text-white/40 font-medium leading-relaxed mb-4">
                      A nota vai para a situação <span className="text-[#f2f0e3] font-bold">{meta.label}</span>.
                      {statusConfirm === 'aprovada' && ' Essa ação não pode ser desfeita.'}
                    </p>
                    {statusConfirm === 'aprovada' && pendingShortages > 0 && <PendingShortagesWarning count={pendingShortages} />}
                    <button
                      disabled={savingStatus}
                      onClick={async () => { await onChangeStatus(note.id, statusConfirm); setStatusConfirm(null); }}
                      className={cn('w-full py-3.5 rounded-xl text-sm font-black active:scale-[0.97] transition-transform disabled:opacity-50 mb-2', meta.fg)}
                      style={{ backgroundColor: 'currentColor' }}
                    >
                      <span className="text-[#0e0e0a]">{savingStatus ? 'Salvando...' : 'Confirmar'}</span>
                    </button>
                    <button
                      onClick={() => setStatusConfirm(null)}
                      className="w-full py-3 bg-white/[0.06] border border-white/[0.08] rounded-xl text-white/60 text-sm font-bold"
                    >
                      Cancelar
                    </button>
                  </>
                )}
              </motion.div>
            </>
          );
        })()}
      </AnimatePresence>

      {/* ── CONFIRMAÇÃO DE SAÍDA (botão X) ─────────────────────────────
           Vale para os dois modos (Administrador e Estoque). ──────────── */}
      <AnimatePresence>
        {exitConfirm && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            className="absolute inset-0 z-[80] bg-black/60 flex items-center justify-center px-6"
          >
            <motion.div
              initial={{ opacity: 0, y: 12, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 12, scale: 0.97 }}
              transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
              className="w-full bg-[#1c1c16] border border-white/[0.08] rounded-2xl p-5 text-center"
            >
              <div className="w-11 h-11 rounded-full bg-amber-500/12 text-amber-400 flex items-center justify-center mx-auto mb-3">
                <AlertTriangle size={20} />
              </div>
              <p className="text-sm font-black text-[#f2f0e3] mb-1.5">Sair sem salvar?</p>
              <p className="text-[11px] text-white/40 font-medium leading-relaxed mb-4">
                Você tem alterações não salvas nesta nota. Se sair agora, elas podem ser perdidas.
              </p>
              <div className="flex gap-2">
                <button
                  onClick={() => setExitConfirm(false)}
                  className="flex-1 py-3 bg-white/[0.06] border border-white/[0.08] rounded-xl text-white/60 text-sm font-bold active:bg-white/10 transition-colors"
                >
                  Continuar editando
                </button>
                <button
                  onClick={onClose}
                  className="flex-1 py-3 bg-[#D81E1E] rounded-xl text-white text-sm font-black active:scale-[0.97] transition-transform"
                >
                  Sair mesmo assim
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── DESCONTO / ACRÉSCIMO (sheet aberto a partir de Resumo → Edição) ── */}
      <AnimatePresence>
        {adjDialog && (
          <>
            <motion.div
              key="adj-backdrop"
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              transition={{ duration: 0.15 }}
              className="absolute inset-0 z-40 bg-black/60"
              onClick={() => setAdjDialog(null)}
            />
            <motion.div
              key="adj-sheet"
              initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }}
              transition={{ duration: 0.22, ease: [0.23, 1, 0.32, 1] }}
              className="absolute bottom-0 left-0 right-0 z-50 bg-[#161610] border-t border-white/[0.08] rounded-t-3xl overflow-hidden p-5 pb-8"
            >
              {(() => {
                const isDesc = adjDialog.kind === 'desconto';
                return (
                  <>
                    <div className="flex items-center gap-3 mb-1">
                      <div className={cn('w-9 h-9 rounded-xl flex items-center justify-center shrink-0', isDesc ? 'bg-emerald-500/15 text-emerald-400' : 'bg-[#D81E1E]/15 text-[#f87171]')}>
                        {isDesc ? <Minus size={17} /> : <Plus size={17} />}
                      </div>
                      <p className="text-sm font-black text-[#f2f0e3]">{isDesc ? 'Adicionar Desconto' : 'Adicionar Acréscimo'}</p>
                    </div>
                    <p className="text-[11px] text-white/35 font-medium leading-relaxed mt-1.5 mb-4">
                      {isDesc
                        ? 'Reduz o custo unitário dos itens verificados desta nota.'
                        : 'Aumenta o custo unitário dos itens verificados desta nota — ex. frete ou ICMS-ST.'}
                    </p>

                    <div className="flex gap-2 mb-2">
                      {(['geral', 'individual'] as const).map(m => (
                        <button
                          key={m}
                          onClick={() => setAdjDialog(prev => prev ? { ...prev, method: m } : prev)}
                          className={cn(
                            'flex-1 py-2.5 rounded-xl text-xs font-black border transition-colors',
                            adjDialog.method === m ? 'bg-white/[0.1] border-white/[0.22] text-[#f2f0e3]' : 'bg-white/[0.04] border-white/[0.09] text-white/45'
                          )}
                        >
                          {m === 'geral' ? 'Geral' : 'Individual'}
                        </button>
                      ))}
                    </div>
                    <p className="text-[10.5px] text-white/30 font-medium leading-relaxed mb-4">
                      Geral aplica um único valor a todos os itens verificados. Individual libera o valor para editar item a item na aba Itens.
                    </p>

                    <div className="mb-3.5">
                      <span className="text-[9px] font-black text-white/30 uppercase tracking-wider mb-1.5 block">Nome da coluna</span>
                      <input
                        value={adjDialog.name}
                        onChange={e => setAdjDialog(prev => prev ? { ...prev, name: e.target.value } : prev)}
                        placeholder={isDesc ? 'ex: Desconto fornecedor' : 'ex: Frete rateado'}
                        className="w-full bg-white/[0.05] border border-white/[0.09] rounded-xl px-3.5 py-3 text-sm font-bold text-[#f2f0e3] outline-none placeholder:text-white/20 focus:border-[#D81E1E]/60"
                      />
                    </div>

                    {adjDialog.method === 'geral' && (
                      <>
                        <div className="mb-3.5">
                          <span className="text-[9px] font-black text-white/30 uppercase tracking-wider mb-1.5 block">Aplicar como</span>
                          <div className="flex gap-2">
                            {(['pct', 'fixed'] as const).map(t => (
                              <button
                                key={t}
                                onClick={() => setAdjDialog(prev => prev ? { ...prev, geralType: t } : prev)}
                                className={cn(
                                  'flex-1 py-2.5 rounded-xl text-xs font-black border transition-colors',
                                  adjDialog.geralType === t
                                    ? (isDesc ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400' : 'bg-[#D81E1E]/15 border-[#D81E1E]/30 text-[#f87171]')
                                    : 'bg-white/[0.04] border-white/[0.09] text-white/45'
                                )}
                              >
                                {t === 'pct' ? '% Percentual' : 'R$ Valor fixo'}
                              </button>
                            ))}
                          </div>
                        </div>
                        <div className="mb-1.5">
                          <span className="text-[9px] font-black text-white/30 uppercase tracking-wider mb-1.5 block">
                            {isDesc ? 'Valor do desconto' : 'Valor do acréscimo'}
                          </span>
                          <input
                            inputMode="decimal"
                            value={adjDialog.geralValue}
                            onChange={e => setAdjDialog(prev => prev ? { ...prev, geralValue: e.target.value.replace(/[^0-9.,]/g, '') } : prev)}
                            placeholder="0"
                            className="w-full bg-white/[0.05] border border-white/[0.09] rounded-xl px-3.5 py-3 text-sm font-black font-mono text-[#f2f0e3] outline-none placeholder:text-white/20 focus:border-[#D81E1E]/60"
                          />
                        </div>
                      </>
                    )}

                    <div className="flex gap-2 mt-4">
                      <button
                        onClick={() => setAdjDialog(null)}
                        className="flex-1 py-3.5 bg-white/[0.06] border border-white/[0.08] rounded-2xl text-white/55 text-sm font-bold active:bg-white/10 transition-colors"
                      >
                        Cancelar
                      </button>
                      <button
                        disabled={adjDialog.method === 'geral' && (!adjDialog.geralValue || parseFloat(adjDialog.geralValue.replace(',', '.')) <= 0)}
                        onClick={() => {
                          const col: AdjColumn = {
                            id: `${adjDialog.kind}-${Date.now()}`,
                            name: adjDialog.name.trim() || (isDesc ? 'Desconto' : 'Acréscimo'),
                            kind: adjDialog.kind,
                            mode: adjDialog.method,
                            geralValue: adjDialog.method === 'geral' ? (parseFloat(adjDialog.geralValue.replace(',', '.')) || 0) : 0,
                            geralType: adjDialog.geralType,
                            individualType: adjDialog.geralType,
                            items: adjDialog.method === 'individual' ? items.map(() => '') : [],
                          };
                          onAddAdjColumn(col);
                          setAdjDialog(null);
                        }}
                        className={cn(
                          'flex-1 py-3.5 rounded-2xl text-white text-sm font-black active:scale-[0.97] transition-transform disabled:opacity-50',
                          isDesc ? 'bg-emerald-600' : 'bg-[#D81E1E]'
                        )}
                      >
                        {isDesc ? 'Aplicar desconto' : 'Aplicar acréscimo'}
                      </button>
                    </div>
                  </>
                );
              })()}
            </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* ── TAB CONTENT ─────────────────────────────────────────────── */}
      <div className={cn('flex-1 overflow-hidden relative', isAdmin && noteEditorTab === 'recebimento' && 'hidden')}>

        {/* ════ ITENS TAB ════════════════════════════════════════════ */}
        {tab === 'itens' && (
          <div className="flex flex-col h-full">
            {/* search */}
            <div className="shrink-0 px-4 py-2.5 bg-[#141410] border-b border-white/[0.05] relative">
              <div className="flex items-center gap-2">
                <div className="flex-1 flex items-center gap-2 bg-white/[0.06] rounded-xl px-3 py-2 border border-white/[0.06] min-w-0">
                  <Search size={13} className="text-white/25 shrink-0" />
                  <input
                    value={query}
                    onChange={e => setQuery(e.target.value)}
                    onFocus={() => { if (!isAdmin) openNumpad('search'); }}
                    onKeyDown={blurOnEnter}
                    inputMode={isAdmin ? 'search' : 'none'}
                    placeholder="Buscar produto ou código..."
                    className="flex-1 bg-transparent text-sm text-[#f2f0e3] placeholder:text-white/20 outline-none font-medium min-w-0"
                  />
                  {query && <button onClick={() => setQuery('')}><X size={13} className="text-white/30" /></button>}
                </div>
                <button
                  onClick={() => setFilterPanelOpen(v => !v)}
                  className={cn(
                    'relative shrink-0 w-[34px] h-[34px] flex items-center justify-center rounded-xl border transition-colors',
                    itemFilter !== 'todos'
                      ? 'bg-[#D81E1E]/15 border-[#D81E1E]/30 text-[#f87171]'
                      : 'bg-white/[0.06] border-white/[0.06] text-white/40'
                  )}
                >
                  <Filter size={14} />
                  {itemFilter !== 'todos' && (
                    <span className="absolute -top-1 -right-1 w-2 h-2 rounded-full bg-[#D81E1E]" />
                  )}
                </button>
                {isAdmin && getNoteStatus(note) === 'registro' && (
                  <button
                    onClick={onAddRow}
                    title="Adicionar linha"
                    className="shrink-0 w-[34px] h-[34px] flex items-center justify-center rounded-xl border-2 border-dashed border-white/20 text-white/40 active:scale-90 transition-transform"
                  >
                    <Plus size={16} />
                  </button>
                )}
              </div>

              <AnimatePresence>
                {filterPanelOpen && (
                  <>
                    <div className="fixed inset-0 z-40" onClick={() => setFilterPanelOpen(false)} />
                    <motion.div
                      initial={{ opacity: 0, y: -6, scale: 0.98 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: -6, scale: 0.98 }}
                      transition={{ duration: 0.15, ease: [0.23, 1, 0.32, 1] }}
                      className="absolute right-4 top-full mt-1 z-50 w-56 bg-[#1c1c16] border border-white/[0.08] rounded-2xl shadow-2xl overflow-hidden"
                    >
                      {([
                        { id: 'todos', label: 'Todos', count: totalItems },
                        { id: 'sem_ean', label: 'Sem EAN', count: semEanCount },
                        { id: 'pendentes', label: 'Pendentes', count: pendentesCount },
                        { id: 'faltas', label: 'Faltas a revisar', count: pendingShortages },
                        { id: 'duplicados', label: 'EAN duplicado', count: duplicadosCount },
                        { id: 'sem_preco_venda', label: 'Sem preço de venda', count: semPrecoVendaCount },
                        { id: 'sem_unidade', label: 'Sem unidade de medida', count: semUnidadeCount },
                      ] as const).map(opt => (
                        <button
                          key={opt.id}
                          onClick={() => { setItemFilter(opt.id); setFilterPanelOpen(false); }}
                          className={cn(
                            'w-full flex items-center justify-between px-4 py-2.5 text-left border-b border-white/[0.05] last:border-b-0 transition-colors active:bg-white/[0.05]',
                            itemFilter === opt.id ? 'bg-[#D81E1E]/10' : 'bg-transparent'
                          )}
                        >
                          <span className={cn(
                            'text-xs font-bold',
                            itemFilter === opt.id ? 'text-[#f87171]' : 'text-[#f2f0e3]'
                          )}>
                            {opt.label}
                          </span>
                          <span className="text-[10px] font-black text-white/30">{opt.count}</span>
                        </button>
                      ))}
                    </motion.div>
                  </>
                )}
              </AnimatePresence>
            </div>
            {/* list */}
            <div className="flex-1 overflow-y-auto">
              {filteredItems.flatMap(({ item, i }) => {
                const itemVariants: EanVariant[] = eanVariants[i]?.length > 0
                  ? eanVariants[i]
                  : ((item as any).eanVariants as EanVariant[] | undefined) ?? [];
                const hasVariants = itemVariants.length > 0;
                const desc = item.original_description || item.description || item.name || `Item ${i + 1}`;
                const isDup = itemHasDupEan(i);
                const rowDiscrepancy = getDiscrepancy(i);
                const rowMotherPending = !!item?.mother_draft;

                const parentRow = (
                  <button
                    key={i} onClick={() => openDetail(i)}
                    className={cn(
                      'w-full flex items-center gap-3 px-4 py-3 border-b border-white/[0.05] text-left relative transition-colors active:bg-white/[0.05]',
                      hasVariants ? 'bg-[#1a1402] border-l-2 border-l-[#D81E1E]' : 'bg-transparent'
                    )}
                  >
                    {i === activeIdx && !hasVariants && (
                      <div className="absolute left-0 top-0 bottom-0 w-[3px] bg-[#D81E1E] rounded-r" />
                    )}
                    <div className={cn(
                      'w-11 h-11 rounded-full flex items-center justify-center font-black text-sm shrink-0 border',
                      hasVariants
                        ? 'bg-[#2a1e00] border-[#3a2a00] text-[#b8860b]'
                        : avatarClass(i)
                    )}>
                      {item.seq ?? i + 1}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-start justify-between gap-2">
                        <p className={cn(
                          'text-sm font-black truncate leading-tight',
                          rowDiscrepancy?.type === 'falta' && rowDiscrepancy.missingAll ? 'text-white/40 line-through' : 'text-[#f2f0e3]'
                        )}>{desc}</p>
                        {hasVariants ? (
                          <span className="text-[9px] font-black text-[#D81E1E] bg-[#D81E1E]/10 px-1.5 py-0.5 rounded-md shrink-0">
                            {itemVariants.length} var.
                          </span>
                        ) : (
                          <span className="text-xs font-black text-white/50 shrink-0 font-mono">
                            {sell(i) > 0 ? `R$ ${sell(i).toFixed(2)}` : '—'}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center justify-between gap-2 mt-0.5">
                        <p className="text-[10px] text-white/30 font-medium truncate">
                          {hasVariants
                            ? `Cód. ${item.supplier_code || '—'} · ${itemVariants.reduce((s, v) => s + (v.qty || 0), 0)} un total`
                            : [item.supplier_code && `Cód. ${item.supplier_code}`, ean(i) && `EAN ${ean(i)}`, `${unit(i)} × ${qty(i)}`].filter(Boolean).join(' · ')}
                        </p>
                        <span className="flex items-center gap-1 shrink-0">
                          {isDup && (
                            <span title="EAN repetido nesta nota" className="text-[#f87171]">
                              <AlertTriangle size={12} />
                            </span>
                          )}
                          {rowMotherPending && (
                            <span title="Produto Mãe pendente — falta criar o produto" className="text-[#f87171]">
                              <Boxes size={12} />
                            </span>
                          )}
                          {rowDiscrepancy && (
                            <span
                              title={rowDiscrepancy.type === 'falta'
                                ? `${rowDiscrepancy.missingAll ? 'Falta — produto não veio' : `Falta ${rowDiscrepancy.qty}`}, ${isPendingShortage(rowDiscrepancy) ? 'a revisar' : 'confirmada'}`
                                : `Sobra ${rowDiscrepancy.qty} registrada`}
                              className={isPendingShortage(rowDiscrepancy) ? 'text-amber-300' : rowDiscrepancy.type === 'falta' ? 'text-[#f87171]' : 'text-emerald-400'}
                            >
                              {rowDiscrepancy.type === 'falta' ? <ArrowDown size={12} /> : <ArrowUp size={12} />}
                            </span>
                          )}
                          <span className={cn(
                            'text-[9px] font-black px-1.5 py-0.5 rounded-md',
                            stageProgress(i).completed === 3 ? 'bg-emerald-500/10 text-emerald-400'
                              : stageProgress(i).completed === 2 ? 'bg-amber-500/10 text-amber-400'
                              : 'bg-[#D81E1E]/10 text-[#f87171]'
                          )}>
                            {stageProgress(i).completed}/3
                          </span>
                        </span>
                      </div>
                    </div>
                    <ChevronRight size={14} className="text-white/15 shrink-0" />
                  </button>
                );

                if (!hasVariants) return [parentRow];

                const childRows = itemVariants.map((variant, vi) => {
                  const isLast = vi === itemVariants.length - 1;
                  return (
                    <button
                      key={`${i}-v${vi}`}
                      onClick={() => openDetail(i)}
                      className={cn(
                        'w-full flex items-center gap-2 text-left transition-colors active:bg-white/[0.03] bg-[#130f00] border-l-2 border-l-[#3a2a00]',
                        isLast ? 'border-b-2 border-b-[#2a2000]' : 'border-b border-b-[#1e1c14]'
                      )}
                      style={{ paddingTop: 8, paddingBottom: 8, paddingRight: 16 }}
                    >
                      <div className="flex items-center shrink-0" style={{ width: 38, paddingLeft: 6 }}>
                        <svg width="28" height="40" viewBox="0 0 28 40" fill="none" aria-hidden="true">
                          <line x1="14" y1="0" x2="14" y2={isLast ? 20 : 40} stroke="#3a2a00" strokeWidth="1.5" />
                          <line x1="14" y1="20" x2="28" y2="20" stroke="#3a2a00" strokeWidth="1.5" />
                        </svg>
                      </div>
                      <div className="w-7 h-7 rounded-full flex items-center justify-center font-black text-[10px] shrink-0 border bg-[#161200] border-[#2a2000] text-white/30">
                        {(item.seq ?? i + 1)}{String.fromCharCode(97 + vi)}
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-black text-white/60 truncate leading-tight">
                          {desc}{variant.desc && <span className="text-white/30 font-medium"> — {variant.desc}</span>}
                        </p>
                        <p className="text-[10px] text-white/25 font-medium mt-0.5">
                          {[variant.ean && `EAN ${variant.ean}`, `${unit(i)} × ${variant.qty || 0}`].filter(Boolean).join(' · ')}
                        </p>
                      </div>
                      <span className="flex items-center gap-1 shrink-0">
                        {variant.ean?.trim() && duplicateEanSet.has(variant.ean.trim()) && (
                          <span title="EAN repetido nesta nota" className="text-[#f87171]">
                            <AlertTriangle size={11} />
                          </span>
                        )}
                        <span className="text-[9px] font-black px-1.5 py-0.5 rounded-md bg-[#D81E1E]/10 text-[#f87171]">
                          Pendente
                        </span>
                      </span>
                    </button>
                  );
                });

                return [parentRow, ...childRows];
              })}
              {filteredItems.length === 0 && (
                <div className="flex flex-col items-center justify-center py-20 text-white/15">
                  <Search size={36} className="mb-3 opacity-30" />
                  <p className="text-xs font-bold">Nenhum item encontrado</p>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ════ DETALHE TAB ══════════════════════════════════════════ */}
        {tab === 'detalhe' && activeItem && (
          <div className="flex flex-col h-full relative">
            {/* item navigator */}
            <div className="shrink-0 bg-[#141410] border-b border-white/[0.05] px-4 py-2 flex items-center gap-2">
              <button
                disabled={activeIdx === 0}
                onClick={() => openDetail(activeIdx - 1)}
                className="w-8 h-8 flex items-center justify-center rounded-lg bg-white/[0.06] text-white/50 disabled:opacity-25 active:bg-white/10 transition-colors"
              >
                <ArrowLeft size={15} />
              </button>
              <div className="flex-1 text-center">
                <p className="text-[10px] font-black text-white/40">
                  Item <span className="text-[#f2f0e3]">{activeIdx + 1}</span> de {totalItems}
                </p>
              </div>
              <button
                disabled={activeIdx === totalItems - 1}
                onClick={() => openDetail(activeIdx + 1)}
                className="w-8 h-8 flex items-center justify-center rounded-lg bg-white/[0.06] text-white/50 disabled:opacity-25 active:bg-white/10 transition-colors"
              >
                <ArrowRight size={15} />
              </button>
            </div>

            {(() => {
              // no modo Administrador os títulos de campo ganham uma moldura
              // (paridade visual com o mockup aprovado); no Estoque seguem como texto simples
              const fieldLabelCls = isAdmin
                ? 'inline-flex items-center justify-center min-w-[54px] px-2 py-1 rounded-lg border border-white/10 bg-white/[0.045] text-[9px] font-black uppercase tracking-wide text-white/50 shrink-0'
                : 'text-[10px] font-black text-white/40 w-10 shrink-0';
              const adjLabelCls = 'inline-flex items-center justify-center min-w-[54px] px-2 py-1 rounded-lg border text-[9px] font-black uppercase tracking-wide shrink-0';

              const identificacaoSection = (
                <>
                  <SectionLabel>Identificação</SectionLabel>
                  <div className="mx-4 mb-3 bg-[#1c1c16] rounded-2xl border border-white/[0.07] overflow-hidden">
                    {/* EAN row */}
                    <div className="flex items-center gap-3 px-4 py-3 border-b border-white/[0.05]">
                      <span className={fieldLabelCls}>EAN</span>
                      {currentVariants.length > 0 ? (
                        <span className="flex-1 text-sm font-bold text-white/20 italic">— (com variações)</span>
                      ) : (
                        <input
                          ref={eanInputRef}
                          value={ean(activeIdx)}
                          onChange={e => setEans(prev => { const u = [...prev]; u[activeIdx] = e.target.value; return u; })}
                          onKeyDown={blurOnEnter}
                          placeholder="—"
                          className="flex-1 bg-transparent text-sm font-bold text-[#f2f0e3] outline-none placeholder:text-white/15"
                        />
                      )}
                      <button
                        ref={eanMenuBtnRef}
                        onClick={toggleEanMenu}
                        className="relative w-10 h-10 rounded-xl bg-[#D81E1E] flex items-center justify-center text-white shrink-0 shadow-lg shadow-[#D81E1E]/30 active:scale-95 transition-transform"
                      >
                        <Plus size={18} className={cn('transition-transform duration-150', eanMenuOpen && 'rotate-45')} />
                        {currentExtraEans.filter(e => e.ean.trim()).length > 0 && (
                          <span className="absolute -top-1.5 -right-1.5 w-4 h-4 bg-[#f2f0e3] text-[#1A1A0E] text-[9px] font-black rounded-full flex items-center justify-center border-2 border-[#1c1c16]">
                            {currentExtraEans.filter(e => e.ean.trim()).length}
                          </span>
                        )}
                      </button>
                    </div>
                    {currentVariants.length === 0 && ean(activeIdx).trim() && duplicateEanSet.has(ean(activeIdx).trim()) && (
                      <p className="px-4 pb-2 -mt-1 text-[10px] text-[#f87171] font-medium">EAN repetido nesta nota</p>
                    )}

                    {/* Códigos EAN adicionais — outros códigos de barras para este mesmo item */}
                    {currentExtraEans.length > 0 && (
                      <div className="border-b border-white/[0.05] bg-[#D81E1E]/[0.03] px-4 py-3 space-y-2">
                        <span className="text-[9px] font-black text-white/30 uppercase tracking-wider block">
                          Códigos adicionais
                        </span>
                        {currentExtraEans.map((entry, ei) => (
                          <div key={ei} className="bg-[#1c1c16] border border-white/[0.06] rounded-xl p-2.5 flex gap-2 items-start">
                            <div className="flex-1 min-w-0 flex flex-col gap-1.5">
                              <input
                                value={entry.ean}
                                onChange={e => updateExtraEan(ei, { ean: e.target.value })}
                                placeholder="Código EAN"
                                className="w-full bg-white/[0.04] border border-white/[0.07] rounded-lg px-2.5 py-1.5 text-xs font-bold font-mono text-[#f2f0e3] outline-none placeholder:text-white/15 focus:border-[#D81E1E]/60"
                              />
                              <div className="flex items-center gap-1.5">
                                <input
                                  inputMode={!isAdmin && descKbdRowIdx === ei ? 'none' : undefined}
                                  value={entry.description}
                                  onChange={e => updateExtraEan(ei, { description: e.target.value })}
                                  placeholder="Descrição (ex: caixa fechada)"
                                  className="flex-1 min-w-0 bg-white/[0.04] border border-white/[0.07] rounded-lg px-2.5 py-1.5 text-xs font-semibold text-[#f2f0e3] outline-none placeholder:text-white/15 focus:border-[#D81E1E]/60"
                                />
                                {!isAdmin && (
                                  <button
                                    type="button"
                                    onClick={() => toggleDescKbd(ei)}
                                    title="Teclado de texto"
                                    className={cn(
                                      'w-7 h-7 rounded-lg flex items-center justify-center shrink-0 transition-colors',
                                      descKbdRowIdx === ei
                                        ? 'bg-[#D81E1E] text-white'
                                        : 'bg-white/[0.05] text-white/30 active:bg-white/10'
                                    )}
                                  >
                                    <Keyboard size={13} />
                                  </button>
                                )}
                              </div>
                            </div>
                            <button
                              onClick={() => removeExtraEan(ei)}
                              title="Remover código"
                              className="w-7 h-7 shrink-0 rounded-lg bg-[#D81E1E]/10 text-[#f87171] flex items-center justify-center active:bg-[#D81E1E]/20 transition-colors mt-0.5"
                            >
                              <X size={13} />
                            </button>
                          </div>
                        ))}
                        <button
                          onClick={addExtraEan}
                          className="w-full flex items-center justify-center gap-1.5 py-2 border-2 border-dashed border-white/[0.12] text-white/35 rounded-xl active:border-[#D81E1E]/40 active:text-[#f87171] transition-colors text-[11px] font-bold"
                        >
                          <Plus size={12} />Adicionar código
                        </button>
                      </div>
                    )}

                    {/* Variant blocks */}
                    {currentVariants.map((variant, vi) => {
                      const totalVariantQty = currentVariants.reduce((s, v) => s + (v.qty || 0), 0);
                      const parentTotal = cost(activeIdx) * qty(activeIdx);
                      const childUnitCost = totalVariantQty > 0 && variant.qty > 0
                        ? (parentTotal / totalVariantQty)
                        : 0;
                      return (
                        <div key={vi} className="border-b border-white/[0.05]">
                          <div className="flex items-center gap-2 px-4 pt-2 pb-1">
                            <span className="w-5 h-5 bg-[#D81E1E] rounded-md flex items-center justify-center text-white text-[10px] font-black shrink-0">
                              {vi + 1}
                            </span>
                            <span className="text-[9px] font-black text-white/30 uppercase tracking-wider">Variação {vi + 1}</span>
                            <button
                              onClick={() => removeVariant(vi)}
                              className="ml-auto w-5 h-5 bg-white/[0.06] rounded-md flex items-center justify-center text-white/30 active:bg-white/10 transition-colors"
                            >
                              <X size={11} />
                            </button>
                          </div>
                          <div className="px-4 pb-1">
                            <span className="text-[9px] font-black text-white/25 uppercase tracking-wider">Desc.</span>
                            <input
                              value={variant.desc}
                              onChange={e => updateVariant(vi, { desc: e.target.value })}
                              placeholder="ex: azul 42"
                              className="w-full bg-transparent text-sm font-bold text-[#f2f0e3] outline-none placeholder:text-white/15 pb-1"
                            />
                          </div>
                          <div className="grid grid-cols-2 border-t border-white/[0.04]">
                            <div className="px-4 py-2 border-r border-white/[0.04]">
                              <span className="text-[9px] font-black text-white/25 uppercase tracking-wider block">EAN</span>
                              <input
                                value={variant.ean}
                                onChange={e => updateVariant(vi, { ean: e.target.value })}
                                placeholder="0000000000000"
                                className="w-full bg-transparent text-xs font-bold text-[#f2f0e3] outline-none placeholder:text-white/15 font-mono"
                              />
                              {variant.ean?.trim() && duplicateEanSet.has(variant.ean.trim()) && (
                                <p className="text-[9px] text-[#f87171] font-medium mt-0.5">Repetido nesta nota</p>
                              )}
                            </div>
                            <div className="px-4 py-2">
                              <span className="text-[9px] font-black text-white/25 uppercase tracking-wider block">SKU</span>
                              <input
                                value={variant.sku}
                                onChange={e => updateVariant(vi, { sku: e.target.value })}
                                placeholder="SKU-001"
                                className="w-full bg-transparent text-xs font-bold text-[#f2f0e3] outline-none placeholder:text-white/15"
                              />
                            </div>
                          </div>
                          <div className="grid grid-cols-2 border-t border-white/[0.04]">
                            <div className="px-4 py-2 border-r border-white/[0.04]">
                              <span className="text-[9px] font-black text-white/25 uppercase tracking-wider block">QTDE</span>
                              <input
                                type="number"
                                value={variant.qty || ''}
                                onChange={e => updateVariant(vi, { qty: parseFloat(e.target.value) || 0 })}
                                onWheel={blockWheelChange}
                                placeholder="0"
                                min="0"
                                className="w-full bg-transparent text-sm font-black text-[#f2f0e3] outline-none placeholder:text-white/15 [appearance:textfield] [&::-webkit-inner-spin-button]:hidden"
                              />
                            </div>
                            <div className="px-4 py-2">
                              <span className="text-[9px] font-black text-white/25 uppercase tracking-wider block">Custo unit.</span>
                              <span className="text-xs font-bold font-mono text-white/40">
                                {childUnitCost > 0 ? `R$ ${childUnitCost.toFixed(4)}` : '—'}
                              </span>
                            </div>
                          </div>
                        </div>
                      );
                    })}

                    {/* Add more variants */}
                    {currentVariants.length > 0 && (
                      <button
                        onClick={addVariant}
                        className="w-full flex items-center justify-center gap-2 py-2.5 border-b border-white/[0.05] text-[#D81E1E] text-xs font-black active:bg-white/[0.03] transition-colors"
                      >
                        <Plus size={13} /> Adicionar variação
                      </button>
                    )}

                    {/* SKU row */}
                    <div className="flex items-center gap-3 px-4 py-3">
                      <span className={fieldLabelCls}>SKU</span>
                      <input
                        value={sku(activeIdx)}
                        onChange={e => setSkus(prev => { const u = [...prev]; u[activeIdx] = e.target.value; return u; })}
                        onKeyDown={blurOnEnter}
                        placeholder="—"
                        className="flex-1 bg-transparent text-sm font-bold text-[#f2f0e3] outline-none placeholder:text-white/15"
                      />
                    </div>
                  </div>
                </>
              );

              const rateioSection = currentVariants.length > 0 ? (() => {
                const totalVariantQty = currentVariants.reduce((s, v) => s + (v.qty || 0), 0);
                const parentTotal = cost(activeIdx) * qty(activeIdx);
                const qtyMismatch = totalVariantQty !== qty(activeIdx);
                return (
                  <div className="mx-4 mb-3 bg-[#141410] rounded-2xl border border-white/[0.05] p-3">
                    <p className="text-[9px] font-black text-white/25 uppercase tracking-wider mb-2">
                      Rateio de custo — total R$ {parentTotal.toFixed(2)}
                    </p>
                    {currentVariants.map((v, vi) => {
                      const childTotal = totalVariantQty > 0 ? parentTotal * (v.qty || 0) / totalVariantQty : 0;
                      return (
                        <div key={vi} className="flex items-center justify-between py-1">
                          <span className="text-xs text-white/40">{v.desc || `Variação ${vi + 1}`} ({v.qty || 0} un)</span>
                          <span className="text-xs font-bold text-white/60 font-mono">R$ {childTotal.toFixed(2)}</span>
                        </div>
                      );
                    })}
                    <div className="flex items-center justify-between pt-2 border-t border-white/[0.05] mt-1">
                      <span className="text-[10px] font-black text-white/40">Total gerado</span>
                      <span className="text-sm font-black text-white/80 font-mono">R$ {parentTotal.toFixed(2)}</span>
                    </div>
                    {qtyMismatch && (
                      <div className="mt-2 bg-amber-500/10 border border-amber-500/20 rounded-xl px-3 py-1.5">
                        <p className="text-[10px] font-black text-amber-400">
                          Qtde total ({totalVariantQty}) ≠ qtde da nota ({qty(activeIdx)})
                        </p>
                      </div>
                    )}
                  </div>
                );
              })() : null;

              const identificacaoInternaSection = (
                <>
                  <SectionLabel>Identificação Interna</SectionLabel>
                  <div className="mx-4 mb-3 bg-[#1c1c16] rounded-2xl border border-white/[0.07] p-4">
                    {!!activeItem.product_id && activeItem.name ? (
                      <div className="flex items-center justify-between gap-3">
                        <button
                          onClick={openProductEdit}
                          className="flex items-center gap-2 min-w-0 text-left"
                        >
                          <CheckCircle2 size={14} className="text-emerald-400 shrink-0" />
                          <p className="text-sm font-bold text-emerald-400 truncate">{activeItem.name}</p>
                        </button>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            onClick={openProductEdit}
                            className="text-[10px] font-black text-white/35 border border-white/[0.07] px-2.5 py-1.5 rounded-lg hover:bg-white/[0.04] transition-colors"
                          >
                            Editar
                          </button>
                          <button
                            onClick={() => setLinkingPanel(true)}
                            className="text-[10px] font-black text-white/35 border border-white/[0.07] px-2.5 py-1.5 rounded-lg hover:bg-white/[0.04] transition-colors"
                          >
                            Alterar
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div>
                        <p className="text-xs text-white/30 font-medium mb-3">Não vinculado</p>
                        <div className="flex gap-2">
                          <button
                            onClick={() => setLinkingPanel(true)}
                            className="flex-1 flex items-center justify-center gap-2 py-2.5 bg-[#D81E1E]/10 border border-[#D81E1E]/20 rounded-xl text-[#f87171] text-xs font-black active:scale-[0.97] transition-transform"
                          >
                            <LinkIcon size={13} /> Vincular
                          </button>
                          <button
                            onClick={() => onVarios(activeIdx)}
                            className="flex-1 flex items-center justify-center gap-2 py-2.5 bg-white/[0.04] border border-white/[0.07] rounded-xl text-white/40 text-xs font-black active:scale-[0.97] transition-transform"
                          >
                            <Layers size={13} /> Vários
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </>
              );

              const activeDiscrepancy = getDiscrepancy(activeIdx);
              const divergenciaSection = (
                <>
                  <SectionLabel>Divergência</SectionLabel>
                  <div className="mx-4 mb-3 bg-[#1c1c16] rounded-2xl border border-white/[0.07] p-4">
                    {activeDiscrepancy ? (<>
                      <div className="flex items-center justify-between gap-3">
                        <span className={cn(
                          'inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-black',
                          isPendingShortage(activeDiscrepancy) ? 'bg-amber-400/[0.14] text-amber-300' : activeDiscrepancy.type === 'falta' ? 'bg-[#D81E1E]/10 text-[#f87171]' : 'bg-emerald-500/10 text-emerald-400'
                        )}>
                          {activeDiscrepancy.type === 'falta' ? <ArrowDown size={13} /> : <ArrowUp size={13} />}
                          {activeDiscrepancy.type === 'falta'
                            ? (activeDiscrepancy.missingAll ? 'Falta — não veio' : `Falta ${activeDiscrepancy.qty}`)
                            : `Sobra ${activeDiscrepancy.qty}`}
                          {activeDiscrepancy.type === 'falta' && (isPendingShortage(activeDiscrepancy) ? ' · a revisar' : ' · confirmada')}
                        </span>
                        <button
                          onClick={openDiscrepancySheet}
                          className="text-[10px] font-black text-white/35 border border-white/[0.07] px-2.5 py-1.5 rounded-lg hover:bg-white/[0.04] transition-colors shrink-0"
                        >
                          Editar
                        </button>
                      </div>
                      {activeDiscrepancy.type === 'falta' && (
                        <div className="flex gap-2 mt-3">
                          <button
                            onClick={() => onDiscrepancyChange(activeIdx, null)}
                            className="flex-1 py-2.5 rounded-xl text-xs font-black bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 active:scale-[0.97] transition-transform"
                          >
                            Item encontrado
                          </button>
                          {isPendingShortage(activeDiscrepancy) && (
                            <button
                              onClick={() => onDiscrepancyChange(activeIdx, { ...activeDiscrepancy, disregarded: true })}
                              className="flex-1 py-2.5 rounded-xl text-xs font-black bg-[#D81E1E]/15 border border-[#D81E1E]/30 text-[#f87171] active:scale-[0.97] transition-transform"
                            >
                              Confirmar falta
                            </button>
                          )}
                        </div>
                      )}
                    </>) : (
                      <button onClick={openDiscrepancySheet} className="w-full flex items-center gap-3 text-left">
                        <div className="w-9 h-9 rounded-xl bg-[#D81E1E]/10 border border-[#D81E1E]/20 flex items-center justify-center shrink-0 text-[#f87171]">
                          <AlertTriangle size={16} />
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-xs font-extrabold text-white/70">Registrar Falta/Sobra</p>
                          <p className="text-[10px] text-white/35 leading-tight mt-0.5">Item veio a menos, a mais ou não veio</p>
                        </div>
                      </button>
                    )}
                  </div>
                </>
              );

              const { disc: activeDisc, sur: activeSur } = calcAdjTotals(cost(activeIdx), qty(activeIdx), activeIdx, adjColumns);
              const activeTotal = (cost(activeIdx) - activeDisc + activeSur) * qty(activeIdx);

              const precosQuantidadeSection = (
                <>
                  <SectionLabel>Preços &amp; Quantidade</SectionLabel>
                  <div className="mx-4 mb-4 bg-[#1c1c16] rounded-2xl border border-white/[0.07] overflow-hidden">
                    {/* qty */}
                    <div className="flex items-center gap-3 px-4 py-3 border-b border-white/[0.05]">
                      <span className={fieldLabelCls}>Qtd.</span>
                      <div className="flex items-center gap-3 flex-1">
                        <button
                          onClick={() => setQtys(prev => { const u = [...prev]; u[activeIdx] = Math.max(0, (u[activeIdx] ?? qty(activeIdx)) - 1); return u; })}
                          className="w-8 h-8 rounded-lg bg-white/[0.06] border border-white/[0.07] flex items-center justify-center text-white/60 active:bg-white/10 transition-colors"
                        >
                          <Minus size={14} />
                        </button>
                        <input
                          type="number"
                          value={qty(activeIdx)}
                          onChange={e => setQtys(prev => { const u = [...prev]; u[activeIdx] = parseFloat(e.target.value) || 0; return u; })}
                          onKeyDown={blurOnEnter}
                          onWheel={blockWheelChange}
                          className="w-16 text-center bg-transparent text-base font-black text-[#f2f0e3] outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:hidden"
                        />
                        <button
                          onClick={() => setQtys(prev => { const u = [...prev]; u[activeIdx] = (u[activeIdx] ?? qty(activeIdx)) + 1; return u; })}
                          className="w-8 h-8 rounded-lg bg-white/[0.06] border border-white/[0.07] flex items-center justify-center text-white/60 active:bg-white/10 transition-colors"
                        >
                          <Plus size={14} />
                        </button>
                        <button
                          onClick={() => { setUnitMenuOpen(true); setMeasureFormOpen(false); }}
                          className="ml-auto flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/[0.06] border border-white/[0.07] text-xs font-black text-white/60 active:bg-white/10 transition-colors shrink-0"
                        >
                          <Ruler size={11} className="text-white/30" />
                          {unit(activeIdx)}
                          {mult(activeIdx) !== 1 && (
                            <span className="text-[9px] font-black text-amber-400">×{mult(activeIdx)}</span>
                          )}
                          <ChevronRight size={11} className="rotate-90 text-white/30" />
                        </button>
                      </div>
                    </div>
                    {/* custo (readonly) */}
                    <div className="flex items-center gap-3 px-4 py-3 border-b border-white/[0.05]">
                      <span className={fieldLabelCls}>Custo</span>
                      <span className="text-[10px] font-bold text-white/30">R$</span>
                      <span className="text-base font-black text-[#f2f0e3] font-mono">{cost(activeIdx).toFixed(4)}</span>
                    </div>
                    {/* venda — se o item está vinculado a um produto do dicionário e o campo está vazio,
                        o preço já cadastrado aparece só como sugestão (placeholder), sem preencher de verdade. */}
                    {(() => {
                      const linkedProduct = activeItem.product_id ? products.find((p: any) => p.id === activeItem.product_id) : null;
                      const suggestedPrice = linkedProduct && linkedProduct.price > 0 ? linkedProduct.price : null;
                      const suggestedPlaceholder = suggestedPrice ? suggestedPrice.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '0,00';
                      return (
                    <div className="flex items-center gap-3 px-4 py-3 border-b border-white/[0.05] bg-white/[0.02]">
                      <span className={fieldLabelCls}>Venda</span>
                      <span className="text-[10px] font-bold text-white/30">R$</span>
                      {isAdmin ? (
                        <input
                          inputMode="decimal"
                          value={sell(activeIdx) > 0 ? sell(activeIdx).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : ''}
                          onChange={e => {
                            const digits = e.target.value.replace(/\D/g, '');
                            const cents = digits ? parseInt(digits, 10) : 0;
                            setSellPrices(prev => { const u = [...prev]; u[activeIdx] = cents / 100; return u; });
                          }}
                          onKeyDown={blurOnEnter}
                          placeholder={suggestedPlaceholder}
                          className="w-[104px] shrink-0 bg-transparent text-base font-black text-[#f2f0e3] placeholder:font-normal placeholder:text-white/25 outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:hidden"
                        />
                      ) : (
                        <input
                          inputMode="none"
                          value={numpadTarget === 'venda' ? numpadValue : (sell(activeIdx) > 0 ? sell(activeIdx).toFixed(2) : '')}
                          onFocus={() => openNumpad('venda')}
                          onChange={() => {}}
                          placeholder={suggestedPlaceholder}
                          className="w-[104px] shrink-0 bg-transparent text-base font-black text-[#f2f0e3] placeholder:font-normal placeholder:text-white/25 outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:hidden"
                        />
                      )}
                      {markup(activeIdx) !== null && (
                        <span className={cn(
                          'text-[10px] font-black px-2 py-1 rounded-lg shrink-0',
                          Number(markup(activeIdx)) >= 0 ? 'bg-emerald-500/10 text-emerald-400' : 'bg-red-500/10 text-red-400'
                        )}>
                          {Number(markup(activeIdx)) >= 0 ? '+' : ''}{markup(activeIdx)}%
                        </span>
                      )}
                    </div>
                      );
                    })()}
                    {/* colunas de Desconto/Acréscimo criadas na aba Resumo */}
                    {adjColumns.map(col => {
                      const amt = calcAdjColAmount(col, cost(activeIdx), qty(activeIdx), activeIdx);
                      const isDesc = col.kind === 'desconto';
                      return (
                        <div key={col.id} className="flex items-center gap-3 px-4 py-3 border-b border-white/[0.05]">
                          <span className={cn(
                            adjLabelCls,
                            isDesc ? 'border-emerald-500/35 bg-emerald-500/[0.08] text-emerald-400' : 'border-[#D81E1E]/35 bg-[#D81E1E]/[0.08] text-[#f87171]'
                          )}>
                            {isDesc ? 'Desc.' : 'Acrésc.'}
                          </span>
                          <span className="flex-1 text-sm font-bold text-[#f2f0e3] truncate">{col.name}</span>
                          <span className={cn(
                            'text-xs font-black font-mono px-2 py-1 rounded-lg shrink-0',
                            isDesc ? 'bg-emerald-500/10 text-emerald-400' : 'bg-[#D81E1E]/10 text-[#f87171]'
                          )}>
                            {isDesc ? '−' : '+'}R$ {amt.toFixed(2)}
                          </span>
                        </div>
                      );
                    })}
                    {/* total */}
                    <div className={cn('flex items-center gap-3 px-4 py-3', isAdmin && 'border-b border-white/[0.05]')}>
                      <span className={fieldLabelCls}>Total</span>
                      <span className="text-sm font-black text-white/50 font-mono">
                        R$ {activeTotal.toFixed(2)}
                      </span>
                    </div>
                    {/* distribuição — só no modo Administrador */}
                    {isAdmin && (
                      <div className="flex items-center gap-3 px-4 py-3">
                        <span className={fieldLabelCls}>Distrib.</span>
                        <div className="ml-auto flex items-center gap-2 relative">
                          <input
                            type="text"
                            inputMode="numeric"
                            value={distribuicao[activeIdx] ?? ''}
                            onChange={e => {
                              const val = e.target.value.replace(/[^0-9]/g, '');
                              setDistribuicao(prev => { const u = [...prev]; u[activeIdx] = val; return u; });
                              setDistribMode(prev => { const u = [...prev]; u[activeIdx] = ''; return u; });
                            }}
                            onKeyDown={blurOnEnter}
                            placeholder="—"
                            className="w-16 text-right bg-white/[0.06] border border-white/[0.08] rounded-lg px-2.5 py-1.5 text-sm font-black text-[#f2f0e3] outline-none"
                          />
                          <button
                            onClick={() => setDistribMenuOpen(v => !v)}
                            className="w-8 h-8 rounded-lg bg-white/[0.06] border border-white/[0.07] flex items-center justify-center text-white/40 active:bg-white/10 transition-colors"
                          >
                            <ChevronRight size={13} className="rotate-90" />
                          </button>
                          {distribMenuOpen && (
                            <>
                              <div className="fixed inset-0 z-40" onClick={() => setDistribMenuOpen(false)} />
                              <div className="absolute right-0 top-full mt-1 z-50 w-32 bg-[#252520] border border-white/[0.1] rounded-xl shadow-2xl overflow-hidden">
                                {(['Inteiro', 'Metade', 'Nada'] as const).map((label, i) => {
                                  const preset = label.toLowerCase() as 'inteiro' | 'metade' | 'nada';
                                  return (
                                    <button
                                      key={label}
                                      onClick={() => {
                                        const q = qty(activeIdx);
                                        const val = preset === 'inteiro' ? String(q) : preset === 'metade' ? String(Math.floor(q / 2)) : '0';
                                        setDistribuicao(prev => { const u = [...prev]; u[activeIdx] = val; return u; });
                                        setDistribMode(prev => { const u = [...prev]; u[activeIdx] = preset; return u; });
                                        setDistribMenuOpen(false);
                                      }}
                                      className={cn('w-full px-3 py-2.5 text-left text-xs font-bold text-white/70 active:bg-white/[0.06]', i > 0 && 'border-t border-white/[0.05]')}
                                    >
                                      {label}
                                    </button>
                                  );
                                })}
                              </div>
                            </>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </>
              );

              return (
            <div ref={detailScrollRef} className="flex-1 overflow-y-auto pb-4">

              {/* product header card */}
              <div className="m-4 bg-[#1c1c16] rounded-2xl border border-white/[0.07] p-4 flex items-center gap-3">
                <div className={cn(
                  'w-12 h-12 rounded-full border flex items-center justify-center font-black text-base shrink-0',
                  stageProgress(activeIdx).completed === 3
                    ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400'
                    : 'bg-[#D81E1E]/10 border-[#D81E1E]/25 text-[#f87171]'
                )}>
                  {activeItem.seq ?? activeIdx + 1}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-black text-[#f2f0e3] leading-tight">
                    {activeItem.original_description || activeItem.description || activeItem.name || `Item ${activeIdx + 1}`}
                  </p>
                  <p className="text-[10px] text-white/30 font-medium mt-0.5">
                    Cód. fornecedor: {activeItem.supplier_code || '—'}
                  </p>
                  <p className="text-[10px] font-bold mt-0.5" style={{ color: stageProgress(activeIdx).completed === 3 ? '#34d399' : stageProgress(activeIdx).completed === 2 ? '#fbbf24' : 'rgba(255,255,255,0.3)' }}>
                    {stageProgress(activeIdx).completed}/3 etapas
                  </p>
                </div>
                {/* verify toggle — etapa 3 (manual), só liberada com produto vinculado e precificado */}
                <button
                  onClick={() => {
                    const p = stageProgress(activeIdx);
                    if (!p.stage3 && !(p.stage1 && p.stage2)) return;
                    const nextVal = !p.stage3;
                    setVerified(prev => { const u = [...prev]; u[activeIdx] = nextVal; return u; });
                    if (nextVal) {
                      const ts = new Date().toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
                      setReviewTimestamps(prev => { const u = [...prev]; u[activeIdx] = ts; return u; });
                    }
                  }}
                  title={!(stageProgress(activeIdx).stage1 && stageProgress(activeIdx).stage2) ? "Vincule o produto e defina o preço de venda antes de confirmar a atualização" : undefined}
                  className={cn(
                    'w-10 h-10 rounded-full border flex items-center justify-center transition-all active:scale-90 shrink-0',
                    stageProgress(activeIdx).completed === 3
                      ? 'bg-emerald-500/15 border-emerald-500/25 text-emerald-400'
                      : !(stageProgress(activeIdx).stage1 && stageProgress(activeIdx).stage2)
                        ? 'bg-white/[0.04] border-white/[0.08] text-white/10 cursor-not-allowed opacity-50'
                        : 'bg-white/[0.04] border-white/[0.08] text-white/20'
                  )}
                >
                  <CheckCircle2 size={18} />
                </button>
              </div>

              {isAdmin ? (
                <>{precosQuantidadeSection}{identificacaoSection}{rateioSection}{identificacaoInternaSection}{divergenciaSection}</>
              ) : (
                <>{identificacaoSection}{rateioSection}{identificacaoInternaSection}{divergenciaSection}{precosQuantidadeSection}</>
              )}
            </div>
              );
            })()}

            {/* ── linking panel ─────────────────────────────── */}
            <AnimatePresence>
              {linkingPanel && (
                <LinkingPanel
                  idx={activeIdx} item={activeItem} products={products}
                  onLink={handleLinkProduct} onClose={() => { setLinkingPanel(false); setLinkError(''); }}
                  motherDraft={getMotherDraft(activeIdx)}
                  onOpenMotherModal={() => setMotherModalOpen(true)}
                  onRemoveMotherDraft={() => saveMotherDraft(activeIdx, null)}
                  onCreateAndLink={handleCreateAndLink}
                  creating={linkCreating}
                  linkError={linkError}
                />
              )}
            </AnimatePresence>

            {/* ── Produto Mãe — mesmo modal (em modo staging) usado no desktop ────── */}
            <MotherProductModal
              open={motherModalOpen}
              onClose={() => setMotherModalOpen(false)}
              childProductId=""
              childProductName={activeItem?.original_description || activeItem?.description || 'Novo produto'}
              editingPackage={null}
              initialDraft={getMotherDraft(activeIdx)}
              initialEan={ean(activeIdx)}
              suppliers={[]}
              onSaved={() => {}}
              onStage={draft => saveMotherDraft(activeIdx, draft)}
            />

            {/* ── Falta/Sobra — sheet inferior ─────────────────────────────────── */}
            <AnimatePresence>
              {discrepancySheetOpen && (
                <>
                  <motion.div
                    key="disc-backdrop"
                    initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                    transition={{ duration: 0.15 }}
                    className="absolute inset-0 z-40 bg-black/60"
                    onClick={() => setDiscrepancySheetOpen(false)}
                  />
                  <motion.div
                    key="disc-sheet"
                    initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }}
                    transition={{ duration: 0.22, ease: [0.23, 1, 0.32, 1] }}
                    className="absolute bottom-0 left-0 right-0 z-50 bg-[#161610] border-t border-white/[0.08] rounded-t-3xl overflow-hidden p-5 pb-8"
                  >
                    <div className="text-center mb-1">
                      <p className="text-sm font-black text-[#f2f0e3]">Divergência</p>
                      <p className="text-[10px] text-white/35 font-medium mt-0.5 truncate">
                        {activeItem?.original_description || activeItem?.description || `Item ${activeIdx + 1}`}
                      </p>
                    </div>

                    <div className="flex gap-2 mt-4 mb-3.5">
                      <button
                        onClick={() => setDiscrepancyTab('falta')}
                        className={cn(
                          'flex-1 py-2.5 rounded-xl text-sm font-black transition-colors',
                          discrepancyTab === 'falta' ? 'bg-[#D81E1E]/15 text-[#f87171] border border-[#D81E1E]/30' : 'bg-white/[0.04] text-white/45 border border-white/[0.09]'
                        )}
                      >
                        Falta
                      </button>
                      <button
                        onClick={() => setDiscrepancyTab('sobra')}
                        className={cn(
                          'flex-1 py-2.5 rounded-xl text-sm font-black transition-colors',
                          discrepancyTab === 'sobra' ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30' : 'bg-white/[0.04] text-white/45 border border-white/[0.09]'
                        )}
                      >
                        Sobra
                      </button>
                    </div>

                    {discrepancyTab === 'falta' ? (
                      <div className="bg-white/[0.03] border border-white/[0.07] rounded-2xl p-3.5 flex items-center gap-3 mb-3.5">
                        <button type="button" onClick={() => setDiscrepancyMissingAll(v => !v)} className="flex-1 flex items-center gap-2.5 text-left">
                          <div className={cn('w-9 h-5 rounded-full relative shrink-0 transition-colors', discrepancyMissingAll ? 'bg-[#D81E1E]' : 'bg-white/[0.14]')}>
                            <span className={cn('absolute top-0.5 w-4 h-4 rounded-full bg-white shadow transition-all', discrepancyMissingAll ? 'left-4' : 'left-0.5')} />
                          </div>
                          <span className="text-xs font-semibold text-white/70">Produto não veio</span>
                        </button>
                        {!discrepancyMissingAll && (
                          <div className="flex-1 min-w-[100px]">
                            <label className="block text-[9px] font-extrabold uppercase tracking-wide text-white/35 mb-1">Qtd. faltando</label>
                            <input
                              type="number" min="0" step="1" inputMode="decimal"
                              value={discrepancyQty}
                              onChange={e => setDiscrepancyQty(e.target.value)}
                              onWheel={blockWheelChange}
                              placeholder="0"
                              className="w-full bg-white/[0.05] border border-white/[0.1] rounded-xl px-3 py-2 text-sm font-bold text-[#f2f0e3] outline-none focus:border-[#D81E1E]/60 [appearance:textfield] [&::-webkit-inner-spin-button]:hidden"
                            />
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="bg-white/[0.03] border border-white/[0.07] rounded-2xl p-3.5 mb-3.5">
                        <label className="block text-[9px] font-extrabold uppercase tracking-wide text-white/35 mb-1">Qtd. sobrando</label>
                        <input
                          type="number" min="0" step="1" inputMode="decimal"
                          value={discrepancyQty}
                          onChange={e => setDiscrepancyQty(e.target.value)}
                          onWheel={blockWheelChange}
                          placeholder="0"
                          className="w-full bg-white/[0.05] border border-white/[0.1] rounded-xl px-3 py-2 text-sm font-bold text-[#f2f0e3] outline-none focus:border-emerald-400/60 [appearance:textfield] [&::-webkit-inner-spin-button]:hidden"
                        />
                      </div>
                    )}

                    {discrepancyTab === 'falta' && (
                      <div className="mb-3.5">
                        <div className="flex gap-2">
                          {([[false, 'A revisar'], [true, 'Confirmada']] as const).map(([value, label]) => (
                            <button
                              key={label}
                              type="button"
                              aria-pressed={discrepancyDisregarded === value}
                              onClick={() => setDiscrepancyDisregarded(value)}
                              className={cn(
                                'flex-1 py-2.5 rounded-xl text-xs font-black border transition-colors',
                                discrepancyDisregarded !== value ? 'bg-white/[0.04] text-white/45 border-white/[0.09]'
                                  : value ? 'bg-[#D81E1E]/15 text-[#f87171] border-[#D81E1E]/30' : 'bg-amber-400/[0.14] text-amber-300 border-amber-400/35'
                              )}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                        <p className="text-[11px] font-semibold leading-[1.45] text-white/45 mt-1.5">
                          {discrepancyDisregarded
                            ? 'Abate a quantidade que faltou do valor total e do markup da nota.'
                            : 'Fica na lista de faltas a revisar. O valor da nota não muda.'}
                        </p>
                      </div>
                    )}

                    {discrepancyTab === 'sobra' && <div className={cn(
                      'rounded-2xl border-[1.5px] border-dashed px-4 py-3.5 mb-3.5 transition-colors',
                      discrepancyDisregarded ? 'border-amber-400/35 bg-amber-400/[0.08]' : 'border-white/[0.1] bg-white/[0.02]'
                    )}>
                      <div className="flex items-center gap-2.5">
                        <span className="w-7 h-7 rounded-[9px] bg-amber-400/[0.14] text-amber-300 flex items-center justify-center shrink-0">
                          <Ban size={14} strokeWidth={2.3} />
                        </span>
                        <span className="text-[12.5px] font-black text-amber-300 flex-1">Confirmar divergência</span>
                        <button
                          type="button"
                          onClick={() => setDiscrepancyDisregarded(v => !v)}
                          className={cn('w-9 h-5 rounded-full relative shrink-0 transition-colors', discrepancyDisregarded ? 'bg-amber-400' : 'bg-amber-400/20')}
                        >
                          <span className={cn('absolute top-0.5 w-4 h-4 rounded-full shadow transition-all bg-[#1a1a14]', discrepancyDisregarded ? 'left-4 bg-white' : 'left-0.5')} />
                        </button>
                      </div>
                      <p className="text-[11px] font-semibold leading-[1.45] text-amber-300/75 mt-1.5">
                        Ajusta o valor: subtrai (Falta) ou soma (Sobra) o preço unitário × quantidade divergente do Valor Total e do Markup da nota.
                      </p>
                    </div>}

                    <div>
                      <label className="block text-[9px] font-extrabold uppercase tracking-wide text-white/35 mb-1.5">Observações</label>
                      <textarea
                        value={discrepancyObs}
                        onChange={e => setDiscrepancyObs(e.target.value)}
                        placeholder="Detalhes adicionais sobre a divergência..."
                        rows={2}
                        className="w-full bg-white/[0.05] border border-white/[0.1] rounded-xl px-3.5 py-2.5 text-sm text-[#f2f0e3] placeholder:text-white/20 outline-none focus:border-white/20 resize-none"
                      />
                    </div>

                    <div className="flex gap-2.5 mt-4">
                      <button
                        onClick={handleClearDiscrepancy}
                        className="flex-1 py-3 rounded-xl bg-white/[0.06] border border-white/[0.08] text-sm font-bold text-white/45 active:bg-white/10 transition-colors"
                      >
                        {discrepancyTab === 'falta' && getDiscrepancy(activeIdx)?.type === 'falta' ? 'Item encontrado' : 'Limpar'}
                      </button>
                      <button
                        onClick={handleSaveDiscrepancy}
                        disabled={discrepancyTab === 'falta' && !discrepancyMissingAll && !(parseFloat(discrepancyQty) > 0)}
                        className={cn(
                          'disabled:opacity-40 flex-1 py-3 rounded-xl text-sm font-black text-white transition-all active:scale-[0.97]',
                          discrepancyTab === 'falta' ? 'bg-[#D81E1E]' : 'bg-emerald-500'
                        )}
                      >
                        Salvar
                      </button>
                    </div>
                  </motion.div>
                </>
              )}
            </AnimatePresence>

            {/* ── Editar Produto — sheet inferior ──────────────────────────────── */}
            <AnimatePresence>
              {productEditOpen && (
                <>
                  <motion.div
                    key="prodedit-backdrop"
                    initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                    transition={{ duration: 0.15 }}
                    className="absolute inset-0 z-40 bg-black/60"
                    onClick={() => setProductEditOpen(false)}
                  />
                  <motion.div
                    key="prodedit-sheet"
                    initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }}
                    transition={{ duration: 0.22, ease: [0.23, 1, 0.32, 1] }}
                    className="absolute bottom-0 left-0 right-0 z-50 bg-[#161610] border-t border-white/[0.08] rounded-t-3xl overflow-hidden p-5 pb-8"
                  >
                    <div className="text-center mb-4">
                      <p className="text-sm font-black text-[#f2f0e3]">Editar Produto</p>
                      <p className="text-[10px] text-white/35 font-medium mt-0.5 truncate">
                        {activeItem?.original_description || activeItem?.description || `Item ${activeIdx + 1}`}
                      </p>
                    </div>

                    <div className="space-y-3">
                      <div>
                        <label className="block text-[9px] font-extrabold uppercase tracking-wide text-white/35 mb-1.5">Nome</label>
                        <input
                          value={productEditName}
                          onChange={e => setProductEditName(e.target.value)}
                          placeholder="Nome do produto"
                          className="w-full bg-white/[0.05] border border-white/[0.1] rounded-xl px-3.5 py-2.5 text-sm text-[#f2f0e3] placeholder:text-white/20 outline-none focus:border-white/20"
                        />
                      </div>
                      <div>
                        <label className="block text-[9px] font-extrabold uppercase tracking-wide text-white/35 mb-1.5">SKU</label>
                        <input
                          value={productEditSku}
                          onChange={e => setProductEditSku(e.target.value)}
                          placeholder="SKU (opcional)"
                          className="w-full bg-white/[0.05] border border-white/[0.1] rounded-xl px-3.5 py-2.5 text-sm text-[#f2f0e3] placeholder:text-white/20 outline-none focus:border-white/20"
                        />
                      </div>
                      <div>
                        <label className="block text-[9px] font-extrabold uppercase tracking-wide text-white/35 mb-1.5">EAN</label>
                        <input
                          value={productEditEan}
                          onChange={e => setProductEditEan(e.target.value)}
                          placeholder="EAN (opcional)"
                          className="w-full bg-white/[0.05] border border-white/[0.1] rounded-xl px-3.5 py-2.5 text-sm text-[#f2f0e3] placeholder:text-white/20 outline-none focus:border-white/20"
                        />
                      </div>
                      {productEditError && <p className="text-[11px] text-[#f87171] font-medium px-0.5">{productEditError}</p>}
                    </div>

                    <div className="flex gap-2.5 mt-5">
                      <button
                        onClick={() => setProductEditOpen(false)}
                        className="flex-1 py-3 rounded-xl bg-white/[0.06] border border-white/[0.08] text-sm font-bold text-white/45 active:bg-white/10 transition-colors"
                      >
                        Cancelar
                      </button>
                      <button
                        onClick={handleSaveProductEdit}
                        disabled={productEditSaving || !productEditName.trim()}
                        className="flex-1 py-3 rounded-xl text-sm font-black text-white bg-emerald-500 transition-all active:scale-[0.97] disabled:opacity-50"
                      >
                        {productEditSaving ? 'Salvando...' : 'Salvar'}
                      </button>
                    </div>
                  </motion.div>
                </>
              )}
            </AnimatePresence>
          </div>
        )}
        {/* ════ RESUMO TAB ═══════════════════════════════════════════ */}
        {tab === 'resumo' && (
          <div className="flex flex-col h-full overflow-y-auto pb-4">

            {/* nota info */}
            <div className="m-4 bg-[#1c1c16] rounded-2xl border border-white/[0.07] overflow-hidden">
              <div className="flex items-center justify-between px-4 py-3 border-b border-white/[0.05]">
                <span className="text-[10px] font-black text-white/40">Nota</span>
                <span className="text-xs font-bold text-[#f2f0e3]">{note.noteNumber || '—'}</span>
              </div>
              <div className="flex items-center justify-between px-4 py-3 border-b border-white/[0.05]">
                <span className="text-[10px] font-black text-white/40">Arquivo</span>
                <span className="text-xs font-bold text-[#f2f0e3] max-w-[60%] truncate text-right">{note.fileName || '—'}</span>
              </div>
              <div className="flex items-center justify-between px-4 py-3">
                <span className="text-[10px] font-black text-white/40">Itens verificados</span>
                <div className="flex items-center gap-1.5">
                  <span className="text-sm font-black text-emerald-400">{verifiedCount}</span>
                  <span className="text-xs text-white/30 font-bold">/ {totalItems}</span>
                </div>
              </div>
            </div>

            {/* financeiro */}
            <SectionLabel>Financeiro</SectionLabel>
            <div className="mx-4 mb-4 bg-[#1c1c16] rounded-2xl border border-white/[0.07] overflow-hidden">
              <div className="flex items-center justify-between px-4 py-3 border-b border-white/[0.05]">
                <span className="text-[10px] font-black text-white/40">Custo total</span>
                <span className="text-sm font-black text-[#f2f0e3] font-mono">
                  R$ {totalCost.toFixed(2)}
                </span>
              </div>
              <div className="flex items-center justify-between px-4 py-3 border-b border-white/[0.05]">
                <span className="text-[10px] font-black text-white/40">Receita total</span>
                <span className="text-sm font-black text-[#f2f0e3] font-mono">
                  {totalRevenue > 0 ? `R$ ${totalRevenue.toFixed(2)}` : '—'}
                </span>
              </div>
              {totalMarkup !== null && (
                <div className="flex items-center justify-between px-4 py-3">
                  <span className="text-[10px] font-black text-white/40">Markup total</span>
                  <span className={cn(
                    'text-sm font-black',
                    Number(totalMarkup) >= 100 ? 'text-emerald-400' : Number(totalMarkup) < 65 ? 'text-red-400' : 'text-[#f2f0e3]'
                  )}>
                    {Number(totalMarkup) >= 0 ? '+' : ''}{totalMarkup}%
                  </span>
                </div>
              )}
            </div>

            {/* edição — Desconto/Acréscimo, só no modo Administrador */}
            {isAdmin && (
              <>
                <SectionLabel>Edição</SectionLabel>
                <div className="mx-4 mb-2 flex gap-2">
                  <button
                    onClick={() => setAdjDialog({ kind: 'desconto', name: '', method: 'geral', geralValue: '', geralType: 'pct' })}
                    className="flex-1 flex items-center justify-center gap-2 py-3 rounded-2xl bg-emerald-500/12 border border-emerald-500/20 text-emerald-400 text-xs font-black active:scale-[0.97] transition-transform"
                  >
                    <Minus size={13} /> Desconto
                    {adjColumns.filter(c => c.kind === 'desconto').length > 0 && (
                      <span className="bg-emerald-400/25 text-emerald-300 text-[9px] font-black px-1.5 py-0.5 rounded-full">
                        {adjColumns.filter(c => c.kind === 'desconto').length}
                      </span>
                    )}
                  </button>
                  <button
                    onClick={() => setAdjDialog({ kind: 'acrescimo', name: '', method: 'geral', geralValue: '', geralType: 'pct' })}
                    className="flex-1 flex items-center justify-center gap-2 py-3 rounded-2xl bg-[#D81E1E]/12 border border-[#D81E1E]/20 text-[#f87171] text-xs font-black active:scale-[0.97] transition-transform"
                  >
                    <Plus size={13} /> Acréscimo
                    {adjColumns.filter(c => c.kind === 'acrescimo').length > 0 && (
                      <span className="bg-[#D81E1E]/25 text-[#f87171] text-[9px] font-black px-1.5 py-0.5 rounded-full">
                        {adjColumns.filter(c => c.kind === 'acrescimo').length}
                      </span>
                    )}
                  </button>
                </div>
                {adjColumns.length > 0 && (
                  <div className="mx-4 mb-4 space-y-1.5">
                    {adjColumns.map(col => {
                      const isDesc = col.kind === 'desconto';
                      return (
                        <div key={col.id} className={cn(
                          'flex items-center justify-between gap-2 px-3 py-2 rounded-xl border',
                          isDesc ? 'border-emerald-500/20 bg-emerald-500/[0.05]' : 'border-[#D81E1E]/20 bg-[#D81E1E]/[0.05]'
                        )}>
                          <span className={cn('text-xs font-bold truncate', isDesc ? 'text-emerald-400' : 'text-[#f87171]')}>
                            {col.name} · {col.mode === 'geral' ? `${col.geralValue}${col.geralType === 'pct' ? '%' : ' R$'}` : 'individual'}
                          </span>
                          <button
                            onClick={() => onRemoveAdjColumn(col.id)}
                            className="w-6 h-6 shrink-0 rounded-lg bg-white/[0.06] flex items-center justify-center text-white/30 active:bg-white/10 transition-colors"
                          >
                            <X size={12} />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            )}

            {/* ações */}
            <SectionLabel>Ações</SectionLabel>
            <div className="mx-4 space-y-2">
              {autoSave ? (
                <NoteAutoSaveStatus state={autoSave} onRetry={() => onRetryAutoSave?.()} variant="mobile" />
              ) : (
                <button
                  disabled={savingNote}
                  onClick={onSave}
                  className="w-full flex items-center justify-center gap-2 py-4 bg-[#D81E1E] text-white font-black rounded-2xl shadow-lg shadow-[#D81E1E]/20 active:scale-[0.97] transition-transform disabled:opacity-50"
                >
                  {savingNote
                    ? <><span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />Salvando...</>
                    : <><Save size={16} />Salvar nota</>
                  }
                </button>
              )}

              {isAdmin && (
                <button
                  onClick={onDownload}
                  className="w-full flex items-center justify-center gap-2 py-3.5 bg-blue-500/10 border border-blue-500/20 text-blue-400 font-black rounded-2xl active:scale-[0.97] transition-transform text-sm"
                >
                  <Download size={15} /> Baixar
                </button>
              )}

              {deleteConfirm ? (
                <div className="bg-red-500/10 border border-red-500/20 rounded-2xl p-4">
                  <p className="text-sm font-black text-red-400 mb-3 text-center">Excluir esta nota permanentemente?</p>
                  <div className="flex gap-2">
                    <button onClick={() => setDeleteConfirm(false)}
                      className="flex-1 py-3 bg-white/[0.05] border border-white/[0.07] rounded-xl text-white/60 text-sm font-bold">
                      Cancelar
                    </button>
                    <button onClick={async () => { await onDelete(); }}
                      className="flex-1 py-3 bg-red-500 rounded-xl text-white text-sm font-black">
                      Excluir
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  onClick={() => setDeleteConfirm(true)}
                  className="w-full flex items-center justify-center gap-2 py-3.5 bg-red-500/[0.08] border border-red-500/15 text-red-400 font-black rounded-2xl active:scale-[0.97] transition-transform text-sm"
                >
                  <Trash2 size={15} /> Excluir nota
                </button>
              )}
            </div>

            {/* alternância de modo — mantém todas as edições feitas até aqui */}
            <button
              onClick={() => onModeChange(isAdmin ? 'estoque' : 'admin')}
              className="mx-4 mt-4 p-3.5 bg-[#1c1c16] border border-dashed border-white/[0.15] rounded-2xl flex items-center justify-between gap-3"
            >
              <span className="text-[11px] font-bold text-white/45">
                Modo atual: {isAdmin ? 'Administrador' : 'Estoque'}
              </span>
              <span className="flex items-center gap-1.5 px-3 py-2 bg-white/[0.06] border border-white/[0.1] rounded-xl text-[11px] font-black text-[#f2f0e3]">
                {isAdmin ? <><Package size={13} /> Ir p/ Estoque</> : <><ShieldCheck size={13} /> Ir p/ Administrador</>}
              </span>
            </button>
          </div>
        )}
      </div>

      {/* ── BOTTOM TAB BAR ──────────────────────────────────────────── */}
      <div className={cn('shrink-0 bg-[#1a1a14] border-t border-white/[0.07] flex safe-area-inset-bottom', isAdmin && noteEditorTab === 'recebimento' && 'hidden')}>
        {TABS.map(t => {
          const active = tab === t.id;
          // badge for Itens tab: pending count
          const pendingCount = t.id === 'itens'
            ? items.filter((_, i) => stageProgress(i).completed < 3).length
            : 0;
          return (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={cn(
                'flex-1 flex flex-col items-center justify-center gap-1 py-2.5 relative transition-colors',
                active ? 'text-[#D81E1E]' : 'text-white/30'
              )}
              style={{ transition: 'color 150ms cubic-bezier(0.23,1,0.32,1)' }}
            >
              {/* active indicator bar */}
              {active && (
                <motion.div
                  layoutId="tab-indicator"
                  className="absolute top-0 left-4 right-4 h-0.5 bg-[#D81E1E] rounded-full"
                  transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
                />
              )}
              <div className="relative">
                {t.icon}
                {pendingCount > 0 && (
                  <span className="absolute -top-1.5 -right-2 min-w-[14px] h-[14px] bg-[#D81E1E] rounded-full text-[9px] font-black text-white flex items-center justify-center px-0.5">
                    {pendingCount}
                  </span>
                )}
              </div>
              <span className="text-[10px] font-bold">{t.label}</span>
            </button>
          );
        })}
      </div>
    </motion.div>
  );
}

// ─── helper sub-components ────────────────────────────────────────────────────

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-[9px] font-black text-white/25 uppercase tracking-[0.12em] px-4 mb-2 mt-1">
      {children}
    </p>
  );
}
