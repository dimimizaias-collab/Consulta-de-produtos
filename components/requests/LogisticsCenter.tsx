'use client';

import { useState, useRef, useEffect, useMemo } from 'react';
import {
  FileUp,
  FileText,
  Users,
  Download,
  Plus,
  BookText,
  ClipboardList,
  Factory,
  Pencil,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CheckCircle2,
  AlertTriangle,
  Search,
  X,
  Building2,
  Link2,
  Filter,
  Info,
  Check,
  TrendingUp,
  Wallet,
  Edit3,
  Clock,
  Eye,
  Maximize2,
  Truck,
  MoreVertical,
  ArrowUpDown,
  Loader2,
  Package,
  Copy,
  Zap, ArrowRight,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { cn } from '@/lib/utils';
import { useCompanyScope, matchesCompanyId, matchesManifest } from '@/lib/company-scope';
import { supabase } from '@/lib/supabase';
import { countPendingShortages, type StockHeld } from '@/lib/noteShortage';
import { AddSupplierModal, type EditingSupplier } from '@/components/suppliers/AddSupplierModal';
import { SupplierDictionary } from '@/components/suppliers/SupplierDictionary';
import { AddManufacturerModal, type Manufacturer } from '@/components/manufacturers/AddManufacturerModal';
import { LinkTransactionModal } from './LinkTransactionModal';
import { fmtDateBR } from './ReceivedDateField';
import { DistributionManifestModal, type DistributionManifestDraft } from './DistributionManifestModal';

export type NoteStatus = 'registro' | 'aguardando_recebimento' | 'revisao' | 'aprovada';

export interface ReviewNote {
  id: string;
  timestamp: string;
  fileName: string;
  items: any[];
  itemCount: number;
  verifiedCount: number;
  approved?: boolean;
  status?: NoteStatus;
  noteNumber?: string;
  accessKey?: string;
  supplierName?: string;
  receivedDate?: string;
  createdAt?: string;
  orderDate?: string;
  companyId?: string | null;
  // Marca se a quantidade recebida já foi somada ao estoque da empresa — evita duplicar o
  // incremento se a nota for resalva/reaprovada depois de já estar "Aprovada".
  stockAppliedAt?: string | null;
  // Empresas extras (não-donas) que já tiveram preço/distribuição aplicados ao
  // product_company_stock delas na aprovação — evita duplicar a quantidade de Distribuição
  // se a nota for resalva/reaprovada depois de já aprovada.
  stockAppliedCompanies?: string[];
  // Estoque segurado por falta (lib/noteShortage.ts). null = aprovada antes deste controle;
  // undefined = script add_review_notes_stock_held.sql ainda não rodado.
  stockHeld?: StockHeld | null;
  lockedById?: string | null;
  lockedByName?: string | null;
  lockedAt?: string | null;
  supplierId?: string | null;
  finance_transaction_id?: string | null;
  finance_tx_favorecido?: string | null;
  finance_tx_valor?: number | null;
  // Situação da Distribuição — independente da Situação de Entrada, exclusiva do fluxo de
  // distribuição entre lojas (item.distribuicaoByCompany). Ver add_review_notes_distribution_status.sql.
  distributionStatus?: 'separacao' | 'distribuicao_enviada' | null;
  distributionSentAt?: string | null;
  distributionSentByName?: string | null;
  // XML original da NFe (autorizada pela SEFAZ) anexado à nota — usado como template
  // para gerar um XML corrigido pronto para importar no PDV. Ver botão "Baixar XML".
  originalNfeXml?: string | null;
}

const fmtBRL = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const fmtPct = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(1).replace('.', ',')}%`;

type AdjType = 'pct' | 'fixed' | 'fixed_total';
type AdjColumnFull = { id: string; name: string; kind: 'desconto' | 'acrescimo'; mode: 'geral' | 'individual'; geralValue: number; geralType: AdjType; individualType: AdjType; items: string[] };

// mirrors calcAdjAmounts in app/page.tsx for notes with multiple adj columns
const calcAdjAmountsFull = (cost: number, qty: number, idx: number, cols: AdjColumnFull[]) => {
  let disc = 0, sur = 0;
  for (const col of cols) {
    let amt = 0;
    if (col.mode === 'geral') {
      amt = col.geralType === 'pct' ? cost * col.geralValue / 100 : col.geralValue;
    } else {
      const v = parseFloat(col.items[idx] ?? '');
      if (!isNaN(v) && v > 0) {
        amt = col.individualType === 'pct' ? cost * v / 100
          : col.individualType === 'fixed_total' ? v / (qty || 1) : v;
      }
    }
    if (col.kind === 'desconto') disc += amt; else sur += amt;
  }
  return { disc, sur };
};

// mirrors legacy per-item adj_discount_*/adj_surcharge_* fields saved before multi-column support
const calcAdjAmountsLegacy = (item: any, cost: number, qty: number) => {
  let disc = 0, sur = 0;
  if (item?.adj_discount_mode === 'geral' && item?.adj_discount_applied) {
    disc = item.adj_discount_applied.type === 'pct' ? cost * item.adj_discount_applied.value / 100 : item.adj_discount_applied.value;
  } else if (item?.adj_discount_mode === 'individual' && item?.adj_discount_value != null) {
    disc = item.adj_discount_individual_type === 'pct' ? cost * item.adj_discount_value / 100 : item.adj_discount_value;
  }
  if (item?.adj_surcharge_mode === 'geral' && item?.adj_surcharge_applied) {
    sur = item.adj_surcharge_applied.type === 'pct' ? cost * item.adj_surcharge_applied.value / 100 : item.adj_surcharge_applied.value;
  } else if (item?.adj_surcharge_mode === 'individual' && item?.adj_surcharge_value != null) {
    sur = item.adj_surcharge_individual_type === 'pct' ? cost * item.adj_surcharge_value / 100
      : item.adj_surcharge_individual_type === 'fixed_total' ? item.adj_surcharge_value / (qty || 1) : item.adj_surcharge_value;
  }
  return { disc, sur };
};

const noteTotal = (note: ReviewNote): number => {
  const items = note.items || [];
  const fullCols = Array.isArray(items[0]?.adj_columns_full) && items[0].adj_columns_full.length > 0
    ? (items[0].adj_columns_full as AdjColumnFull[])
    : null;
  return items.reduce((acc, it, idx) => {
    const qty = parseFloat(it?.qty) || 0;
    const cost = (parseFloat(it?.price) || 0) / (parseFloat(it?.multiplier) || 1);
    const { disc, sur } = fullCols ? calcAdjAmountsFull(cost, qty, idx, fullCols) : calcAdjAmountsLegacy(it, cost, qty);
    return acc + (cost - disc + sur) * qty;
  }, 0);
};

// Custo ajustado x preço de venda registrado no item (snapshot usado nas telas de revisão),
// usado para agregar o Markup Geral do conjunto de notas visível sem reabrir cada nota.
const noteCostSell = (note: ReviewNote): { cost: number; sell: number } => {
  const items = note.items || [];
  const fullCols = Array.isArray(items[0]?.adj_columns_full) && items[0].adj_columns_full.length > 0
    ? (items[0].adj_columns_full as AdjColumnFull[])
    : null;
  let cost = 0, sell = 0;
  items.forEach((it, idx) => {
    const qty = parseFloat(it?.qty) || 0;
    const unitCost = (parseFloat(it?.price) || 0) / (parseFloat(it?.multiplier) || 1);
    const { disc, sur } = fullCols ? calcAdjAmountsFull(unitCost, qty, idx, fullCols) : calcAdjAmountsLegacy(it, unitCost, qty);
    const adjCost = unitCost - disc + sur;
    const sellPrice = parseFloat(it?.product_price) || 0;
    if (adjCost > 0 && sellPrice > 0) {
      cost += adjCost * qty;
      sell += sellPrice * qty;
    }
  });
  return { cost, sell };
};

const toIsoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
// Data de recebimento — usada pros pontinhos do calendário e pela coluna "Data" (só conta o que foi de fato recebido).
const noteDateIso = (note: ReviewNote): string | null => note.receivedDate ? note.receivedDate.slice(0, 10) : null;
// Data usada pro filtro de período da tabela/painel: recebimento, ou (se ainda não recebida) a data de criação da nota —
// nunca deixa a nota "escapar" do filtro de mês/período por falta de data de recebimento.
const notePeriodIso = (note: ReviewNote): string | null => {
  if (note.receivedDate) return note.receivedDate.slice(0, 10);
  if (note.createdAt) return note.createdAt.slice(0, 10);
  return null;
};

type Section = 'notas' | 'distribuicao' | 'dicionario' | 'fornecedores' | 'fabricantes' | 'rascunhos';

export type DistributionManifestStatus = 'registro' | 'pedido_enviado' | 'aprovado';

export interface DistributionManifest {
  id: string;
  manifestNumber: string;
  originCompanyId: string;
  destinationCompanyId: string | null;
  status: DistributionManifestStatus;
  shippingDate: string | null;
  itemCount: number;
  totalQty: number;
  total: number;
  // Itens que vieram da nota sem produto do cadastro (product_id nulo) — "pendentes de vínculo"
  pendingCount: number;
  sourceNoteId: string | null;
}

const DIST_STATUS_META: Record<DistributionManifestStatus, { label: string; fg: string; bg: string; border: string }> = {
  registro:       { label: 'Registro',       fg: 'text-[#B45309] dark:text-[#FCD34D]', bg: 'bg-[#D97706]/10 dark:bg-[#FCD34D]/[0.13]', border: 'border-[#D97706]/30 dark:border-[#FCD34D]/30' },
  pedido_enviado: { label: 'Pedido Enviado', fg: 'text-[#2563EB] dark:text-[#60A5FA]', bg: 'bg-[#2563EB]/[0.06] dark:bg-[#60A5FA]/[0.10]', border: 'border-[#2563EB]/30 dark:border-[#60A5FA]/30' },
  aprovado:       { label: 'Aprovado',       fg: 'text-[#0A7A55] dark:text-[#34D399]', bg: 'bg-emerald-500/15 dark:bg-emerald-500/[0.20]', border: 'border-emerald-500/35 dark:border-emerald-500/45' },
};

const TABLE_COLUMNS_BASE: { key: string; label: string }[] = [
  { key: 'status', label: 'Situação' },
  { key: 'destino', label: 'Destino' },
  { key: 'noteNumber', label: 'Código' },
  { key: 'supplierName', label: 'Fornecedor' },
  { key: 'receivedDate', label: 'Data' },
  { key: 'itemCount', label: 'Itens' },
  { key: 'verifiedCount', label: 'Verificados' },
  { key: 'total', label: 'Total' },
  { key: 'finance', label: 'Financeiro' },
];

export const getNoteStatus = (note: ReviewNote): NoteStatus =>
  note.status ?? (note.approved ? 'aprovada' : 'revisao');

// Itens vinculados a um produto do cadastro (product_id preenchido) mas sem preço de venda —
// usado para travar a aprovação da nota (ver CLAUDE.md / regra de negócio de preço só ao aprovar).
export const noteHasUnpricedLinkedItems = (note: ReviewNote): boolean =>
  (note.items || []).some((item: any) => item?.product_id && !(parseFloat(item?.product_price) > 0)
    // Produto que não veio não precisa de preço, igual à aprovação por dentro da nota.
    && !(item.discrepancy?.type === 'falta' && item.discrepancy.missingAll));

function PendingShortagesBadge({ count, className }: { count: number; className?: string }) {
  if (count === 0) return null;
  const label = count === 1 ? '1 falta a revisar' : `${count} faltas a revisar`;
  return (
    <span title={label} className={cn('self-start inline-flex items-center gap-1 rounded-full px-1.5 py-[3px] text-[9px] font-black border border-amber-500/40 bg-amber-500/15 text-amber-800 dark:text-amber-300 whitespace-nowrap', className)}>
      <AlertTriangle size={10} />
      {count}<span className="md:hidden">{count === 1 ? 'falta a revisar' : 'faltas a revisar'}</span>
    </span>
  );
}

export function PendingShortagesWarning({ count }: { count: number }) {
  return (
    <p className="mb-4 px-3 py-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 text-left text-xs font-semibold leading-relaxed text-amber-800 dark:text-amber-300">
      {count === 1 ? 'Há 1 falta a revisar.' : `Há ${count} faltas a revisar.`} Dá para aprovar assim mesmo: {count === 1 ? 'ela continua' : 'elas continuam'} na lista de faltas a revisar.
    </p>
  );
}

export const STATUS_META: Record<NoteStatus, { label: string; fg: string; bg: string; border: string; desc: string }> = {
  registro:               { label: 'Registro',               fg: 'text-[#57534E] dark:text-[#D8D3C0]', bg: 'bg-[#1A1A0E]/[0.07] dark:bg-white/[0.08]',      border: 'border-[#1A1A0E]/15 dark:border-white/20',      desc: 'Itens ainda podem ser adicionados livremente.' },
  aguardando_recebimento: { label: 'Aguardando Recebimento', fg: 'text-[#B45309] dark:text-[#FCD34D]', bg: 'bg-[#D97706]/10 dark:bg-[#FCD34D]/[0.13]',      border: 'border-[#D97706]/30 dark:border-[#FCD34D]/30', desc: 'Trava adição/remoção de itens até a mercadoria chegar.' },
  revisao:                { label: 'Revisão',                fg: 'text-[#1D4ED8] dark:text-[#60A5FA]', bg: 'bg-[#2563EB]/10 dark:bg-[#60A5FA]/[0.13]',      border: 'border-[#2563EB]/25 dark:border-[#60A5FA]/30', desc: 'Exige data de recebimento. Verificação de itens em curso.' },
  aprovada:                { label: 'Aprovada',                fg: 'text-[#0A7A55] dark:text-[#34D399]', bg: 'bg-emerald-500/10 dark:bg-emerald-500/[0.14]', border: 'border-emerald-500/25 dark:border-emerald-500/35', desc: 'Move a nota para Aprovadas. Ação não pode ser desfeita.' },
};

// Rótulo curto pra caber no card de Situação da tabela principal (mesmo tamanho da pílula
// do cabeçalho da coluna) sem quebrar linha ou estourar largura.
const STATUS_SHORT_LABEL: Record<NoteStatus, string> = {
  registro:               'Regis.',
  aguardando_recebimento: 'Aguard.',
  revisao:                'Revis.',
  aprovada:                'Aprov.',
};

export function StatusIcon({ status, size = 13 }: { status: NoteStatus; size?: number }) {
  switch (status) {
    case 'registro':               return <Edit3 size={size} />;
    case 'aguardando_recebimento': return <Clock size={size} />;
    case 'revisao':                return <Eye size={size} />;
    case 'aprovada':                return <CheckCircle2 size={size} />;
  }
}

interface LogisticsCenterProps {
  importing: boolean;
  onImportClick: () => void;
  onManualNoteClick: () => void;
  reviewNotes: ReviewNote[];
  // itemSearch: termo pesquisado na lista, para a nota já abrir filtrada pelo mesmo item.
  onViewReviewNote: (note: ReviewNote, itemSearch?: string) => void;
  onApproveNote: (noteId: string) => void;
  onLinkNote?: (noteId: string, transactionId: string | null) => void;
  pendingOpenNoteId?: string | null;
  onPendingOpenNoteHandled?: () => void;
  bulkDrafts?: any[];
  onApproveBulkDraft?: (noteId: string, items: any[]) => void;
  onDeleteBulkDraft?: (noteId: string) => void;
  onViewMobile?: (note: ReviewNote, itemSearch?: string) => void;
  setNotification: (notif: { type: 'success' | 'error', message: string } | null) => void;
  colaboradorId?: string | null;
  colaboradorNome?: string | null;
}

export function LogisticsCenter({
  importing,
  onImportClick,
  onManualNoteClick,
  reviewNotes: allReviewNotes,
  onViewReviewNote,
  onApproveNote,
  onLinkNote,
  pendingOpenNoteId,
  onPendingOpenNoteHandled,
  bulkDrafts,
  onApproveBulkDraft,
  onDeleteBulkDraft,
  onViewMobile,
  setNotification,
  colaboradorId,
  colaboradorNome,
}: LogisticsCenterProps) {
  // Visão por empresa (cabeçalho, só admin): notas sem empresa só aparecem em "Todas".
  const { scope } = useCompanyScope();
  const reviewNotes = useMemo(
    () => allReviewNotes.filter(n => matchesCompanyId(scope, n.companyId)),
    [allReviewNotes, scope],
  );
  const [showAddSupplier, setShowAddSupplier]       = useState(false);
  const [pickerSuppliers, setPickerSuppliers]       = useState<EditingSupplier[]>([]);
  const [supplierSearch, setSupplierSearch]         = useState('');
  // Nomes fiscais dos favorecidos do financeiro vinculados a cada fornecedor.
  const [supplierFavNames, setSupplierFavNames]     = useState<Record<string, string[]>>({});
  const [supplierFilter, setSupplierFilter]         = useState<'todos' | 'favs' | 'dup' | 'semdoc'>('todos');
  const [supplierSort, setSupplierSort]             = useState<{ key: 'nome' | 'doc' | 'favs'; dir: 1 | -1 }>({ key: 'nome', dir: 1 });
  const [loadingPicker, setLoadingPicker]           = useState(false);
  const [editingSupplier, setEditingSupplier]       = useState<EditingSupplier | null>(null);
  const [showAddManufacturer, setShowAddManufacturer] = useState(false);
  const [pickerManufacturers, setPickerManufacturers] = useState<Manufacturer[]>([]);
  const [manufacturerSearch, setManufacturerSearch]   = useState('');
  const [manufacturerFilter, setManufacturerFilter]   = useState<'todos' | 'ativos' | 'inativos' | 'semcnpj'>('todos');
  const [manufacturerSort, setManufacturerSort]       = useState<{ key: 'nome' | 'prefixo' | 'produtos'; dir: 1 | -1 }>({ key: 'nome', dir: 1 });
  const [manufacturerProductCounts, setManufacturerProductCounts] = useState<Record<string, number>>({});
  const [loadingManufacturersPicker, setLoadingManufacturersPicker] = useState(false);
  const [editingManufacturer, setEditingManufacturer] = useState<Manufacturer | null>(null);
  // Cadastrar/editar fabricante é restrito a admin/gerente (RLS já bloqueia no banco;
  // aqui é só pra esconder o botão de quem não tem permissão).
  const [canManageManufacturers, setCanManageManufacturers] = useState(false);
  const [activeSection, setActiveSection]            = useState<Section>('notas');

  // ── Distribuição (Fase 3 — casca + tabela real; painel de Resultados e modal
  // de Manifesto ainda não implementados, ver plano de implementação) ────────
  const [companiesList, setCompaniesList]             = useState<{ id: string; nome_fantasia: string }[]>([]);
  const [loadingCompanies, setLoadingCompanies]        = useState(false);
  const [distributionManifests, setDistributionManifests] = useState<DistributionManifest[]>([]);
  const [loadingDistManifests, setLoadingDistManifests]   = useState(false);
  const [distSearch, setDistSearch]                    = useState('');
  // Filtro de situação da tabela de manifestos e painel (Resultados por loja | Resumo)
  const [distFilter, setDistFilter] = useState<'todos' | 'registro' | 'enviado' | 'aprovado' | 'pendencia'>('todos');
  const [distPanelTab, setDistPanelTab] = useState<'lojas' | 'resumo'>('lojas');
  const [distNoteNumbers, setDistNoteNumbers] = useState<Record<string, string>>({});
  const [distManifestDraft, setDistManifestDraft]      = useState<DistributionManifestDraft | null>(null);

  const handleCreateDistributionManifest = async () => {
    const id = crypto.randomUUID();
    const { data: manifestNumber, error } = await supabase.rpc('get_next_distribution_manifest_number');
    if (error || !manifestNumber) {
      setNotification({ type: 'error', message: 'Não foi possível gerar o número do manifesto.' });
      return;
    }
    setDistManifestDraft({ id, isExisting: false, manifestNumber, originCompanyId: null, status: 'registro' });
  };

  const handleOpenDistributionManifest = (m: DistributionManifest) => {
    setDistManifestDraft({ id: m.id, isExisting: true, manifestNumber: m.manifestNumber, originCompanyId: m.originCompanyId, status: m.status });
  };

  const fetchCompaniesList = async () => {
    setLoadingCompanies(true);
    const { data } = await supabase.from('companies').select('id, nome_fantasia').order('nome_fantasia');
    setCompaniesList((data || []) as { id: string; nome_fantasia: string }[]);
    setLoadingCompanies(false);
  };

  const fetchDistributionManifests = async () => {
    setLoadingDistManifests(true);
    const { data } = await supabase
      .from('distribution_manifests')
      .select('id, manifest_number, origin_company_id, destination_company_id, status, shipping_date, source_note_id, distribution_manifest_items(qty, cost_price, product_id)')
      .order('created_at', { ascending: false });
    // Número das notas de origem que não estão na lista carregada de notas
    const faltando = [...new Set((data || []).map((m: any) => m.source_note_id).filter((id: string | null) => id && !reviewNotes.some(n => n.id === id)))] as string[];
    if (faltando.length) {
      const { data: notas } = await supabase.from('review_notes').select('id, note_number').in('id', faltando);
      setDistNoteNumbers(Object.fromEntries((notas || []).map((n: any) => [n.id, n.note_number || ''])));
    }
    const mapped: DistributionManifest[] = (data || []).map((m: any) => {
      const items = m.distribution_manifest_items || [];
      return {
        id: m.id,
        manifestNumber: m.manifest_number,
        originCompanyId: m.origin_company_id,
        destinationCompanyId: m.destination_company_id,
        status: m.status,
        shippingDate: m.shipping_date,
        itemCount: items.length,
        totalQty: items.reduce((acc: number, it: any) => acc + (parseFloat(it.qty) || 0), 0),
        total: items.reduce((acc: number, it: any) => acc + (parseFloat(it.qty) || 0) * (parseFloat(it.cost_price) || 0), 0),
        pendingCount: items.filter((it: any) => !it.product_id).length,
        sourceNoteId: m.source_note_id ?? null,
      };
    });
    setDistributionManifests(mapped);
    setLoadingDistManifests(false);
  };

  // Empresas são buscadas uma vez, independente da aba — a tabela de Notas também usa
  // companyName() pra exibir a coluna Destino.
  useEffect(() => {
    if (companiesList.length === 0 && !loadingCompanies) fetchCompaniesList();
  }, []);

  useEffect(() => {
    if (activeSection === 'distribuicao' && distributionManifests.length === 0 && !loadingDistManifests) fetchDistributionManifests();
  }, [activeSection]);

  const companyName = (id: string | null) => id ? (companiesList.find(c => c.id === id)?.nome_fantasia || '—') : '—';

  const getDistColumnValue = (m: DistributionManifest, key: string): string => {
    switch (key) {
      case 'status':         return DIST_STATUS_META[m.status].label;
      case 'manifestNumber': return m.manifestNumber;
      case 'origin':         return companyName(m.originCompanyId);
      case 'destination':    return companyName(m.destinationCompanyId);
      case 'itemCount':      return String(m.itemCount);
      case 'total':          return fmtBRL(m.total);
      case 'shippingDate':   return m.shippingDate ? fmtDateBR(m.shippingDate) : '—';
      default:               return '—';
    }
  };

  const distNoteNumber = (m: DistributionManifest) => m.sourceNoteId
    ? (reviewNotes.find(n => n.id === m.sourceNoteId)?.noteNumber ?? distNoteNumbers[m.sourceNoteId] ?? '')
    : null;
  const distFilterMatch = (m: DistributionManifest, f: typeof distFilter) =>
    f === 'todos' ? true
      : f === 'registro' ? m.status === 'registro'
      : f === 'enviado' ? m.status === 'pedido_enviado'
      : f === 'aprovado' ? m.status === 'aprovado'
      : m.pendingCount > 0;
  const scopedDistManifests = useMemo(
    () => distributionManifests.filter(m => matchesManifest(scope, m.originCompanyId, m.destinationCompanyId)),
    [distributionManifests, scope],
  );
  const distFilterCounts = useMemo(() => Object.fromEntries(
    (['todos', 'registro', 'enviado', 'aprovado', 'pendencia'] as const).map(f => [f, scopedDistManifests.filter(m => distFilterMatch(m, f)).length]),
  ) as Record<typeof distFilter, number>, [scopedDistManifests]); // eslint-disable-line react-hooks/exhaustive-deps
  const visibleDistManifests = useMemo(() => {
    const q = distSearch.trim().toLowerCase();
    return scopedDistManifests.filter(m => distFilterMatch(m, distFilter) && (!q ||
      m.manifestNumber.toLowerCase().includes(q) ||
      companyName(m.originCompanyId).toLowerCase().includes(q) ||
      companyName(m.destinationCompanyId).toLowerCase().includes(q) ||
      (distNoteNumber(m) || '').toLowerCase().includes(q)
    ));
  }, [scopedDistManifests, distSearch, distFilter, companiesList, distNoteNumbers, reviewNotes]); // eslint-disable-line react-hooks/exhaustive-deps
  const [confirmDeleteDraftId, setConfirmDeleteDraftId] = useState<string | null>(null);
  const [confirmApproveId, setConfirmApproveId]      = useState<string | null>(null);
  const [linkingNote, setLinkingNote]                = useState<ReviewNote | null>(null);
  const [noteSearch, setNoteSearch]                  = useState('');
  const [onlyPendingShortages, setOnlyPendingShortages] = useState(false);

  // Header mobile solto (estilo WhatsApp/Inventory) — menu de ações rápidas
  const [showMobileMenu, setShowMobileMenu] = useState(false);
  const mobileMenuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (mobileMenuRef.current && !mobileMenuRef.current.contains(e.target as Node)) {
        setShowMobileMenu(false);
      }
    }
    if (showMobileMenu) document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [showMobileMenu]);

  // ── Calendário (mesmo padrão do Controle Financeiro) ──────────────────
  const today = useMemo(() => new Date(), []);
  const [calViewDate, setCalViewDate]     = useState(() => new Date());
  const [calSelectedDate, setCalSelectedDate] = useState<Date | null>(null);
  const [calRangeMode, setCalRangeMode]   = useState(false);
  const [calRangeStart, setCalRangeStart] = useState<Date | null>(null);
  const [calRangeEnd, setCalRangeEnd]     = useState<Date | null>(null);
  const [calLegendOpen, setCalLegendOpen] = useState(false);
  const calLegendRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (calLegendRef.current && !calLegendRef.current.contains(e.target as Node)) setCalLegendOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  // Barra de rolagem horizontal flutuante da tabela de notas — fica fixa na base da
  // viewport enquanto a tabela ainda continua abaixo da tela, evitando que o usuário
  // precise descer até o fim de todas as notas para rolar a tabela para os lados.
  const tableScrollRef = useRef<HTMLDivElement>(null);
  const floatScrollRef = useRef<HTMLDivElement>(null);
  const floatScrollInnerRef = useRef<HTMLDivElement>(null);

  // ── Painel de resultados ───────────────────────────────────────────────
  const [resultsPanelTab, setResultsPanelTab] = useState<'resultados' | 'fornecedores'>('resultados');
  const [fornecChartMode, setFornecChartMode] = useState<'markup' | 'valor'>('markup');
  const [showFornecFullscreen, setShowFornecFullscreen] = useState(false);

  // ── Filtro de colunas da tabela (mesmo padrão do Controle Financeiro) ─
  const [columnFiltersEnabled, setColumnFiltersEnabled] = useState(false);
  const [columnFilters, setColumnFilters] = useState<Record<string, Set<string>>>({});
  const [filterOpenKey, setFilterOpenKey] = useState<string | null>(null);
  const [filterPendingSelection, setFilterPendingSelection] = useState<Set<string> | null>(null);
  const [filterSearchQuery, setFilterSearchQuery] = useState('');


  // Abre nota aprovada vinda de "Ir para nota" nas notificações
  useEffect(() => {
    if (!pendingOpenNoteId) return;
    const note = allReviewNotes.find(n => n.id === pendingOpenNoteId);
    if (note) {
      setActiveSection('notas');
      onViewReviewNote(note);
    }
    onPendingOpenNoteHandled?.();
  }, [pendingOpenNoteId]);

  const fetchPickerSuppliers = async () => {
    setLoadingPicker(true);
    const [{ data }, { data: favs }] = await Promise.all([
      supabase.from('suppliers').select('*').order('nome_fantasia,name'),
      supabase.from('finance_favorecidos').select('supplier_id, nome_fiscal').not('supplier_id', 'is', null).order('nome_fiscal'),
    ]);
    setPickerSuppliers((data || []) as EditingSupplier[]);
    const names: Record<string, string[]> = {};
    (favs ?? []).forEach((f: any) => { (names[f.supplier_id] ??= []).push(f.nome_fiscal); });
    setSupplierFavNames(names);
    setLoadingPicker(false);
  };

  // CNPJ/CPF repetido entre fornecedores (cadastros anteriores ao bloqueio no modal).
  const dupSupplierIds = useMemo(() => {
    const byDoc = new Map<string, string[]>();
    pickerSuppliers.forEach(s => {
      const d = (s.documento || '').replace(/\D/g, '');
      if (d.length >= 11) byDoc.set(d, [...(byDoc.get(d) ?? []), s.id]);
    });
    return new Set([...byDoc.values()].filter(ids => ids.length > 1).flat());
  }, [pickerSuppliers]);

  useEffect(() => {
    if (activeSection === 'fornecedores' && pickerSuppliers.length === 0 && !loadingPicker) {
      fetchPickerSuppliers();
    }
  }, [activeSection]);

  const supplierHasDoc = (s: EditingSupplier) => (s.documento || '').replace(/\D/g, '').length > 0;
  const supplierFilterCounts = {
    todos: pickerSuppliers.length,
    favs: pickerSuppliers.filter(s => supplierFavNames[s.id]?.length).length,
    dup: pickerSuppliers.filter(s => dupSupplierIds.has(s.id)).length,
    semdoc: pickerSuppliers.filter(s => !supplierHasDoc(s)).length,
  };
  const filteredSuppliers = pickerSuppliers
    .filter(s => {
      if (supplierFilter === 'favs' && !supplierFavNames[s.id]?.length) return false;
      if (supplierFilter === 'dup' && !dupSupplierIds.has(s.id)) return false;
      if (supplierFilter === 'semdoc' && supplierHasDoc(s)) return false;
      if (!supplierSearch.trim()) return true;
      const q = supplierSearch.toLowerCase();
      const qDigits = supplierSearch.replace(/\D/g, '');
      return (s.nome_fantasia || s.name).toLowerCase().includes(q) ||
        (s.razao_social || '').toLowerCase().includes(q) ||
        (!/[a-z]/i.test(supplierSearch) && qDigits.length >= 3 && (s.documento || '').replace(/\D/g, '').includes(qDigits));
    })
    .sort((x, y) => {
      const { key, dir } = supplierSort;
      if (key === 'favs') return ((supplierFavNames[x.id]?.length ?? 0) - (supplierFavNames[y.id]?.length ?? 0)) * dir;
      const vx = key === 'doc' ? (x.documento || '').replace(/\D/g, '') : (x.nome_fantasia || x.name);
      const vy = key === 'doc' ? (y.documento || '').replace(/\D/g, '') : (y.nome_fantasia || y.name);
      if (!vx !== !vy) return vx ? -1 : 1; // vazios sempre no fim
      return vx.localeCompare(vy, 'pt-BR') * dir;
    });
  const toggleSupplierSort = (key: 'nome' | 'doc' | 'favs') =>
    setSupplierSort(prev => prev.key === key ? { key, dir: prev.dir === 1 ? -1 : 1 } : { key, dir: 1 });
  const SUPPLIER_FILTERS = [
    { key: 'todos', label: 'Todos', short: 'Todos' },
    { key: 'favs', label: 'Com favorecidos', short: 'Com favorecidos' },
    { key: 'dup', label: 'CNPJ repetido', short: 'CNPJ repetido' },
    { key: 'semdoc', label: 'Sem documento', short: 'Sem doc.' },
  ] as const;

  const fetchPickerManufacturers = async () => {
    setLoadingManufacturersPicker(true);
    const { data } = await supabase.from('manufacturers').select('*').order('name');
    setPickerManufacturers((data || []) as Manufacturer[]);
    // Quantos produtos usam cada fabricante — paginado (o Supabase devolve no máx. 1000 linhas por vez).
    const counts: Record<string, number> = {};
    for (let from = 0; ; from += 1000) {
      const { data: rows } = await supabase.from('products').select('manufacturer_id').not('manufacturer_id', 'is', null).range(from, from + 999);
      (rows ?? []).forEach((r: any) => { counts[r.manufacturer_id] = (counts[r.manufacturer_id] ?? 0) + 1; });
      if (!rows || rows.length < 1000) break;
    }
    setManufacturerProductCounts(counts);
    setLoadingManufacturersPicker(false);
  };

  useEffect(() => {
    if (activeSection === 'fabricantes' && pickerManufacturers.length === 0 && !loadingManufacturersPicker) {
      fetchPickerManufacturers();
    }
  }, [activeSection]);

  const manufacturerFilterCounts = {
    todos: pickerManufacturers.length,
    ativos: pickerManufacturers.filter(m => m.active).length,
    inativos: pickerManufacturers.filter(m => !m.active).length,
    semcnpj: pickerManufacturers.filter(m => !(m.cnpj || '').replace(/\D/g, '')).length,
  };
  const filteredManufacturers = pickerManufacturers
    .filter(m => {
      if (manufacturerFilter === 'ativos' && !m.active) return false;
      if (manufacturerFilter === 'inativos' && m.active) return false;
      if (manufacturerFilter === 'semcnpj' && (m.cnpj || '').replace(/\D/g, '')) return false;
      if (!manufacturerSearch.trim()) return true;
      const q = manufacturerSearch.toLowerCase();
      const qDigits = manufacturerSearch.replace(/\D/g, '');
      return m.name.toLowerCase().includes(q) || m.prefix.includes(q) ||
        (!/[a-z]/i.test(manufacturerSearch) && qDigits.length >= 3 && (m.cnpj || '').replace(/\D/g, '').includes(qDigits));
    })
    .sort((x, y) => {
      const { key, dir } = manufacturerSort;
      if (key === 'produtos') return ((manufacturerProductCounts[x.id] ?? 0) - (manufacturerProductCounts[y.id] ?? 0)) * dir;
      if (key === 'prefixo') return x.prefix.localeCompare(y.prefix) * dir;
      return x.name.localeCompare(y.name, 'pt-BR') * dir;
    });
  const toggleManufacturerSort = (key: 'nome' | 'prefixo' | 'produtos') =>
    setManufacturerSort(prev => prev.key === key ? { key, dir: prev.dir === 1 ? -1 : 1 } : { key, dir: 1 });
  const MANUFACTURER_FILTERS = [
    { key: 'todos', label: 'Todos' },
    { key: 'ativos', label: 'Ativos' },
    { key: 'inativos', label: 'Inativos' },
    { key: 'semcnpj', label: 'Sem CNPJ' },
  ] as const;
  const nextManufacturerCode = (m: Manufacturer) => `7816-${m.prefix}-${String(m.next_seq ?? 1).padStart(5, '0')}`;

  useEffect(() => {
    (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;
      const { data } = await supabase
        .from('usuarios')
        .select('role')
        .eq('auth_user_id', user.id)
        .maybeSingle();
      setCanManageManufacturers(data?.role === 'admin' || data?.role === 'gerente');
    })();
  }, []);

  // Notas "cruas" da seção ativa (Notas), antes de filtro de período/busca/coluna —
  // usadas para marcar os pontinhos do calendário do mês inteiro.
  const sectionNotesRaw = reviewNotes;

  const itemMatchesSearch = (item: any, q: string) =>
    (item.supplier_code || '').toLowerCase().includes(q) ||
    (item.original_description || '').toLowerCase().includes(q) ||
    (item.name || '').toLowerCase().includes(q) ||
    (item.ean || '').toLowerCase().includes(q) ||
    (item.sku || '').toLowerCase().includes(q);

  // Termo a levar para dentro da nota. Vazio quando a nota foi achada pelo fornecedor/número e
  // nenhum item bate — senão ela abriria com a tabela vazia.
  const itemSearchFor = (note: ReviewNote): string => {
    const term = noteSearch.trim();
    const q = term.toLowerCase();
    if (!q || (note.noteNumber || '').toLowerCase() === q) return '';
    return (note.items || []).some((item: any) => itemMatchesSearch(item, q)) ? term : '';
  };

  const filterNotesBySearch = (notes: ReviewNote[]) => {
    const q = noteSearch.trim().toLowerCase();
    if (!q) return notes;
    return notes.filter(note =>
      (note.supplierName || '').toLowerCase().includes(q) ||
      (note.noteNumber || '').toLowerCase().includes(q) ||
      (note.fileName || '').toLowerCase().includes(q) ||
      (note.items || []).some((item: any) => itemMatchesSearch(item, q))
    );
  };

  const filterNotesByPeriod = (notes: ReviewNote[]) => notes.filter(note => {
    const d = notePeriodIso(note);
    if (!d) return false; // sem data de recebimento nem de criação — não há como posicioná-la no período
    if (calRangeStart && calRangeEnd) return d >= toIsoDay(calRangeStart) && d <= toIsoDay(calRangeEnd);
    if (calSelectedDate) return d === toIsoDay(calSelectedDate);
    const monthPrefix = `${calViewDate.getFullYear()}-${String(calViewDate.getMonth() + 1).padStart(2, '0')}`;
    return d.startsWith(monthPrefix);
  });

  const getColumnValue = (note: ReviewNote, key: string): string => {
    switch (key) {
      case 'status':         return STATUS_META[getNoteStatus(note)].label;
      case 'destino':        return companyName(note.companyId ?? null);
      case 'noteNumber':     return note.noteNumber || '—';
      case 'supplierName':   return note.supplierName || '—';
      case 'receivedDate':   return note.receivedDate ? fmtDateBR(note.receivedDate) : note.timestamp;
      case 'itemCount':      return String(note.itemCount);
      case 'verifiedCount':  return `${note.verifiedCount}/${note.itemCount}`;
      case 'total':          return fmtBRL(noteTotal(note));
      case 'finance':        return note.finance_transaction_id ? 'Vinculada' : 'Não vinculada';
      default:               return '—';
    }
  };

  // Faltas a revisar ignoram o período: a pendência pode estar em nota de outro mês.
  const shortageNotes = sectionNotesRaw.filter(n => countPendingShortages(n.items) > 0);
  const periodSearchedNotes = filterNotesBySearch(onlyPendingShortages ? shortageNotes : filterNotesByPeriod(sectionNotesRaw));

  const getColumnUniqueValues = (key: string): string[] => {
    const vals = new Set<string>();
    periodSearchedNotes.forEach(n => vals.add(getColumnValue(n, key)));
    return Array.from(vals).sort();
  };

  const applyColumnFilters = (notes: ReviewNote[]) => {
    if (!columnFiltersEnabled) return notes;
    return notes.filter(n => Object.entries(columnFilters).every(([key, set]) => set.size === 0 || set.has(getColumnValue(n, key))));
  };

  const visibleNotes = activeSection === 'rascunhos' ? [] : applyColumnFilters(periodSearchedNotes);

  const shortageFilterButton = (shortageNotes.length > 0 || onlyPendingShortages) && (
    <button
      onClick={() => setOnlyPendingShortages(v => !v)}
      aria-pressed={onlyPendingShortages}
      title="Mostra as notas com faltas a revisar de todos os períodos"
      className={cn(
        'h-9 md:h-7 self-start flex items-center gap-1.5 px-3 md:px-2.5 rounded-full md:rounded-none text-[10.5px] font-extrabold uppercase tracking-[0.05em] border whitespace-nowrap transition-all active:scale-[0.97]',
        onlyPendingShortages
          ? 'bg-amber-500 text-[#1A1A0E] border-amber-600'
          : 'bg-amber-500/10 border-amber-500/40 text-amber-800 dark:text-amber-300 hover:bg-amber-500/20',
      )}
    >
      <AlertTriangle size={12} />
      Faltas a revisar
      <span className="font-black">{shortageNotes.length}</span>
      {onlyPendingShortages && <X size={12} />}
    </button>
  );

  useEffect(() => {
    const tableScroll = tableScrollRef.current;
    const floatBar = floatScrollRef.current;
    const floatInner = floatScrollInnerRef.current;
    if (!tableScroll || !floatBar || !floatInner) return;

    let syncing = false;

    const layout = () => {
      const rect = tableScroll.getBoundingClientRect();
      floatBar.style.left = `${rect.left}px`;
      floatBar.style.width = `${rect.width}px`;
      floatInner.style.width = `${tableScroll.scrollWidth}px`;

      const needsHScroll = tableScroll.scrollWidth > tableScroll.clientWidth + 1;
      const tableBottomBelowViewport = rect.bottom > window.innerHeight;
      const tableIsOnScreen = rect.top < window.innerHeight && rect.bottom > 0;
      const shouldShow = needsHScroll && tableIsOnScreen && tableBottomBelowViewport;
      floatBar.style.opacity = shouldShow ? '1' : '0';
      floatBar.style.pointerEvents = shouldShow ? 'auto' : 'none';
    };

    const onTableScroll = () => {
      if (syncing) return;
      syncing = true;
      floatBar.scrollLeft = tableScroll.scrollLeft;
      syncing = false;
    };
    const onFloatScroll = () => {
      if (syncing) return;
      syncing = true;
      tableScroll.scrollLeft = floatBar.scrollLeft;
      syncing = false;
    };

    tableScroll.addEventListener('scroll', onTableScroll);
    floatBar.addEventListener('scroll', onFloatScroll);
    window.addEventListener('scroll', layout, { passive: true });
    window.addEventListener('resize', layout);
    const resizeObserver = new ResizeObserver(layout);
    resizeObserver.observe(tableScroll);

    layout();

    return () => {
      tableScroll.removeEventListener('scroll', onTableScroll);
      floatBar.removeEventListener('scroll', onFloatScroll);
      window.removeEventListener('scroll', layout);
      window.removeEventListener('resize', layout);
      resizeObserver.disconnect();
    };
  }, [activeSection, visibleNotes.length]);

  const confirmNote = confirmApproveId ? reviewNotes.find(n => n.id === confirmApproveId) : null;

  const tableColumns = TABLE_COLUMNS_BASE;

  const openFilter = (key: string) => {
    const current = columnFilters[key];
    setFilterPendingSelection(new Set(current && current.size > 0 ? current : getColumnUniqueValues(key)));
    setFilterOpenKey(key);
    setFilterSearchQuery('');
  };
  const closeFilter = () => { setFilterOpenKey(null); setFilterPendingSelection(null); setFilterSearchQuery(''); };
  const confirmFilter = (key: string) => {
    setColumnFilters(prev => {
      const nxt = { ...prev };
      const sel = filterPendingSelection ?? new Set<string>();
      if (sel.size === 0) delete nxt[key]; else nxt[key] = sel;
      return nxt;
    });
    closeFilter();
  };

  // ── Calendário: células do mês exibido + marcação de dias com nota recebida ─
  const calDays = useMemo(() => {
    const year = calViewDate.getFullYear(), month = calViewDate.getMonth();
    const firstDow = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const daysInPrevMonth = new Date(year, month, 0).getDate();
    // Pontinhos do calendário: nota recebida (aba Notas) ou manifesto enviado na data (aba
    // Distribuição) — a mesma grade de calendário é reutilizada pelas duas seções.
    const enviados = scopedDistManifests.filter(m => m.status !== 'registro' && m.shippingDate);
    const notesByDay = activeSection === 'distribuicao'
      ? new Set(enviados.map(m => m.shippingDate!.slice(0, 10)))
      : new Set(sectionNotesRaw.map(noteDateIso).filter(Boolean) as string[]);
    const pendByDay = activeSection === 'distribuicao'
      ? new Set(enviados.filter(m => m.pendingCount > 0).map(m => m.shippingDate!.slice(0, 10)))
      : new Set<string>();
    const cells: { day: number; type: 'prev' | 'curr' | 'next'; hasNote: boolean; hasPend?: boolean }[] = [];
    for (let i = firstDow - 1; i >= 0; i--) cells.push({ day: daysInPrevMonth - i, type: 'prev', hasNote: false });
    for (let d = 1; d <= daysInMonth; d++) {
      const iso = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      cells.push({ day: d, type: 'curr', hasNote: notesByDay.has(iso), hasPend: pendByDay.has(iso) });
    }
    let n = 1;
    while (cells.length < 42) cells.push({ day: n++, type: 'next', hasNote: false });
    return cells;
  }, [calViewDate, sectionNotesRaw, activeSection, scopedDistManifests]);

  const calMonthLabel = calViewDate.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });

  // ── Stats do painel de Resultados — mesmo recorte de período/busca/coluna da tabela,
  // mas só considera notas com selo de Aprovado ────────────────────────────────────
  const approvedVisibleNotes = useMemo(() => visibleNotes.filter(n => getNoteStatus(n) === 'aprovada'), [visibleNotes]);
  const statTotalNotas = approvedVisibleNotes.length;
  const statValorTotal = approvedVisibleNotes.reduce((acc, n) => acc + noteTotal(n), 0);
  const statMarkup = useMemo(() => {
    let cost = 0, sell = 0;
    approvedVisibleNotes.forEach(n => { const cs = noteCostSell(n); cost += cs.cost; sell += cs.sell; });
    return cost > 0 ? ((sell - cost) / cost * 100) : null;
  }, [approvedVisibleNotes]);
  const statFornecedores = new Set(approvedVisibleNotes.map(n => n.supplierName).filter(Boolean)).size;

  // ── Sub-aba Fornecedores do painel de Resultados: mesmo recorte que a aba "Resultados"
  // (approvedVisibleNotes — período do calendário + busca + filtros de coluna + só aprovadas),
  // agrupado por fornecedor, com o valor de cada barra alternando entre markup % e valor R$ ─
  const fornecPerSupplier = useMemo(() => {
    const map = new Map<string, { cost: number; sell: number; total: number }>();
    approvedVisibleNotes.forEach(n => {
      const name = n.supplierName || 'Sem fornecedor';
      const cs = noteCostSell(n);
      const entry = map.get(name) || { cost: 0, sell: 0, total: 0 };
      entry.cost += cs.cost;
      entry.sell += cs.sell;
      entry.total += noteTotal(n);
      map.set(name, entry);
    });
    return Array.from(map.entries()).map(([name, { cost, sell, total }]) => ({
      name,
      total,
      markup: cost > 0 ? ((sell - cost) / cost * 100) : null,
    }));
  }, [approvedVisibleNotes]);

  const fornecChartData = useMemo(() => {
    if (fornecChartMode === 'valor') {
      return fornecPerSupplier.map(f => ({ name: f.name, value: f.total })).sort((a, b) => b.value - a.value);
    }
    return fornecPerSupplier.filter(f => f.markup !== null).map(f => ({ name: f.name, value: f.markup as number })).sort((a, b) => b.value - a.value);
  }, [fornecPerSupplier, fornecChartMode]);
  const fornecMaxValue = Math.max(1, ...fornecChartData.map(f => f.value));
  const fornecTotalCount = fornecPerSupplier.length;

  // ── Cards de loja do painel de Resultados da Distribuição — filtra por período do
  // calendário usando shipping_date (data de negócio, não o sent_at técnico — ver Etapa 5
  // do plano) e só considera manifestos já enviados (Registro não movimentou nada ainda).
  const sentManifestsInPeriod = useMemo(() => {
    return scopedDistManifests.filter(m => {
      if (m.status === 'registro' || !m.shippingDate) return false;
      const d = m.shippingDate.slice(0, 10);
      if (calRangeStart && calRangeEnd) return d >= toIsoDay(calRangeStart) && d <= toIsoDay(calRangeEnd);
      if (calSelectedDate) return d === toIsoDay(calSelectedDate);
      const monthPrefix = `${calViewDate.getFullYear()}-${String(calViewDate.getMonth() + 1).padStart(2, '0')}`;
      return d.startsWith(monthPrefix);
    });
  }, [scopedDistManifests, calRangeStart, calRangeEnd, calSelectedDate, calViewDate]);

  const distCompanyStats = useMemo(() => {
    const stats: Record<string, { out: number; outQty: number; in: number; inQty: number }> = {};
    companiesList.forEach(c => { stats[c.id] = { out: 0, outQty: 0, in: 0, inQty: 0 }; });
    sentManifestsInPeriod.forEach(m => {
      if (stats[m.originCompanyId]) {
        stats[m.originCompanyId].out += m.total;
        stats[m.originCompanyId].outQty += m.totalQty;
      }
      if (m.destinationCompanyId && stats[m.destinationCompanyId]) {
        stats[m.destinationCompanyId].in += m.total;
        stats[m.destinationCompanyId].inQty += m.totalQty;
      }
    });
    return stats;
  }, [sentManifestsInPeriod, companiesList]);

  const [showDistResultsExpanded, setShowDistResultsExpanded] = useState(false);

  const showCalendarResultsPanel = activeSection === 'notas' || activeSection === 'distribuicao';

  return (
    <div className="space-y-4 md:space-y-3">
      {/* Abas — Desktop: penduradas direto no cabeçalho do site (o título já fica nele).
          -mx-7/-mt-5 desfazem o padding do conteúdo pra colar na barra e no menu lateral. */}
      <div className="hidden md:block sticky top-11 z-20 -ml-7 -mt-5 w-max max-w-[calc(100%+1.75rem)]">
        <div className="flex overflow-x-auto [scrollbar-width:none]">
          {([
            { key: 'notas', label: 'Notas', count: reviewNotes.length },
            { key: 'distribuicao', label: 'Distribuição', count: scopedDistManifests.filter(m => m.status === 'registro').length },
            { key: 'dicionario', label: 'Dicionário', count: 0 },
            { key: 'fornecedores', label: 'Fornecedores', count: 0 },
            { key: 'fabricantes', label: 'Fabricantes', count: 0 },
            { key: 'rascunhos', label: 'Rascunhos', count: bulkDrafts?.length ?? 0 },
          ] as const).map((tab, i, arr) => {
            const HEADER_TAB_LABEL_MAX = 12;
            const label = tab.label.length > HEADER_TAB_LABEL_MAX
              ? tab.label.slice(0, HEADER_TAB_LABEL_MAX - 1) + '…'
              : tab.label;
            const active = activeSection === tab.key;
            return (
              <button
                key={tab.key}
                title={tab.label}
                onClick={() => setActiveSection(tab.key)}
                className={cn(
                  'min-w-[112px] h-8 px-3.5 flex items-center justify-center gap-1.5 shrink-0',
                  'bg-[#FBF35E] dark:bg-[#252520] border border-t-0 border-[#D9CF45] dark:border-white/[0.08]',
                  i === 0 ? 'border-l-0' : '-ml-px',
                  'text-[11px] font-extrabold uppercase tracking-[0.05em] text-[#1A1A0E] dark:text-[#F2F0E3]',
                  active
                    ? 'shadow-[inset_0_6px_8px_-5px_rgba(26,26,10,0.35),inset_0_-3px_0_#D81E1E] dark:shadow-[inset_0_6px_8px_-5px_rgba(0,0,0,0.55),inset_0_-3px_0_#D81E1E]'
                    : 'shadow-[inset_0_6px_8px_-5px_rgba(26,26,10,0.35)] dark:shadow-[inset_0_6px_8px_-5px_rgba(0,0,0,0.55)]',
                  'transition-transform duration-150 active:scale-[0.97]',
                )}
              >
                <span className={cn('truncate transition-opacity', active ? 'opacity-100' : 'opacity-55 hover:opacity-85')}>{label}</span>
                {tab.count > 0 && (
                  <span className="text-[9px] font-black px-1.5 py-px rounded-full bg-[rgba(26,26,10,0.12)] dark:bg-white/10 shrink-0">
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* ── MOBILE LAYOUT ─────────────────────────────────────────────────── */}
      <div className="md:hidden space-y-4">

        {/* Header solto — estilo WhatsApp/Inventory, sem moldura amarela */}
        <div className="flex items-center justify-between">
          <div className="relative" ref={mobileMenuRef}>
            <button
              onClick={() => setShowMobileMenu(v => !v)}
              title="Mais opções"
              className="w-[38px] h-[38px] rounded-full bg-[#1A1A0E]/[0.07] dark:bg-white/[0.07] border border-[#1A1A0E]/[0.08] dark:border-white/[0.08] flex items-center justify-center text-[#1A1A0E] dark:text-[#F2F0E3] active:scale-95 transition-transform"
            >
              <MoreVertical size={18} />
            </button>
            <AnimatePresence>
              {showMobileMenu && (
                <motion.div
                  initial={{ opacity: 0, y: -6, scale: 0.96 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -6, scale: 0.96 }}
                  transition={{ duration: 0.15, ease: [0.23, 1, 0.32, 1] }}
                  className="absolute left-0 top-[calc(100%+8px)] z-50 min-w-[200px] rounded-2xl border border-[#E0D8BF] dark:border-white/[0.1] bg-[#FDFAF0] dark:bg-[#252520] shadow-xl shadow-black/10 dark:shadow-black/30 overflow-hidden"
                >
                  <button
                    onClick={() => { setShowMobileMenu(false); onManualNoteClick(); }}
                    className="w-full flex items-center gap-2.5 px-4 py-3 text-left text-[11px] font-black uppercase tracking-widest text-[#1A1A0E] dark:text-[#F2F0E3] hover:bg-[#1A1A0E]/[0.04] dark:hover:bg-white/[0.04] transition-colors"
                  >
                    <FileText size={14} className="text-[#D81E1E]" />
                    Inserir Manualmente
                  </button>
                  <div className="mx-3 h-px bg-[#1A1A0E]/[0.06] dark:bg-white/[0.06]" />
                  <button
                    onClick={() => { setShowMobileMenu(false); onImportClick(); }}
                    disabled={importing}
                    className="w-full flex items-center gap-2.5 px-4 py-3 text-left text-[11px] font-black uppercase tracking-widest text-[#1A1A0E] dark:text-[#F2F0E3] hover:bg-[#1A1A0E]/[0.04] dark:hover:bg-white/[0.04] transition-colors disabled:opacity-50"
                  >
                    <Download size={14} className="text-[#D81E1E]" />
                    Executar Importação
                  </button>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          <button
            onClick={onManualNoteClick}
            title="Inserir Manualmente"
            className="w-[38px] h-[38px] rounded-full bg-[#D81E1E] text-white flex items-center justify-center active:scale-95 transition-transform shadow-lg shadow-[#D81E1E]/25"
          >
            <Plus size={19} />
          </button>
        </div>

        <h1 className="text-[32px] font-black text-[#1A1A0E] dark:text-[#F2F0E3] tracking-tight leading-[1.05]">Entrada de Mercadoria</h1>

        {/* Abas — pills sólidas, mesmo padrão do Inventory */}
        <div className="flex gap-2 overflow-x-auto scrollbar-none pb-0.5">
          {([
            { key: 'notas'  as const, label: 'Notas',  count: reviewNotes.length },
            { key: 'distribuicao' as const, label: 'Distribuição', count: scopedDistManifests.filter(m => m.status === 'registro').length },
            { key: 'dicionario' as const, label: 'Dicionário', count: 0 },
            { key: 'fornecedores' as const, label: 'Fornecedores', count: 0 },
            { key: 'fabricantes' as const, label: 'Fabricantes', count: 0 },
            { key: 'rascunhos' as const, label: 'Rascunhos', count: bulkDrafts?.length ?? 0 },
          ]).map(tab => (
            <button
              key={tab.key}
              onClick={() => setActiveSection(tab.key)}
              className={cn(
                'flex-shrink-0 flex items-center gap-1.5 px-[17px] py-[9px] rounded-full text-[11px] font-extrabold uppercase tracking-wide border transition-colors active:scale-[0.97]',
                activeSection === tab.key
                  ? 'bg-[#1A1A0E] text-[#FFE500] border-transparent dark:bg-[#FFE500] dark:text-[#1A1A0E]'
                  : 'bg-[#1A1A0E]/[0.055] text-[#1A1A0E]/55 dark:bg-white/[0.055] dark:text-white/50 border-[#1A1A0E]/[0.08] dark:border-white/[0.08]'
              )}
            >
              {tab.label}
              {tab.count > 0 && (
                <span className={cn(
                  'text-[9px] font-black px-1.5 py-0.5 rounded-full',
                  activeSection === tab.key
                    ? 'bg-white/20 text-inherit'
                    : 'bg-[#1A1A0E]/10 dark:bg-white/10 text-[#1A1A0E]/40 dark:text-white/35'
                )}>
                  {tab.count}
                </span>
              )}
            </button>
          ))}
        </div>

        {activeSection === 'notas' && (<>
          {/* Ações rápidas */}
          <div className="grid grid-cols-2 gap-3">
            <button
              onClick={onManualNoteClick}
              className="bg-[#FDFAF0] dark:bg-[#252520] border border-[#E0D8BF] dark:border-white/[0.08] rounded-[18px] p-3.5 flex items-center gap-2.5 active:scale-[0.97] transition-transform"
            >
              <div className="w-[34px] h-[34px] rounded-[10px] bg-[#1A1A0E]/[0.07] dark:bg-white/[0.07] flex items-center justify-center text-[#1A1A0E] dark:text-[#F2F0E3] shrink-0">
                <FileText size={16} />
              </div>
              <span className="text-[11.5px] font-black text-[#1A1A0E] dark:text-[#F2F0E3] leading-tight tracking-tight text-left">Inserir<br/>Manualmente</span>
            </button>

            <button
              onClick={onImportClick}
              disabled={importing}
              className="bg-[#FDFAF0] dark:bg-[#252520] border border-[#E0D8BF] dark:border-white/[0.08] rounded-[18px] p-3.5 flex items-center gap-2.5 active:scale-[0.97] transition-transform disabled:opacity-50"
            >
              <div className="w-[34px] h-[34px] rounded-[10px] bg-[#D81E1E]/10 flex items-center justify-center text-[#D81E1E] shrink-0">
                <Download size={16} />
              </div>
              <span className="text-[11.5px] font-black text-[#1A1A0E] dark:text-[#F2F0E3] leading-tight tracking-tight text-left">Executar<br/>Importação</span>
            </button>
          </div>

          {/* Busca */}
          <div className="relative flex items-center gap-2 bg-[#FAF7EE] dark:bg-[#252520] border border-[#1A1A0E]/[0.06] dark:border-white/[0.06] rounded-2xl px-3.5 py-2.5">
            <Search size={14} className="text-[#1A1A0E]/28 dark:text-white/25 shrink-0" />
            <input
              type="text"
              value={noteSearch}
              onChange={e => setNoteSearch(e.target.value)}
              placeholder="Buscar por fornecedor, EAN, código…"
              className="bg-transparent border-none outline-none text-[13px] font-medium text-[#1A1A0E] dark:text-[#F2F0E3] placeholder:text-[#1A1A0E]/28 dark:placeholder:text-white/25 w-full"
            />
            {noteSearch && (
              <button onClick={() => setNoteSearch('')} className="shrink-0 text-[#1A1A0E]/30 dark:text-white/30">
                <X size={13} />
              </button>
            )}
          </div>

          {shortageFilterButton}

          {/* Contador — mesmo padrão da linha "Produtos cadastrados" do Inventory */}
          <div className="flex items-center justify-between pb-2.5 border-b border-[#1A1A0E]/[0.08] dark:border-white/[0.08]">
            <div className="flex items-center gap-2.5">
              <div className="w-[28px] h-[28px] rounded-[9px] bg-[#D81E1E]/10 dark:bg-[#D81E1E]/[0.13] flex items-center justify-center text-[#D81E1E]">
                <FileText size={14} />
              </div>
              <span className="text-[13px] font-extrabold text-[#1A1A0E] dark:text-[#F2F0E3]">Notas na fila</span>
            </div>
            <span className="text-[13px] font-black text-[#1A1A0E]/45 dark:text-white/45">{visibleNotes.length}</span>
          </div>

          {/* Mobile notes list */}
          {visibleNotes.length === 0 ? (
            <div className="flex items-center gap-4 bg-[#FDFAF0] dark:bg-[#252520] border border-dashed border-[#E0D8BF] dark:border-white/[0.08] rounded-[18px] p-5">
              <div className="w-11 h-11 bg-[#1A1A0E]/[0.04] dark:bg-white/[0.04] rounded-[12px] flex items-center justify-center shrink-0">
                <ClipboardList size={22} className="text-[#1A1A0E]/20 dark:text-white/20" />
              </div>
              <div>
                <p className="text-xs font-black text-[#1A1A0E]/45 dark:text-white/35 uppercase tracking-[0.06em]">
                  Sem Notas
                </p>
                <p className="text-[11px] text-[#1A1A0E]/28 dark:text-white/22 mt-0.5 leading-relaxed">
                  Notas criadas ou importadas aparecerão aqui.
                </p>
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              {visibleNotes.map(note => {
                const status = getNoteStatus(note);
                const meta = STATUS_META[status];
                return (
                <div
                  key={note.id}
                  onClick={() => (onViewMobile ?? onViewReviewNote)(note, itemSearchFor(note))}
                  className="bg-[#FDFAF0] dark:bg-[#252520] border border-[#E0D8BF] dark:border-white/[0.08] rounded-[20px] p-3.5 flex items-center gap-3 cursor-pointer active:scale-[0.98] transition-transform"
                >
                  {/* Avatar */}
                  <div className={cn('w-12 h-12 rounded-full flex items-center justify-center shrink-0', meta.bg, meta.fg)}>
                    <StatusIcon status={status} size={22} />
                  </div>

                  {/* Content */}
                  <div className="flex-1 min-w-0 flex flex-col gap-1">
                    <p className="text-[12px] font-black text-[#1A1A0E] dark:text-[#F2F0E3] uppercase tracking-[0.04em] truncate">
                      {note.supplierName
                        ? `${note.supplierName} — ${note.receivedDate ? fmtDateBR(note.receivedDate) : note.timestamp}`
                        : note.fileName}
                    </p>
                    <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#1A1A0E]/40 dark:text-white/35">
                      <span className="truncate">{note.supplierName || '—'}</span>
                      <span className="text-[#1A1A0E]/18 dark:text-white/18">·</span>
                      <span className="whitespace-nowrap shrink-0">{note.receivedDate ? fmtDateBR(note.receivedDate) : note.timestamp}</span>
                    </div>
                    <span className="self-start max-w-full truncate bg-[#1A1A0E]/[0.05] dark:bg-white/[0.08] rounded-[6px] px-2 py-0.5 text-[11px] font-mono font-bold text-[#1A1A0E]/50 dark:text-white/50 tracking-[0.04em]">
                      {note.noteNumber || note.fileName}
                    </span>
                    <PendingShortagesBadge count={countPendingShortages(note.items)} />
                  </div>

                  {/* Right — badge + botão aprovar */}
                  <div className="flex flex-col items-end justify-between gap-2 shrink-0 self-stretch py-0.5">
                    <span className={cn(
                      'text-[12px] font-black px-2.5 py-1 rounded-full',
                      note.verifiedCount === note.itemCount && note.itemCount > 0
                        ? 'bg-[rgba(52,211,153,0.15)] text-[#0A7A55] dark:text-[#34D399]'
                        : 'bg-[#D97706] text-white'
                    )}>
                      {String(note.verifiedCount).padStart(2, '0')}/{String(note.itemCount).padStart(2, '0')}
                    </span>
                    {status !== 'aprovada' && (
                      <button
                        onClick={e => { e.stopPropagation(); setConfirmApproveId(note.id); }}
                        className="w-7 h-7 rounded-full bg-[rgba(52,211,153,0.15)] text-[#0A7A55] dark:text-[#34D399] flex items-center justify-center active:scale-90 transition-transform"
                      >
                        <CheckCircle2 size={14} />
                      </button>
                    )}
                  </div>
                </div>
              );})}
            </div>
          )}
        </>)}

        {activeSection === 'distribuicao' && (
          <div className="flex flex-col items-center justify-center py-14 text-center px-4">
            <div className="w-14 h-14 bg-[#1A1A0E]/[0.05] dark:bg-white/[0.05] rounded-2xl flex items-center justify-center mb-3">
              <Truck size={26} className="text-[#1A1A0E]/25 dark:text-white/25" />
            </div>
            <p className="text-xs font-black text-[#1A1A0E]/45 dark:text-white/35 uppercase tracking-[0.08em]">Disponível apenas no desktop</p>
            <p className="text-[11px] text-[#1A1A0E]/28 dark:text-white/22 mt-1 leading-relaxed max-w-[240px]">
              A aba Distribuição ainda não tem uma versão mobile — acesse pelo computador.
            </p>
          </div>
        )}

        {activeSection === 'rascunhos' && (
          <div className="space-y-3">
            {(!bulkDrafts || bulkDrafts.length === 0) ? (
              <div className="flex flex-col items-center justify-center py-10 text-[#1A1A0E]/20 dark:text-white/20">
                <ClipboardList size={36} className="mb-3 opacity-40" />
                <p className="text-xs font-black uppercase tracking-widest">Nenhum rascunho</p>
              </div>
            ) : bulkDrafts.map(draft => (
              <div key={draft.id} className="bg-[#FDFAF0] dark:bg-[#252520] border border-[#E0D8BF] dark:border-white/[0.08] rounded-[18px] p-4 space-y-3">
                <div>
                  <p className="text-[10px] font-black text-emerald-600 dark:text-emerald-400 uppercase tracking-[0.2em] mb-0.5">Rascunho · Lista</p>
                  <p className="text-sm font-black text-[#1A1A0E] dark:text-[#F2F0E3] truncate">{draft.file_name || 'Rascunho sem nome'}</p>
                  <p className="text-xs text-[#1A1A0E]/40 dark:text-white/35 mt-0.5">{draft.item_count || 0} produto(s)</p>
                </div>
                <div className="flex gap-2">
                  <button onClick={() => onApproveBulkDraft?.(draft.id, draft.items || [])}
                    className="flex-1 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/20 py-2.5 rounded-[14px] font-black text-xs flex items-center justify-center gap-1.5 uppercase tracking-wider active:scale-95 transition-all">
                    <CheckCircle2 size={14} /> Aprovar
                  </button>
                  <button onClick={() => setConfirmDeleteDraftId(draft.id)}
                    className="px-4 py-2.5 rounded-[14px] font-black text-xs bg-red-500/10 text-red-600 dark:text-red-400 border border-red-500/20 active:scale-95 transition-all uppercase tracking-wider">
                    Excluir
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {activeSection === 'dicionario' && (
          <SupplierDictionary embedded isOpen onClose={() => {}} setNotification={setNotification} />
        )}

        {activeSection === 'fornecedores' && (
          <div className="space-y-2">
            <div className="flex items-center gap-1.5">
              <div className="relative flex-1">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-on-surface/30 pointer-events-none" />
                <input
                  type="text"
                  value={supplierSearch}
                  onChange={e => setSupplierSearch(e.target.value)}
                  placeholder="Nome ou CNPJ..."
                  className="w-full h-[34px] bg-white dark:bg-[#1E1E18] border border-[#E0D8BF] dark:border-white/[0.10] pl-9 pr-3 text-sm font-semibold text-on-surface placeholder:text-on-surface/30 placeholder:font-medium caret-[#D81E1E] outline-none focus:!border-[#D81E1E]"
                />
              </div>
              <button
                onClick={() => { setEditingSupplier(null); setShowAddSupplier(true); }}
                className="w-[34px] h-[34px] bg-primary text-white flex items-center justify-center shrink-0 active:scale-[0.95] transition-transform"
              >
                <Plus size={16} strokeWidth={3} />
              </button>
            </div>
            <div className="flex gap-1 overflow-x-auto pb-0.5">
              {SUPPLIER_FILTERS.map(f => (
                <button
                  key={f.key}
                  onClick={() => setSupplierFilter(f.key)}
                  className={cn(
                    'h-[26px] shrink-0 flex items-center gap-1 px-2.5 border text-[10px] font-extrabold uppercase tracking-[0.05em] whitespace-nowrap',
                    supplierFilter === f.key
                      ? 'bg-primary border-primary text-white'
                      : 'bg-white dark:bg-[#1E1E18] border-[#E0D8BF] dark:border-white/[0.10] text-on-surface/45',
                  )}
                >
                  {f.short} {supplierFilterCounts[f.key]}
                </button>
              ))}
            </div>
            {loadingPicker ? (
              <div className="flex items-center justify-center py-10">
                <Loader2 size={18} className="animate-spin text-on-surface/30" />
              </div>
            ) : filteredSuppliers.length === 0 ? (
              <p className="text-sm text-on-surface/30 text-center py-10">
                {supplierSearch || supplierFilter !== 'todos' ? 'Nenhum fornecedor encontrado.' : 'Nenhum fornecedor cadastrado.'}
              </p>
            ) : (
              <div className="border border-[#E0D8BF] dark:border-white/[0.10]">
                {filteredSuppliers.map((s, idx) => {
                  const displayName = s.nome_fantasia || s.name;
                  const subtitle = s.razao_social && s.razao_social !== displayName ? s.razao_social : null;
                  const favCount = supplierFavNames[s.id]?.length ?? 0;
                  const isDup = dupSupplierIds.has(s.id);
                  return (
                    <button
                      key={s.id}
                      onClick={() => { setEditingSupplier(s); setShowAddSupplier(true); }}
                      className={cn(
                        'w-full text-left flex items-center gap-2.5 px-2.5 py-2 border-b border-[#E0D8BF] dark:border-white/[0.10] last:border-b-0 active:bg-[#FFF8D0] dark:active:bg-[#FFE500]/[0.06]',
                        idx % 2 === 0 ? 'bg-white dark:bg-[#1E1E18]' : 'bg-[#FAF7EE] dark:bg-[#1A1A15]',
                      )}
                    >
                      <span className="w-[30px] h-[30px] flex items-center justify-center shrink-0 bg-[#D81E1E]/[0.08] text-[#D81E1E]">
                        <Building2 size={14} />
                      </span>
                      <span className="flex-1 min-w-0">
                        <span className="block text-[13px] font-extrabold text-on-surface truncate">{displayName}</span>
                        {subtitle && <span className="block text-[10.5px] font-semibold text-on-surface/45 truncate">{subtitle}</span>}
                        <span className="mt-0.5 flex items-center gap-1.5 min-w-0 whitespace-nowrap">
                          {s.documento
                            ? <span className={cn('font-mono text-[10.5px] truncate', isDup ? 'text-[#B45309] dark:text-[#FCD34D]' : 'text-on-surface/45')}>{s.documento_tipo === 'CPF' ? 'CPF ' : ''}{s.documento}</span>
                            : <span className="text-[10.5px] italic text-on-surface/30">sem documento</span>}
                          {isDup && (
                            <span className="shrink-0 inline-flex items-center gap-[3px] text-[8.5px] font-black uppercase tracking-[0.06em] px-[5px] py-px text-[#B45309] dark:text-[#FCD34D] bg-[rgba(217,119,6,0.10)] dark:bg-[rgba(252,211,77,0.08)] border border-[rgba(217,119,6,0.35)] dark:border-[rgba(252,211,77,0.30)]">
                              <Copy size={9} /> Repetido
                            </span>
                          )}
                          {favCount > 0 && (
                            <span className="shrink-0 inline-flex items-center gap-1 text-[10.5px] font-extrabold text-[#D81E1E]">
                              <Wallet size={11} /> {favCount}
                            </span>
                          )}
                        </span>
                      </span>
                      <ChevronRight size={15} className="text-on-surface/25 shrink-0" />
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {activeSection === 'fabricantes' && (
          <div className="space-y-2">
            <div className="flex items-center gap-1.5">
              <div className="relative flex-1">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-on-surface/30 pointer-events-none" />
                <input
                  type="text"
                  value={manufacturerSearch}
                  onChange={e => setManufacturerSearch(e.target.value)}
                  placeholder="Nome, prefixo ou CNPJ..."
                  className="w-full h-[34px] bg-white dark:bg-[#1E1E18] border border-[#E0D8BF] dark:border-white/[0.10] pl-9 pr-3 text-sm font-semibold text-on-surface placeholder:text-on-surface/30 placeholder:font-medium caret-[#D81E1E] outline-none focus:!border-[#D81E1E]"
                />
              </div>
              {canManageManufacturers && (
                <button
                  onClick={() => { setEditingManufacturer(null); setShowAddManufacturer(true); }}
                  className="w-[34px] h-[34px] bg-primary text-white flex items-center justify-center shrink-0 active:scale-[0.95] transition-transform"
                >
                  <Plus size={16} strokeWidth={3} />
                </button>
              )}
            </div>
            <div className="flex gap-1 overflow-x-auto pb-0.5">
              {MANUFACTURER_FILTERS.map(f => (
                <button
                  key={f.key}
                  onClick={() => setManufacturerFilter(f.key)}
                  className={cn(
                    'h-[26px] shrink-0 flex items-center gap-1 px-2.5 border text-[10px] font-extrabold uppercase tracking-[0.05em] whitespace-nowrap',
                    manufacturerFilter === f.key
                      ? 'bg-primary border-primary text-white'
                      : 'bg-white dark:bg-[#1E1E18] border-[#E0D8BF] dark:border-white/[0.10] text-on-surface/45',
                  )}
                >
                  {f.label} {manufacturerFilterCounts[f.key]}
                </button>
              ))}
            </div>
            {loadingManufacturersPicker ? (
              <div className="flex items-center justify-center py-10">
                <Loader2 size={18} className="animate-spin text-on-surface/30" />
              </div>
            ) : filteredManufacturers.length === 0 ? (
              <p className="text-sm text-on-surface/30 text-center py-10">
                {manufacturerSearch || manufacturerFilter !== 'todos' ? 'Nenhum fabricante encontrado.' : 'Nenhum fabricante cadastrado.'}
              </p>
            ) : (
              <div className="border border-[#E0D8BF] dark:border-white/[0.10]">
                {filteredManufacturers.map((m, idx) => {
                  const nProd = manufacturerProductCounts[m.id] ?? 0;
                  return (
                    <button
                      key={m.id}
                      disabled={!canManageManufacturers}
                      onClick={() => { setEditingManufacturer(m); setShowAddManufacturer(true); }}
                      className={cn(
                        'w-full text-left flex items-center gap-2.5 px-2.5 py-2 border-b border-[#E0D8BF] dark:border-white/[0.10] last:border-b-0 active:bg-[#FFF8D0] dark:active:bg-[#FFE500]/[0.06] disabled:active:bg-transparent',
                        idx % 2 === 0 ? 'bg-white dark:bg-[#1E1E18]' : 'bg-[#FAF7EE] dark:bg-[#1A1A15]',
                      )}
                    >
                      <span className="w-[30px] h-[30px] flex items-center justify-center shrink-0 bg-[#D81E1E]/[0.08] text-[#D81E1E]">
                        <Factory size={14} />
                      </span>
                      <span className="flex-1 min-w-0">
                        <span className={cn('block text-[13px] font-extrabold truncate', m.active ? 'text-on-surface' : 'text-on-surface/40')}>{m.name}</span>
                        <span className="mt-0.5 flex items-center gap-1.5 min-w-0 whitespace-nowrap">
                          <span className="font-mono text-[10.5px] text-on-surface/45 shrink-0">Prefixo {m.prefix}</span>
                          {nProd > 0 && (
                            <span className="shrink-0 inline-flex items-center gap-1 text-[10.5px] font-extrabold text-on-surface/60">
                              <Package size={11} className="text-[#D81E1E]" /> {nProd.toLocaleString('pt-BR')}
                            </span>
                          )}
                          {!m.active && (
                            <span className="shrink-0 text-[8.5px] font-black uppercase tracking-[0.06em] px-[5px] py-px border border-[#E0D8BF] dark:border-white/[0.12] text-on-surface/45">Inativo</span>
                          )}
                          {m.cnpj && <span className="font-mono text-[10.5px] text-on-surface/35 truncate">{m.cnpj}</span>}
                        </span>
                      </span>
                      {canManageManufacturers && <ChevronRight size={15} className="text-on-surface/25 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* ── DESKTOP LAYOUT ───────────────────────────────────────────────── */}

      {/* Calendário + Painel de Resultados (Revisões / Aprovados) */}
      {showCalendarResultsPanel && (
        <div className="hidden md:grid grid-cols-2 gap-3 items-stretch">
          {/* Calendário */}
          <div className="bg-white dark:bg-[#1E1E18] border border-[#E0D8BF] dark:border-white/[0.10] flex flex-col">
            <div className="h-8 bg-[#FFEC4D] border-b-[1.5px] border-[#8F7E10] pl-2.5 pr-1.5 flex items-center justify-between gap-2.5">
              <span className="text-[12.5px] font-black text-[#1A1A0E] capitalize whitespace-nowrap">{calMonthLabel}</span>
              <div className="flex gap-1 flex-shrink-0">
                <div className="relative" ref={calLegendRef}>
                  <button
                    onClick={() => setCalLegendOpen(v => !v)}
                    className={cn(
                      'w-[22px] h-[22px] flex items-center justify-center transition-colors',
                      calLegendOpen
                        ? 'bg-[#1A1A0E]/14 text-[#1A1A0E]'
                        : 'bg-[rgba(26,26,10,0.08)] text-[rgba(26,26,10,0.55)] hover:bg-[rgba(26,26,10,0.14)]',
                    )}
                    title="Legenda"
                  >
                    <Info size={12} strokeWidth={2.5} />
                  </button>
                  <AnimatePresence>
                    {calLegendOpen && (
                      <motion.div
                        initial={{ opacity: 0, y: -4, scale: 0.97 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: -4, scale: 0.97 }}
                        transition={{ duration: 0.13, ease: [0.23, 1, 0.32, 1] }}
                        className="absolute left-0 top-[26px] z-20 w-[196px] bg-white dark:bg-[#2E2E28] border border-[#E0D8BF] dark:border-white/10 shadow-lg p-2.5 flex flex-col gap-1.5"
                      >
                        <div className="flex items-center gap-2">
                          <span className="w-1.5 h-1.5 rounded-full bg-primary shrink-0" />
                          <span className="text-[10.5px] font-bold text-on-surface/70">Nota recebida no dia</span>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
                <button
                  onClick={() => {
                    if (calRangeMode) {
                      setCalRangeMode(false);
                      setCalRangeStart(null);
                      setCalRangeEnd(null);
                    } else {
                      setCalRangeMode(true);
                      setCalSelectedDate(null);
                    }
                  }}
                  title="Filtrar por período"
                  className={cn(
                    'w-[22px] h-[22px] flex items-center justify-center transition-colors',
                    calRangeMode
                      ? 'bg-[#D81E1E] text-white hover:opacity-90'
                      : 'bg-[rgba(26,26,10,0.08)] text-[rgba(26,26,10,0.55)] hover:bg-[rgba(26,26,10,0.14)]',
                  )}
                >
                  <Filter size={12} strokeWidth={2.5} />
                </button>
                <button
                  onClick={() => setCalViewDate(d => new Date(d.getFullYear(), d.getMonth() - 1, 1))}
                  className="w-[22px] h-[22px] bg-[rgba(26,26,10,0.08)] flex items-center justify-center text-[rgba(26,26,10,0.55)] hover:bg-[rgba(26,26,10,0.14)] transition-colors"
                >
                  <ChevronLeft size={12} strokeWidth={2.5} />
                </button>
                <button
                  onClick={() => setCalViewDate(d => new Date(d.getFullYear(), d.getMonth() + 1, 1))}
                  className="w-[22px] h-[22px] bg-[rgba(26,26,10,0.08)] flex items-center justify-center text-[rgba(26,26,10,0.55)] hover:bg-[rgba(26,26,10,0.14)] transition-colors"
                >
                  <ChevronRight size={12} strokeWidth={2.5} />
                </button>
              </div>
            </div>

            <div className={cn('p-2', activeSection === 'distribuicao' && 'flex-1 flex flex-col justify-center')}>
              <div className="grid grid-cols-7 mb-1">
                {['D', 'S', 'T', 'Q', 'Q', 'S', 'S'].map((d, i) => (
                  <div key={i} className="text-center text-[8.5px] font-black uppercase tracking-wide text-on-surface/25 py-1">{d}</div>
                ))}
              </div>
              <div className="grid grid-cols-7 gap-0.5">
                {calDays.map((cell, i) => {
                  const isToday = cell.type === 'curr'
                    && cell.day === today.getDate()
                    && calViewDate.getMonth() === today.getMonth()
                    && calViewDate.getFullYear() === today.getFullYear();
                  const isSelected = !calRangeMode && calSelectedDate !== null
                    && cell.type === 'curr'
                    && cell.day === calSelectedDate.getDate()
                    && calViewDate.getMonth() === calSelectedDate.getMonth()
                    && calViewDate.getFullYear() === calSelectedDate.getFullYear();
                  const cellIso = cell.type === 'curr' ? toIsoDay(new Date(calViewDate.getFullYear(), calViewDate.getMonth(), cell.day)) : null;
                  const rangeStartIso = calRangeStart ? toIsoDay(calRangeStart) : null;
                  const rangeEndIso = calRangeEnd ? toIsoDay(calRangeEnd) : null;
                  const isRangeEndpoint = cellIso !== null && (cellIso === rangeStartIso || cellIso === rangeEndIso);
                  const isInRange = cellIso !== null && rangeStartIso !== null && rangeEndIso !== null
                    && cellIso > rangeStartIso && cellIso < rangeEndIso;
                  return (
                    <button
                      key={i}
                      disabled={cell.type !== 'curr'}
                      onClick={() => {
                        if (cell.type !== 'curr') return;
                        const cellDate = new Date(calViewDate.getFullYear(), calViewDate.getMonth(), cell.day);
                        if (calRangeMode) {
                          if (!calRangeStart || (calRangeStart && calRangeEnd)) {
                            setCalRangeStart(cellDate);
                            setCalRangeEnd(null);
                          } else {
                            const startIso = toIsoDay(calRangeStart);
                            const clickIso = toIsoDay(cellDate);
                            if (clickIso < startIso) {
                              setCalRangeEnd(calRangeStart);
                              setCalRangeStart(cellDate);
                            } else {
                              setCalRangeEnd(cellDate);
                            }
                          }
                          return;
                        }
                        setCalSelectedDate(isSelected ? null : cellDate);
                      }}
                      className={cn(
                        'h-6 flex items-center justify-center text-[10.5px] font-bold relative transition-all duration-[120ms]',
                        cell.type !== 'curr' && 'text-on-surface/20 cursor-default',
                        cell.type === 'curr' && !isToday && !isSelected && !isRangeEndpoint && !isInRange && 'text-on-surface/55 hover:bg-on-surface/5 cursor-pointer',
                        isToday && !isSelected && !isRangeEndpoint && !isInRange && 'bg-primary/10 text-primary font-black',
                        isSelected && 'bg-primary text-white font-black',
                        isRangeEndpoint && 'bg-primary text-white font-black',
                        isInRange && 'bg-primary/15 text-primary font-bold',
                      )}
                    >
                      {cell.day}
                      {cell.hasNote && !isSelected && !isRangeEndpoint && (
                        <span className={cn('absolute bottom-[2px] left-1/2 -translate-x-1/2 w-1 h-1 rounded-full', cell.hasPend ? 'bg-amber-500' : isToday ? 'bg-primary/70' : 'bg-primary')} />
                      )}
                    </button>
                  );
                })}
              </div>

              {/* Range selection hint */}
              {calRangeMode && !(calRangeStart && calRangeEnd) && (
                <div className="mt-1.5 h-6 flex items-center gap-1 bg-[#FAF7EE] dark:bg-[#1A1A15] border border-[#E0D8BF] dark:border-white/[0.10] px-2">
                  <span className="text-[9.5px] font-bold text-on-surface/50 leading-none">
                    {!calRangeStart ? 'Selecione o dia inicial do período' : 'Selecione o dia final do período'}
                  </span>
                </div>
              )}

              {/* Badge de período — filtro ativo ou padrão (mês exibido) */}
              {(calSelectedDate || (calRangeStart && calRangeEnd)) ? (
                <div className="mt-1.5 h-6 flex items-center justify-between gap-1 bg-primary/[0.06] dark:bg-primary/[0.12] border border-primary/25 px-2">
                  <span className="text-[9.5px] font-bold text-primary leading-none">
                    {calRangeStart && calRangeEnd
                      ? `Período: ${calRangeStart.toLocaleDateString('pt-BR')} – ${calRangeEnd.toLocaleDateString('pt-BR')}`
                      : `Data: ${calSelectedDate!.toLocaleDateString('pt-BR')}`}
                  </span>
                  <button
                    onClick={() => {
                      setCalSelectedDate(null);
                      setCalRangeMode(false);
                      setCalRangeStart(null);
                      setCalRangeEnd(null);
                    }}
                    className="text-primary/60 hover:text-primary transition-colors shrink-0"
                  >
                    <X size={11} strokeWidth={2.5} />
                  </button>
                </div>
              ) : (
                <div className="mt-1.5 h-6 flex items-center gap-1 bg-[#FAF7EE] dark:bg-[#1A1A15] border border-[#E0D8BF] dark:border-white/[0.10] px-2">
                  <span className="text-[9.5px] font-bold text-on-surface/45 leading-none capitalize">
                    Mostrando: {calMonthLabel} (mês atual)
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Painel de Resultados */}
          {activeSection === 'distribuicao' ? (
            <div className="bg-white dark:bg-[#1E1E18] border border-[#E0D8BF] dark:border-white/[0.10] flex flex-col">
              <div className="h-8 bg-[#FFEC4D] border-b-[1.5px] border-[#8F7E10] pl-1.5 pr-1.5 flex items-center gap-2">
                <div className="flex gap-0.5 bg-[rgba(26,26,10,0.10)] p-[2px]">
                  {([['lojas', 'Resultados'], ['resumo', 'Resumo']] as const).map(([k, l]) => (
                    <button
                      key={k}
                      onClick={() => setDistPanelTab(k)}
                      className={cn('h-[22px] px-3 text-[9px] font-black uppercase tracking-[0.08em] transition-colors duration-150 whitespace-nowrap',
                        distPanelTab === k ? 'bg-[#D81E1E] text-white' : 'text-[rgba(26,26,10,0.50)] hover:text-[rgba(26,26,10,0.75)]')}
                    >{l}</button>
                  ))}
                </div>
                <span className="text-[10px] font-bold text-[rgba(26,26,10,0.5)] truncate">Período do calendário · só manifestos enviados</span>
                <button
                  onClick={() => setShowDistResultsExpanded(true)}
                  title="Expandir"
                  className="ml-auto w-[22px] h-[22px] bg-[rgba(26,26,10,0.08)] text-[rgba(26,26,10,0.6)] hover:bg-[rgba(26,26,10,0.15)] flex items-center justify-center transition-colors shrink-0"
                >
                  <Maximize2 size={11} strokeWidth={2.6} />
                </button>
              </div>
              {distPanelTab === 'lojas' ? (
                <div className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-px flex-1 min-h-0 overflow-y-auto content-start bg-[#EFE8D2] dark:bg-white/[0.06] [&>*]:bg-white dark:[&>*]:bg-[#1E1E18]">
                  {loadingCompanies ? (
                    <div className="col-span-full flex items-center justify-center py-8 text-on-surface/25"><p className="text-xs font-bold">Carregando lojas…</p></div>
                  ) : companiesList.length === 0 ? (
                    <div className="col-span-full flex items-center justify-center py-8 text-on-surface/25"><p className="text-xs font-bold">Nenhuma loja cadastrada</p></div>
                  ) : companiesList.map(c => {
                    const st = distCompanyStats[c.id] || { out: 0, outQty: 0, in: 0, inQty: 0 };
                    const temPend = sentManifestsInPeriod.some(m => m.pendingCount > 0 && (m.destinationCompanyId === c.id || m.originCompanyId === c.id));
                    return (
                      <div key={c.id} className="px-3 py-2.5 flex flex-col gap-1.5">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="w-1.5 h-1.5 bg-primary shrink-0" />
                          <span className="text-[11.5px] font-black text-on-surface truncate">{c.nome_fantasia}</span>
                          {temPend && <span className="ml-auto shrink-0 text-[8.5px] font-black uppercase tracking-[0.04em] px-[5px] leading-[15px] border border-amber-400/55 bg-amber-50 dark:bg-amber-400/[0.08] text-[#92400E] dark:text-[#FCD34D]">⚡ pendência</span>}
                        </div>
                        <div className="grid grid-cols-2 border border-[#E0D8BF] dark:border-white/[0.10]">
                          <div className="px-2 py-1.5">
                            <div className="text-[7.5px] font-black uppercase tracking-[0.1em] text-on-surface/40">R$ Saiu</div>
                            <div className="font-mono text-[12.5px] text-primary">{fmtBRL(st.out)}</div>
                            <div className="text-[9px] font-bold text-on-surface/30">{st.outQty} un.</div>
                          </div>
                          <div className="px-2 py-1.5 border-l border-[#E0D8BF] dark:border-white/[0.10]">
                            <div className="text-[7.5px] font-black uppercase tracking-[0.1em] text-on-surface/40">R$ Entrou</div>
                            <div className="font-mono text-[12.5px] text-emerald-600 dark:text-emerald-400">{fmtBRL(st.in)}</div>
                            <div className="text-[9px] font-bold text-on-surface/30">{st.inQty} un.</div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="grid grid-cols-2 flex-1 gap-px bg-[#EFE8D2] dark:bg-white/[0.06] [&>*]:bg-white dark:[&>*]:bg-[#1E1E18]">
                  {([
                    ['Manifestos', sentManifestsInPeriod.length, 'bg-blue-500/10 text-blue-600 dark:text-blue-400', <Truck key="i" size={10} strokeWidth={2.6} />, ''],
                    ['Enviados', sentManifestsInPeriod.filter(m => m.status === 'pedido_enviado').length, 'bg-blue-500/10 text-blue-600 dark:text-blue-400', <ArrowUpDown key="i" size={10} strokeWidth={2.6} />, ''],
                    ['Aprovados', sentManifestsInPeriod.filter(m => m.status === 'aprovado').length, 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400', <CheckCircle2 key="i" size={10} strokeWidth={2.6} />, ''],
                    ['Com pendência', sentManifestsInPeriod.filter(m => m.pendingCount > 0).length, 'bg-amber-500/15 text-amber-700 dark:text-amber-300', <Zap key="i" size={10} strokeWidth={2.6} />, 'text-[#92400E] dark:text-[#FCD34D]'],
                  ] as const).map(([l, v, icCls, ic, vCls]) => (
                    <div key={l} className="flex flex-col justify-center gap-1.5 px-3 py-2.5">
                      <div className="h-6 flex items-center gap-1.5 pl-[3px] pr-2 border border-[#E0D8BF] dark:border-white/[0.10] bg-[#FAF7EE] dark:bg-[#1A1A15]">
                        <span className={cn('w-[18px] h-[18px] flex items-center justify-center shrink-0', icCls)}>{ic}</span>
                        <span className="text-[8.5px] font-black uppercase tracking-[0.1em] text-on-surface/45 whitespace-nowrap truncate">{l}</span>
                      </div>
                      <div className={cn('h-[38px] flex items-center px-2.5 border border-[#E0D8BF] dark:border-white/[0.10] bg-white dark:bg-[#1E1E18] text-[19px] font-black tracking-[-0.02em] text-on-surface truncate', vCls)}>{v}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
          <div className="bg-white dark:bg-[#1E1E18] border border-[#E0D8BF] dark:border-white/[0.10] flex flex-col">
            {/* Interruptor menor (metade do cabeçalho) — sobra o canto direito para os botões do gráfico */}
            <div className="h-8 bg-[#FFEC4D] border-b-[1.5px] border-[#8F7E10] pl-1.5 pr-1.5 flex items-center gap-2">
              <div className="w-1/2 min-w-[210px] flex gap-0.5 bg-[rgba(26,26,10,0.10)] p-[2px]">
                {(['resultados', 'fornecedores'] as const).map(tab => (
                  <button
                    key={tab}
                    onClick={() => setResultsPanelTab(tab)}
                    className={cn(
                      'flex-1 h-[22px] text-[9px] font-black uppercase tracking-[0.08em] transition-colors duration-150 whitespace-nowrap',
                      resultsPanelTab === tab
                        ? 'bg-[#D81E1E] text-white'
                        : 'text-[rgba(26,26,10,0.50)] hover:text-[rgba(26,26,10,0.75)]',
                    )}
                  >
                    {tab === 'resultados' ? 'Resultados' : 'Fornecedores'}
                  </button>
                ))}
              </div>
              {resultsPanelTab === 'fornecedores' && (
                <div className="ml-auto flex gap-1">
                  <button
                    onClick={() => setFornecChartMode(m => m === 'markup' ? 'valor' : 'markup')}
                    title={fornecChartMode === 'markup' ? 'Ver valor (R$)' : 'Ver markup'}
                    className="w-[22px] h-[22px] bg-[rgba(26,26,10,0.08)] text-[rgba(26,26,10,0.6)] hover:bg-[rgba(26,26,10,0.15)] flex items-center justify-center transition-colors"
                  >
                    <ArrowUpDown size={11} strokeWidth={2.6} />
                  </button>
                  <button
                    onClick={() => setShowFornecFullscreen(true)}
                    title="Ver em tela cheia"
                    className="w-[22px] h-[22px] bg-[rgba(26,26,10,0.08)] text-[rgba(26,26,10,0.6)] hover:bg-[rgba(26,26,10,0.15)] flex items-center justify-center transition-colors"
                  >
                    <Maximize2 size={11} strokeWidth={2.6} />
                  </button>
                </div>
              )}
            </div>

            {resultsPanelTab === 'resultados' ? (
              <div className="grid grid-cols-2 flex-1 gap-px bg-[#EFE8D2] dark:bg-white/[0.06] [&>*]:bg-white dark:[&>*]:bg-[#1E1E18]">
                <div className="flex flex-col justify-center gap-1.5 px-3 py-2.5">
                  <div className="h-6 flex items-center gap-1.5 pl-[3px] pr-2 border border-[#E0D8BF] dark:border-white/[0.10] bg-[#FAF7EE] dark:bg-[#1A1A15]">
                    <span className="w-[18px] h-[18px] bg-blue-500/10 flex items-center justify-center shrink-0 text-blue-600 dark:text-blue-400">
                      <FileText size={10} strokeWidth={2.6} />
                    </span>
                    <span className="text-[8.5px] font-black uppercase tracking-[0.1em] text-on-surface/45 whitespace-nowrap truncate">Total de Notas</span>
                  </div>
                  <div className="h-[38px] flex items-center px-2.5 border border-[#E0D8BF] dark:border-white/[0.10] bg-white dark:bg-[#1E1E18] text-[19px] font-black tracking-[-0.02em] text-on-surface truncate">{statTotalNotas}</div>
                </div>
                <div className="flex flex-col justify-center gap-1.5 px-3 py-2.5">
                  <div className="h-6 flex items-center gap-1.5 pl-[3px] pr-2 border border-[#E0D8BF] dark:border-white/[0.10] bg-[#FAF7EE] dark:bg-[#1A1A15]">
                    <span className="w-[18px] h-[18px] bg-amber-500/10 flex items-center justify-center shrink-0 text-amber-600 dark:text-amber-400">
                      <TrendingUp size={10} strokeWidth={2.6} />
                    </span>
                    <span className="text-[8.5px] font-black uppercase tracking-[0.1em] text-on-surface/45 whitespace-nowrap truncate">Markup Geral</span>
                  </div>
                  <div className="h-[38px] flex items-center px-2.5 border border-[#E0D8BF] dark:border-white/[0.10] bg-white dark:bg-[#1E1E18] text-[19px] font-black tracking-[-0.02em] text-on-surface truncate">{statMarkup !== null ? fmtPct(statMarkup) : '—'}</div>
                </div>
                <div className="flex flex-col justify-center gap-1.5 px-3 py-2.5">
                  <div className="h-6 flex items-center gap-1.5 pl-[3px] pr-2 border border-[#E0D8BF] dark:border-white/[0.10] bg-[#FAF7EE] dark:bg-[#1A1A15]">
                    <span className="w-[18px] h-[18px] bg-emerald-500/10 flex items-center justify-center shrink-0 text-emerald-600 dark:text-emerald-400">
                      <Wallet size={10} strokeWidth={2.6} />
                    </span>
                    <span className="text-[8.5px] font-black uppercase tracking-[0.1em] text-on-surface/45 whitespace-nowrap truncate">Valor Total</span>
                  </div>
                  <div className="h-[38px] flex items-center px-2.5 border border-[#E0D8BF] dark:border-white/[0.10] bg-white dark:bg-[#1E1E18] text-[19px] font-black tracking-[-0.02em] text-on-surface truncate">{fmtBRL(statValorTotal)}</div>
                </div>
                <div className="flex flex-col justify-center gap-1.5 px-3 py-2.5">
                  <div className="h-6 flex items-center gap-1.5 pl-[3px] pr-2 border border-[#E0D8BF] dark:border-white/[0.10] bg-[#FAF7EE] dark:bg-[#1A1A15]">
                    <span className="w-[18px] h-[18px] bg-violet-500/10 flex items-center justify-center shrink-0 text-violet-600 dark:text-violet-400">
                      <Building2 size={10} strokeWidth={2.6} />
                    </span>
                    <span className="text-[8.5px] font-black uppercase tracking-[0.1em] text-on-surface/45 whitespace-nowrap truncate">Fornecedores</span>
                  </div>
                  <div className="h-[38px] flex items-center px-2.5 border border-[#E0D8BF] dark:border-white/[0.10] bg-white dark:bg-[#1E1E18] text-[19px] font-black tracking-[-0.02em] text-on-surface truncate">{statFornecedores}</div>
                </div>
              </div>
            ) : (
              <div className="px-3 pt-2 pb-2 flex flex-col gap-2 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[8.5px] font-black uppercase tracking-[0.1em] text-on-surface/45">
                    {fornecChartMode === 'markup' ? 'Markup por fornecedor' : 'Valor por fornecedor'}
                  </span>
                  <span className="text-[10.5px] font-bold text-on-surface/45"><b className="font-black text-on-surface">{fornecTotalCount}</b> fornecedores</span>
                </div>

                {fornecChartData.length === 0 ? (
                  <div className="flex items-center justify-center py-8 text-on-surface/25">
                    <p className="text-xs font-bold">Nenhuma nota aprovada no período</p>
                  </div>
                ) : (
                  <div className="flex items-end gap-1.5 h-[118px] px-0.5 pb-1">
                    {fornecChartData.map(f => (
                      <div key={f.name} className="flex-1 min-w-0 flex flex-col items-center justify-end gap-1 h-full" title={`${f.name}: ${fornecChartMode === 'markup' ? fmtPct(f.value) : fmtBRL(f.value)}`}>
                          <span className="text-[8px] font-black text-violet-600/85 dark:text-violet-400/85 whitespace-nowrap">{fornecChartMode === 'markup' ? fmtPct(f.value) : fmtBRL(f.value)}</span>
                          <div
                            className={cn(
                              'w-full max-w-[22px]',
                              fornecChartMode === 'markup' ? 'bg-violet-500' : 'bg-primary'
                            )}
                            style={{ height: `${Math.max(6, (f.value / fornecMaxValue) * 96)}px` }}
                          />
                          <span className="text-[7px] font-bold text-on-surface/45 text-center leading-tight max-w-full overflow-hidden text-ellipsis whitespace-nowrap">{f.name}</span>
                        </div>
                      ))}
                  </div>
                )}
              </div>
            )}
          </div>
          )}
        </div>
      )}

      {/* Distribuição — expandir painel de Resultados (mesmo porte do "Editar Produto":
          max-w-2xl, não tela cheia — ver Etapa 3 do plano) */}
      <AnimatePresence>
        {showDistResultsExpanded && (
          <div className="fixed inset-0 z-[130] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setShowDistResultsExpanded(false)}
              className="absolute inset-0 bg-black/50 backdrop-blur-sm"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.97 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.97 }}
              transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
              className="relative w-full max-w-2xl bg-[#FDFAF0] dark:bg-[#1e1e18] rounded-3xl shadow-2xl overflow-hidden border border-black/10 dark:border-white/[0.08] max-h-[85vh] flex flex-col"
            >
              <div className="px-6 py-5 flex items-center gap-3.5 bg-[#FFE500] border-b border-[#D4C000] dark:border-[#C8B800] shrink-0">
                <div className="w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 bg-black/[0.09] dark:bg-[#D81E1E]/[0.16] text-[#1A1A0E] dark:text-[#D81E1E]">
                  <Truck size={20} />
                </div>
                <div className="flex-1 min-w-0">
                  <h2 className="text-lg font-manrope font-extrabold text-[#1A1A0E] leading-tight">Resultados — Distribuição</h2>
                  <p className="text-xs font-bold text-[#1A1A0E]/55 mt-0.5 truncate capitalize">{calMonthLabel}</p>
                </div>
                <button
                  onClick={() => setShowDistResultsExpanded(false)}
                  className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 bg-black/[0.08] border border-black/10 text-black/50 hover:bg-black/[0.14] transition-colors"
                >
                  <X size={16} />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-3 p-6 overflow-y-auto">
                {companiesList.length === 0 && (
                  <div className="col-span-2 flex items-center justify-center py-8 text-on-surface/25">
                    <p className="text-sm font-bold">Nenhuma loja cadastrada</p>
                  </div>
                )}
                {companiesList.map(c => {
                  const s = distCompanyStats[c.id] || { out: 0, outQty: 0, in: 0, inQty: 0 };
                  return (
                    <div key={c.id} className="bg-surface-container border border-on-surface/[0.07] rounded-2xl p-4">
                      <div className="flex items-center gap-2 mb-2.5">
                        <span className="w-2 h-2 rounded-full bg-primary shrink-0" />
                        <span className="text-sm font-black text-on-surface truncate">{c.nome_fantasia}</span>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div className="bg-surface-container-low border border-on-surface/[0.06] rounded-xl px-3 py-2.5">
                          <div className="text-[8px] font-black uppercase tracking-[0.08em] text-on-surface/40">R$ Saiu</div>
                          <div className="text-base font-black text-primary">{fmtBRL(s.out)}</div>
                          <div className="text-[10px] font-bold text-on-surface/35">{s.outQty} un.</div>
                        </div>
                        <div className="bg-surface-container-low border border-on-surface/[0.06] rounded-xl px-3 py-2.5">
                          <div className="text-[8px] font-black uppercase tracking-[0.08em] text-on-surface/40">R$ Entrou</div>
                          <div className="text-base font-black text-emerald-600 dark:text-emerald-400">{fmtBRL(s.in)}</div>
                          <div className="text-[10px] font-bold text-on-surface/35">{s.inQty} un.</div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Fornecedores em tela cheia - mesmo padrao da janela de edicao de notas */}
      <AnimatePresence>
        {showFornecFullscreen && (
          <div className="fixed inset-0 z-[130] flex items-center justify-center p-[10px]">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setShowFornecFullscreen(false)}
              className="absolute inset-0 bg-black/75 backdrop-blur-md"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.97 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.97 }}
              transition={{ duration: 0.22, ease: [0.23, 1, 0.32, 1] }}
              className="relative w-full h-full bg-[#FDFAF0] dark:bg-[#1e1e18] rounded-[20px] shadow-2xl overflow-hidden flex flex-col border border-line/60 dark:border-white/[0.06]"
            >
              <div className="p-6 border-b border-line dark:border-white/[0.07] flex items-center justify-between bg-surface-container dark:bg-[#252520] shrink-0">
                <div className="flex items-center gap-4">
                  <div className="w-12 h-12 rounded-xl bg-violet-500/10 text-violet-600 dark:text-violet-400 flex items-center justify-center shrink-0">
                    <Building2 size={24} />
                  </div>
                  <div>
                    <h3 className="text-xl font-black text-on-surface">Markup por Fornecedor</h3>
                    <p className="text-xs font-semibold text-on-surface/40 mt-0.5 capitalize">{calMonthLabel}</p>
                  </div>
                </div>
                <button
                  onClick={() => setShowFornecFullscreen(false)}
                  className="w-10 h-10 flex items-center justify-center rounded-full border-[1.5px] border-on-surface/15 hover:bg-on-surface/[0.07] transition-colors"
                >
                  <X size={22} className="text-on-surface/40" />
                </button>
              </div>

              <div className="flex-1 overflow-auto p-6 flex flex-col gap-5">
                <div className="grid grid-cols-3 gap-3">
                  <div className="bg-surface-container-low border border-on-surface/[0.07] rounded-2xl px-4 py-3.5 flex items-center gap-3">
                    <div className="w-9 h-9 rounded-xl bg-violet-500/10 flex items-center justify-center shrink-0 text-violet-600 dark:text-violet-400">
                      <Building2 size={16} strokeWidth={2.3} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-[9px] font-black uppercase tracking-[0.1em] text-on-surface/40">Fornecedores</div>
                      <div className="text-lg font-black tracking-tight leading-tight truncate text-on-surface">{statFornecedores}</div>
                    </div>
                  </div>
                  <div className="bg-surface-container-low border border-on-surface/[0.07] rounded-2xl px-4 py-3.5 flex items-center gap-3">
                    <div className="w-9 h-9 rounded-xl bg-emerald-500/10 flex items-center justify-center shrink-0 text-emerald-600 dark:text-emerald-400">
                      <Wallet size={16} strokeWidth={2.3} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-[9px] font-black uppercase tracking-[0.1em] text-on-surface/40">Valor Total</div>
                      <div className="text-lg font-black tracking-tight leading-tight truncate text-on-surface">{fmtBRL(statValorTotal)}</div>
                    </div>
                  </div>
                  <div className="bg-surface-container-low border border-on-surface/[0.07] rounded-2xl px-4 py-3.5 flex items-center gap-3">
                    <div className="w-9 h-9 rounded-xl bg-amber-500/10 flex items-center justify-center shrink-0 text-amber-600 dark:text-amber-400">
                      <TrendingUp size={16} strokeWidth={2.3} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-[9px] font-black uppercase tracking-[0.1em] text-on-surface/40">Markup Geral</div>
                      <div className="text-lg font-black tracking-tight leading-tight truncate text-on-surface">{statMarkup !== null ? fmtPct(statMarkup) : '—'}</div>
                    </div>
                  </div>
                </div>

                <div className="flex-1 bg-surface-container-low border border-on-surface/[0.07] rounded-2xl p-5 flex flex-col gap-3 min-h-[280px]">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-xs font-black uppercase tracking-wider text-on-surface/40">
                      {fornecChartMode === 'markup' ? 'Markup geral por fornecedor' : 'Valor por fornecedor'}
                    </span>
                    <button
                      onClick={() => setFornecChartMode(m => m === 'markup' ? 'valor' : 'markup')}
                      title={fornecChartMode === 'markup' ? 'Ver valor (R$)' : 'Ver markup'}
                      className={cn(
                        'w-7 h-7 rounded-[9px] border border-on-surface/10 bg-surface-container text-violet-600 dark:text-violet-400 flex items-center justify-center transition-all shrink-0 hover:bg-violet-600 hover:text-white hover:border-violet-600',
                        fornecChartMode === 'valor' && 'rotate-180'
                      )}
                    >
                      <ChevronDown size={14} strokeWidth={2.5} />
                    </button>
                  </div>
                  {fornecChartData.length === 0 ? (
                    <div className="flex-1 flex items-center justify-center text-on-surface/25">
                      <p className="text-sm font-bold">Nenhuma nota aprovada no periodo</p>
                    </div>
                  ) : (
                    <div className="flex-1 overflow-x-auto overflow-y-hidden pb-2.5">
                      <div className="flex items-end gap-5 h-full min-w-full px-1 pb-2.5 border-b-[1.5px] border-on-surface/10">
                        {fornecChartData.map(f => (
                          <div key={f.name} className="w-16 shrink-0 flex flex-col items-center justify-end gap-1.5 h-full">
                            <span className="text-[11px] font-black text-violet-600 dark:text-violet-400 whitespace-nowrap">
                              {fornecChartMode === 'markup' ? fmtPct(f.value) : fmtBRL(f.value)}
                            </span>
                            <div
                              className={cn(
                                'w-full max-w-[56px] rounded-t-xl',
                                fornecChartMode === 'markup'
                                  ? 'bg-gradient-to-b from-violet-400 to-violet-700'
                                  : 'bg-gradient-to-b from-red-300 to-primary'
                              )}
                              style={{ height: `${Math.max(6, (f.value / fornecMaxValue) * 96)}%` }}
                            />
                            <span className="text-[10px] font-extrabold text-on-surface/55 text-center truncate max-w-full">{f.name}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {activeSection === 'notas' && (
        <div className="hidden md:block space-y-3">

          {/* Search + filtro + menu "+" */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="h-7 flex items-center gap-1.5 px-2.5 border border-[#E0D8BF] dark:border-white/[0.10] text-[11px] font-bold text-on-surface/45 whitespace-nowrap">
              <b className="font-black text-on-surface">{visibleNotes.length}</b> {visibleNotes.length === 1 ? 'nota' : 'notas'}
            </span>

            <div className="relative group">
              <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-on-surface/30 group-focus-within:text-primary transition-colors pointer-events-none" />
              <input
                type="text"
                value={noteSearch}
                onChange={e => setNoteSearch(e.target.value)}
                placeholder="Pesquisar nos itens..."
                className="h-7 w-64 bg-white dark:bg-[#1E1E18] border border-[#E0D8BF] dark:border-white/[0.10] pl-8 pr-7 text-xs font-semibold text-on-surface placeholder:text-on-surface/25 placeholder:font-medium caret-[#D81E1E] outline-none hover:border-[#CFC4A2] dark:hover:border-white/[0.20] focus:!border-[#D81E1E] focus:shadow-[0_0_0_2px_rgba(216,30,30,0.12)] transition-[border-color,box-shadow]"
              />
              {noteSearch && (
                <button
                  onClick={() => setNoteSearch('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-on-surface/30 hover:text-on-surface transition-colors"
                >
                  <X size={13} />
                </button>
              )}
            </div>

            <button
              onClick={() => {
                const next = !columnFiltersEnabled;
                setColumnFiltersEnabled(next);
                if (!next) { setColumnFilters({}); setFilterOpenKey(null); setFilterPendingSelection(null); setFilterSearchQuery(''); }
              }}
              title={columnFiltersEnabled ? 'Desativar filtros' : 'Filtrar por coluna'}
              className={cn(
                'h-7 flex items-center gap-1.5 px-2.5 text-[10.5px] font-extrabold uppercase tracking-[0.05em] border transition-all active:scale-[0.97]',
                columnFiltersEnabled
                  ? 'bg-primary text-white border-primary'
                  : 'bg-white dark:bg-[#1E1E18] border-[#E0D8BF] dark:border-white/[0.10] text-on-surface hover:bg-on-surface/[0.05]',
                Object.values(columnFilters).some(s => s.size > 0) && !columnFiltersEnabled && 'ring-2 ring-primary/40',
              )}
            >
              <Filter size={12} />
              Filtrar colunas
            </button>

            {shortageFilterButton}

            {activeSection === 'notas' && (
              <>
                <button
                  onClick={onImportClick}
                  disabled={importing}
                  title="Importar Nota (XML da NFe ou Planilha/CSV)"
                  className="ml-auto flex items-center gap-1.5 px-2.5 h-7 text-[10.5px] font-extrabold uppercase tracking-[0.05em] bg-white dark:bg-[#1E1E18] border border-[#E0D8BF] dark:border-white/[0.10] text-on-surface hover:bg-on-surface/[0.05] active:scale-[0.97] transition-all disabled:opacity-50"
                >
                  <FileUp size={12} />
                  Importar Nota
                </button>
                <button
                  onClick={onManualNoteClick}
                  title="Criar Manifesto"
                  className="w-7 h-7 flex items-center justify-center bg-primary text-on-primary hover:bg-[#B91818] active:scale-[0.97] transition-all"
                >
                  <Plus size={14} strokeWidth={3} />
                </button>
              </>
            )}
          </div>

          {/* Notes table */}
          {visibleNotes.length === 0 ? (
            <div className="bg-white dark:bg-[#1E1E18] p-10 border border-[#E0D8BF] dark:border-white/[0.10] flex items-center gap-8">
              <div className="w-16 h-16 bg-on-surface/5 text-on-surface/20 flex items-center justify-center shrink-0">
                <ClipboardList size={32} />
              </div>
              <div>
                <h4 className="text-lg font-black text-on-surface leading-tight uppercase tracking-[0.1em]">
                  Sem Notas
                </h4>
                <p className="text-sm text-on-surface/40 font-medium mt-1 leading-relaxed">
                  Notas criadas ou importadas aparecerão aqui, no período selecionado.
                </p>
              </div>
            </div>
          ) : (
            <div className="bg-white dark:bg-[#1E1E18] border border-[#E0D8BF] dark:border-white/[0.10]">
              <div ref={tableScrollRef} className="overflow-x-auto [&_tbody_td]:h-9 [&_tbody_td]:px-2.5 [&_tbody_td]:py-0 [&_tbody_td]:border-r [&_tbody_td]:border-b [&_tbody_td]:border-[#A8A290] dark:[&_tbody_td]:border-white/20 [&_tbody_td:last-child]:border-r-0">
                <table className="w-full text-sm border-collapse">
                  <thead>
                    <tr className="bg-[#FFEC4D]">
                      {tableColumns.map(({ label, key }) => {
                        const hasFilter = (columnFilters[key]?.size ?? 0) > 0;
                        const isOpen = columnFiltersEnabled && filterOpenKey === key;
                        const uniqueVals = isOpen ? getColumnUniqueValues(key) : [];
                        const selected = isOpen ? (filterPendingSelection ?? new Set<string>()) : (columnFilters[key] ?? new Set<string>());
                        const searchLower = filterSearchQuery.toLowerCase();
                        const displayed = searchLower ? uniqueVals.filter(v => v.toLowerCase().includes(searchLower)) : uniqueVals;
                        return (
                          <th key={key} className="h-8 px-2.5 text-left whitespace-nowrap relative shadow-[inset_-1px_0_0_#B8A31F,inset_0_-1.5px_0_#8F7E10]">
                            <div className="inline-flex items-center gap-1">
                              <span
                                onClick={columnFiltersEnabled ? () => { isOpen ? closeFilter() : openFilter(key); } : undefined}
                                title={columnFiltersEnabled ? (hasFilter ? 'Filtro ativo' : 'Filtrar') : undefined}
                                className={cn(
                                  'inline-flex items-center text-[9px] font-black uppercase tracking-[0.10em] text-[rgba(26,26,10,0.55)] dark:text-[rgba(26,26,10,0.58)] whitespace-nowrap transition-colors',
                                  columnFiltersEnabled && cn('cursor-pointer px-1.5 py-0.5 border border-dashed border-[#D81E1E]/45 -mx-1.5', hasFilter && 'text-[#D81E1E] dark:text-[#D81E1E] border-solid'),
                                )}
                              >
                                {label}
                              </span>
                              {isOpen && (<>
                                <div className="fixed inset-0 z-[90]" onClick={closeFilter} />
                                <div className="absolute left-0 top-full mt-1 z-[100] rounded-xl shadow-2xl border border-on-surface/10 bg-surface-container overflow-hidden normal-case" style={{ minWidth: '200px', maxWidth: '280px' }}>
                                  <div className="p-2 border-b border-on-surface/10">
                                    <input
                                      autoFocus
                                      type="text"
                                      value={filterSearchQuery}
                                      onChange={e => setFilterSearchQuery(e.target.value)}
                                      placeholder="Buscar valor..."
                                      onClick={e => e.stopPropagation()}
                                      className="w-full px-3 py-1.5 text-xs rounded-lg outline-none bg-on-surface/[0.05] text-on-surface placeholder-on-surface/30 border border-on-surface/[0.08] focus:border-primary/50"
                                    />
                                  </div>
                                  <div className="flex items-center gap-2 px-3 py-1.5 border-b border-on-surface/10">
                                    <button
                                      onClick={e => { e.stopPropagation(); setFilterPendingSelection(new Set(uniqueVals)); }}
                                      className="text-[10px] font-bold text-on-surface/40 hover:text-on-surface/70 transition-colors"
                                    >
                                      Selecionar tudo
                                    </button>
                                    <span className="text-on-surface/15">·</span>
                                    <button
                                      onClick={e => { e.stopPropagation(); setFilterPendingSelection(new Set()); }}
                                      className="text-[10px] font-bold text-on-surface/40 hover:text-red-400 transition-colors"
                                    >
                                      Limpar
                                    </button>
                                  </div>
                                  <div className="overflow-y-auto" style={{ maxHeight: '220px' }}>
                                    {displayed.length === 0 ? (
                                      <div className="px-3 py-3 text-[11px] text-on-surface/30 text-center">Nenhum resultado</div>
                                    ) : displayed.map(val => {
                                      const checked = selected.has(val);
                                      return (
                                        <label key={val} className="flex items-center gap-2 px-3 py-1.5 hover:bg-on-surface/[0.04] cursor-pointer" onClick={e => e.stopPropagation()}>
                                          <input
                                            type="checkbox"
                                            checked={checked}
                                            className="w-3 h-3 accent-primary"
                                            onChange={() => {
                                              setFilterPendingSelection(prev => {
                                                const cur = new Set<string>(prev ?? []);
                                                if (checked) cur.delete(val); else cur.add(val);
                                                return cur;
                                              });
                                            }}
                                          />
                                          <span className="text-[11px] font-medium normal-case text-on-surface/70 truncate" title={val}>{val}</span>
                                        </label>
                                      );
                                    })}
                                  </div>
                                  <div className="flex items-center justify-end gap-2 px-3 py-2 border-t border-on-surface/10">
                                    <button
                                      onClick={e => { e.stopPropagation(); closeFilter(); }}
                                      className="px-3 py-1.5 rounded-lg text-[11px] font-bold text-on-surface/50 hover:bg-on-surface/[0.06] hover:text-on-surface/80 transition-colors"
                                    >
                                      Cancelar
                                    </button>
                                    <button
                                      onClick={e => { e.stopPropagation(); confirmFilter(key); }}
                                      className="px-3 py-1.5 rounded-lg text-[11px] font-bold bg-primary text-on-primary hover:opacity-90 transition-opacity"
                                    >
                                      OK
                                    </button>
                                  </div>
                                </div>
                              </>)}
                            </div>
                          </th>
                        );
                      })}
                      <th className="h-8 px-2.5 shadow-[inset_0_-1.5px_0_#8F7E10]" />
                    </tr>
                  </thead>
                  <tbody>
                    {visibleNotes.map((note, idx) => {
                      const status = getNoteStatus(note);
                      const meta = STATUS_META[status];
                      return (
                      <tr
                        key={note.id}
                        className={cn(
                          'transition-colors',
                          idx % 2 === 0 ? 'bg-white dark:bg-[#252520]' : 'bg-[#FAF7EE] dark:bg-[#1E1E18]',
                          'hover:bg-[#FFF8D0] dark:hover:bg-white/[0.04]'
                        )}
                      >
                        {/* Situação */}
                        <td className="">
                          <span
                            title={meta.label}
                            className={cn('inline-flex items-center gap-1 rounded-full px-2 py-[3px] text-[9px] font-black uppercase tracking-[0.08em] border whitespace-nowrap', meta.bg, meta.fg, meta.border)}
                          >
                            <StatusIcon status={status} size={11} />
                            {STATUS_SHORT_LABEL[status]}
                          </span>
                          <PendingShortagesBadge count={countPendingShortages(note.items)} className="ml-1" />
                        </td>

                        {/* Destino */}
                        <td className=" max-w-[140px]">
                          <p className="text-xs text-on-surface/60 truncate">{companyName(note.companyId ?? null)}</p>
                        </td>

                        {/* Código */}
                        <td className="">
                          {note.noteNumber ? (
                            <span className="font-mono text-xs text-on-surface/60">
                              {note.noteNumber}
                            </span>
                          ) : (
                            <span className="text-xs text-on-surface/25 font-medium">—</span>
                          )}
                        </td>

                        {/* Fornecedor */}
                        <td className=" max-w-[180px]">
                          <p className="text-xs font-extrabold text-on-surface truncate">{note.supplierName || '—'}</p>
                        </td>

                        {/* Data (recebimento) */}
                        <td className=" whitespace-nowrap font-mono text-xs text-on-surface/50">
                          {note.receivedDate ? fmtDateBR(note.receivedDate) : note.timestamp}
                        </td>

                        {/* Itens */}
                        <td className="text-center">
                          <span className="text-xs font-black text-on-surface">
                            {note.itemCount}
                          </span>
                        </td>

                        {/* Verificados */}
                        <td className="text-center">
                          <span className={cn(
                            'text-[10.5px] font-black',
                            note.verifiedCount === note.itemCount && note.itemCount > 0
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-amber-700 dark:text-amber-400'
                          )}>
                            {note.verifiedCount}/{note.itemCount}
                          </span>
                        </td>

                        {/* Total */}
                        <td className=" whitespace-nowrap text-right">
                          <span className="font-mono text-xs text-on-surface">
                            {fmtBRL(noteTotal(note))}
                          </span>
                        </td>

                        {/* Financeiro */}
                        <td className="">
                          <div className="flex items-center gap-2">
                            {note.finance_transaction_id ? (
                              <div className="flex flex-col min-w-0">
                                <span className="text-xs font-bold text-emerald-700 truncate max-w-[120px]">
                                  {note.finance_tx_favorecido ?? 'Vinculada'}
                                </span>
                                {note.finance_tx_valor != null && (
                                  <span className="text-[10px] text-emerald-600">
                                    {fmtBRL(note.finance_tx_valor)}
                                  </span>
                                )}
                              </div>
                            ) : (
                              <span className="text-xs text-on-surface/30 font-medium">—</span>
                            )}
                            <button
                              onClick={() => setLinkingNote(note)}
                              title={note.finance_transaction_id ? 'Movimentação vinculada — clique para alterar' : 'Vincular a uma movimentação financeira'}
                              className={cn(
                                'w-[26px] h-[26px] border flex items-center justify-center transition-all shrink-0',
                                note.finance_transaction_id
                                  ? 'border-emerald-500/35 bg-emerald-500/[0.09] text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500 hover:text-white'
                                  : 'border-[#E0D8BF] dark:border-white/[0.10] bg-white dark:bg-[#1E1E18] text-on-surface/40 hover:bg-primary/10 hover:text-primary'
                              )}
                            >
                              <Link2 size={12} />
                            </button>
                          </div>
                        </td>

                        {/* Ações */}
                        <td className="">
                          <div className="flex items-center gap-1">
                            <button
                              onClick={() => onViewReviewNote(note, itemSearchFor(note))}
                              title="Ver / editar nota"
                              className="w-[26px] h-[26px] border border-[#E0D8BF] dark:border-white/[0.10] bg-white dark:bg-[#1E1E18] text-primary hover:bg-primary hover:text-white hover:border-primary transition-all flex items-center justify-center"
                            >
                              <Pencil size={12} />
                            </button>

                            {status !== 'aprovada' && (
                              <button
                                onClick={() => setConfirmApproveId(note.id)}
                                title="Aprovar nota"
                                className="w-[26px] h-[26px] border border-[#E0D8BF] dark:border-white/[0.10] bg-white dark:bg-[#1E1E18] text-emerald-700 dark:text-emerald-400 hover:bg-emerald-600 hover:text-white hover:border-emerald-600 transition-all flex items-center justify-center"
                              >
                                <CheckCircle2 size={13} />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Barra de rolagem horizontal flutuante — fixa na base da viewport enquanto a
              tabela ainda continua abaixo da tela; sincronizada com o scroll real da tabela. */}
          <div
            ref={floatScrollRef}
            style={{ opacity: 0, pointerEvents: 'none' }}
            className="fixed bottom-0 left-0 w-0 h-3.5 z-[150] overflow-x-auto overflow-y-hidden bg-on-surface/[0.06] dark:bg-white/[0.06] border-t border-on-surface/10 transition-opacity duration-150 [&::-webkit-scrollbar]:h-3.5 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:bg-[rgba(216,30,30,0.55)] [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:border-2 [&::-webkit-scrollbar-thumb]:border-solid [&::-webkit-scrollbar-thumb]:border-transparent [&::-webkit-scrollbar-thumb]:bg-clip-padding hover:[&::-webkit-scrollbar-thumb]:bg-[rgba(216,30,30,0.75)]"
          >
            <div ref={floatScrollInnerRef} className="h-px" />
          </div>
        </div>
      )}

      {/* ── Distribuição (Fase 3 — tabela real; painel de Resultados e modal de
          Manifesto ainda não implementados) ──────────────────────────────── */}
      {activeSection === 'distribuicao' && (
        <div className="hidden md:block space-y-2.5">
          {/* Barra de ferramentas — mesmo padrão das abas Notas/Fornecedores */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="h-7 flex items-center gap-1.5 px-2.5 border border-[#E0D8BF] dark:border-white/[0.10] text-[11px] font-bold text-on-surface/45 whitespace-nowrap">
              <b className="font-black text-on-surface">{visibleDistManifests.length}</b> {visibleDistManifests.length === 1 ? 'manifesto' : 'manifestos'}
            </span>

            <div className="relative group">
              <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-on-surface/30 group-focus-within:text-primary transition-colors pointer-events-none" />
              <input
                type="text"
                value={distSearch}
                onChange={e => setDistSearch(e.target.value)}
                placeholder="Buscar por manifesto, loja ou nota..."
                className="h-7 w-72 bg-white dark:bg-[#1E1E18] border border-[#E0D8BF] dark:border-white/[0.10] pl-8 pr-7 text-xs font-semibold text-on-surface placeholder:text-on-surface/25 placeholder:font-medium caret-[#D81E1E] outline-none hover:border-[#CFC4A2] dark:hover:border-white/[0.20] focus:!border-[#D81E1E] focus:shadow-[0_0_0_2px_rgba(216,30,30,0.12)] transition-[border-color,box-shadow]"
              />
              {distSearch && (
                <button onClick={() => setDistSearch('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-on-surface/30 hover:text-on-surface transition-colors">
                  <X size={13} />
                </button>
              )}
            </div>

            <div className="flex border border-[#E0D8BF] dark:border-white/[0.10] bg-white dark:bg-[#1E1E18]">
              {([
                ['todos', 'Todos'], ['registro', 'Registro'], ['enviado', 'Enviados'], ['aprovado', 'Aprovados'], ['pendencia', 'Com pendência'],
              ] as const).map(([k, l], i) => {
                const on = distFilter === k;
                const amber = k === 'pendencia';
                return (
                  <button
                    key={k}
                    onClick={() => setDistFilter(k)}
                    className={cn(
                      'h-[26px] flex items-center gap-1.5 px-2.5 text-[10.5px] font-extrabold uppercase tracking-[0.05em] whitespace-nowrap transition-colors',
                      i > 0 && 'border-l border-[#E0D8BF] dark:border-white/[0.10]',
                      on ? 'bg-primary text-white' : amber ? 'text-[#92400E] dark:text-[#FCD34D] hover:brightness-90' : 'text-on-surface/45 hover:text-on-surface',
                    )}
                  >
                    {amber && <Zap size={11} />}
                    {l}
                    <span className={cn('text-[9px] font-black px-[5px] leading-[15px] rounded-full tracking-normal',
                      on ? 'bg-white/25' : amber ? 'bg-amber-400/30' : 'bg-black/[0.10] dark:bg-white/10')}>
                      {distFilterCounts[k]}
                    </span>
                  </button>
                );
              })}
            </div>

            <button
              onClick={handleCreateDistributionManifest}
              title="Criar Manifesto"
              className="ml-auto w-7 h-7 flex items-center justify-center bg-primary text-on-primary hover:bg-[#B91818] active:scale-[0.97] transition-all"
            >
              <Plus size={14} strokeWidth={3} />
            </button>
          </div>

          {loadingDistManifests ? (
            <div className="flex items-center justify-center py-10 bg-white dark:bg-[#1E1E18] border border-[#E0D8BF] dark:border-white/[0.10]">
              <Loader2 size={18} className="animate-spin text-on-surface/30" />
            </div>
          ) : visibleDistManifests.length === 0 ? (
            <div className="bg-white dark:bg-[#1E1E18] p-10 border border-[#E0D8BF] dark:border-white/[0.10] flex items-center gap-8">
              <div className="w-16 h-16 bg-on-surface/5 text-on-surface/20 flex items-center justify-center shrink-0">
                <Truck size={32} />
              </div>
              <div>
                <h4 className="text-lg font-black text-on-surface leading-tight uppercase tracking-[0.1em]">
                  {scopedDistManifests.length === 0 ? 'Sem Manifestos' : 'Nenhum manifesto encontrado'}
                </h4>
                <p className="text-sm text-on-surface/40 font-medium mt-1 leading-relaxed">
                  {scopedDistManifests.length === 0 ? 'Manifestos de distribuição entre lojas aparecerão aqui.' : 'Ajuste a busca ou o filtro de situação.'}
                </p>
              </div>
            </div>
          ) : (
            <div className="bg-white dark:bg-[#1E1E18] border border-[#E0D8BF] dark:border-white/[0.10] overflow-x-auto">
              <table className="w-full min-w-[1100px] table-fixed text-[13px] border-collapse [&_td]:h-[38px] [&_td]:px-2.5 [&_td]:whitespace-nowrap [&_td]:overflow-hidden [&_td]:text-ellipsis [&_td]:border-r [&_td]:border-b [&_td]:border-[#A8A290] dark:[&_td]:border-white/20 [&_td:last-child]:border-r-0">
                <colgroup>
                  <col style={{ width: 44 }} /><col style={{ width: 150 }} /><col style={{ width: 220 }} /><col />
                  <col style={{ width: 110 }} /><col style={{ width: 150 }} /><col style={{ width: 130 }} /><col style={{ width: 120 }} /><col style={{ width: 52 }} />
                </colgroup>
                <thead>
                  <tr className="bg-[#FFEC4D]">
                    {([['#', 'text-right'], ['Situação', ''], ['Manifesto', ''], ['Origem → Destino', ''], ['Nota', ''], ['Itens', 'text-right'], ['Valor (custo)', 'text-right'], ['Data de envio', ''], ['', '']] as const).map(([l, c], i, arr) => (
                      <th key={i} className={cn('h-8 px-2.5 text-left whitespace-nowrap text-[9px] font-black uppercase tracking-[0.10em] text-[rgba(26,26,10,0.55)]', c,
                        i === arr.length - 1 ? 'shadow-[inset_0_-1.5px_0_#8F7E10]' : 'shadow-[inset_-1px_0_0_#B8A31F,inset_0_-1.5px_0_#8F7E10]')}>{l}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {visibleDistManifests.map((m, idx) => {
                    const meta = DIST_STATUS_META[m.status];
                    const nf = distNoteNumber(m);
                    return (
                      <tr
                        key={m.id}
                        onClick={() => handleOpenDistributionManifest(m)}
                        className={cn(
                          'group cursor-pointer transition-colors',
                          idx % 2 === 0 ? 'bg-white dark:bg-[#1E1E18]' : 'bg-[#FAF7EE] dark:bg-[#1A1A15]',
                          'hover:bg-[#FFF8D0] dark:hover:bg-[#FFE500]/[0.06]',
                        )}
                      >
                        <td className="text-right font-mono text-[11px] text-on-surface/30">{idx + 1}</td>
                        <td>
                          <span className={cn('inline-flex items-center gap-1.5 h-5 px-2 border text-[9.5px] font-black uppercase tracking-[0.05em]', meta.bg, meta.fg, meta.border)}>
                            <span className="w-1.5 h-1.5 rounded-full bg-current" />{meta.label}
                          </span>
                        </td>
                        <td title={m.manifestNumber} className={cn('font-extrabold text-on-surface', !m.sourceNoteId && 'font-mono text-[12px] font-bold')}>{m.manifestNumber}</td>
                        <td>
                          <span className="inline-flex items-center gap-1.5 font-semibold text-on-surface min-w-0">
                            <span className="truncate">{companyName(m.originCompanyId)}</span>
                            <ArrowRight size={12} className="text-on-surface/30 shrink-0" />
                            <span className="truncate">{m.destinationCompanyId && m.destinationCompanyId !== m.originCompanyId ? companyName(m.destinationCompanyId) : <span className="text-on-surface/30">—</span>}</span>
                          </span>
                        </td>
                        <td>
                          {nf !== null
                            ? <span className="font-mono text-[11.5px] text-on-surface/70">NF {nf || '—'}</span>
                            : <span className="text-[10px] font-extrabold uppercase tracking-[0.05em] text-on-surface/30">Manual</span>}
                        </td>
                        <td className="text-right">
                          <span className="font-mono font-bold text-on-surface">{m.itemCount}</span>
                          {m.pendingCount > 0 && (
                            <span className="ml-1.5 inline-flex items-center gap-0.5 text-[9px] font-black uppercase tracking-[0.04em] px-[5px] leading-4 border border-amber-400/55 bg-amber-50 dark:bg-amber-400/[0.08] text-[#92400E] dark:text-[#FCD34D]">
                              <Zap size={9} />{m.pendingCount} pend.
                            </span>
                          )}
                        </td>
                        <td className="text-right font-mono font-extrabold text-on-surface">{fmtBRL(m.total)}</td>
                        <td className="font-mono text-[12px] text-on-surface/70">{m.shippingDate ? fmtDateBR(m.shippingDate) : <span className="text-on-surface/30">—</span>}</td>
                        <td className="text-center">
                          <button
                            onClick={e => { e.stopPropagation(); handleOpenDistributionManifest(m); }}
                            title="Abrir manifesto"
                            className="w-[26px] h-[26px] inline-flex items-center justify-center border border-[#E0D8BF] dark:border-white/[0.10] bg-white dark:bg-[#1E1E18] text-primary group-hover:bg-primary group-hover:text-white group-hover:border-primary transition-colors"
                          >
                            <ChevronRight size={14} strokeWidth={2.5} />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {distManifestDraft && (
        <DistributionManifestModal
          manifest={distManifestDraft}
          companies={companiesList}
          colaboradorId={colaboradorId}
          colaboradorNome={colaboradorNome}
          setNotification={setNotification}
          onClose={() => setDistManifestDraft(null)}
          onSaved={() => fetchDistributionManifests()}
        />
      )}

      {/* ── Rascunhos ────────────────────────────────────────────────────── */}
      {activeSection === 'rascunhos' && (
        <div className="hidden md:block space-y-4">
          {(!bulkDrafts || bulkDrafts.length === 0) ? (
            <div className="flex flex-col items-center justify-center py-16 text-on-surface/20">
              <ClipboardList size={48} className="mb-4 opacity-30" />
              <p className="text-sm font-black uppercase tracking-widest">Nenhum rascunho</p>
            </div>
          ) : bulkDrafts.map(draft => {
            const isConfirmingDelete = confirmDeleteDraftId === draft.id;
            return (
              <div key={draft.id} className="bg-surface-container-lowest border border-on-surface/[0.04] rounded-[2rem] p-6 space-y-4">
                <div className="flex items-start justify-between">
                  <div>
                    <p className="text-[10px] font-black text-emerald-600 dark:text-emerald-400 uppercase tracking-[0.2em] mb-1">Rascunho · Lista de Produtos</p>
                    <p className="text-base font-black text-on-surface">{draft.file_name || 'Rascunho sem nome'}</p>
                    <p className="text-xs text-on-surface/40 mt-1">{draft.timestamp_label || ''} · {draft.item_count || 0} produto(s)</p>
                  </div>
                </div>
                {isConfirmingDelete ? (
                  <div className="flex items-center gap-3 p-3 bg-red-50 dark:bg-red-500/10 rounded-2xl">
                    <p className="text-sm font-bold text-red-600 dark:text-red-400 flex-1">Excluir este rascunho?</p>
                    <button onClick={() => { onDeleteBulkDraft?.(draft.id); setConfirmDeleteDraftId(null); }} className="px-3 py-1.5 bg-red-500 text-white text-xs font-black rounded-xl hover:bg-red-600 transition-colors">Sim</button>
                    <button onClick={() => setConfirmDeleteDraftId(null)} className="px-3 py-1.5 bg-on-surface/10 text-on-surface/60 text-xs font-black rounded-xl transition-colors">Não</button>
                  </div>
                ) : (
                  <div className="flex gap-3">
                    <button onClick={() => onApproveBulkDraft?.(draft.id, draft.items || [])} className="flex-1 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/20 px-4 py-3 rounded-2xl font-black text-sm hover:bg-emerald-500 hover:text-white transition-all flex items-center justify-center gap-2 uppercase tracking-widest active:scale-95">
                      <CheckCircle2 size={16} />
                      Aprovar
                    </button>
                    <button onClick={() => setConfirmDeleteDraftId(draft.id)} className="px-4 py-3 rounded-2xl font-black text-sm bg-red-500/10 text-red-600 dark:text-red-400 border border-red-500/20 hover:bg-red-500 hover:text-white transition-all uppercase tracking-widest active:scale-95">
                      Excluir
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* ── Dicionário (aba) ─────────────────────────────────────────────── */}
      {activeSection === 'dicionario' && (
        <div className="hidden md:block">
          <SupplierDictionary embedded isOpen onClose={() => {}} setNotification={setNotification} />
        </div>
      )}

      {/* ── Fornecedores (aba) ───────────────────────────────────────────── */}
      {activeSection === 'fornecedores' && (
        <div className="hidden md:block space-y-2.5">
          {/* Barra de ferramentas — mesmo padrão da aba Notas */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="h-7 flex items-center gap-1.5 px-2.5 border border-[#E0D8BF] dark:border-white/[0.10] text-[11px] font-bold text-on-surface/45 whitespace-nowrap">
              <b className="font-black text-on-surface">{filteredSuppliers.length}</b> {filteredSuppliers.length === 1 ? 'fornecedor' : 'fornecedores'}
            </span>

            <div className="relative group">
              <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-on-surface/30 group-focus-within:text-primary transition-colors pointer-events-none" />
              <input
                type="text"
                value={supplierSearch}
                onChange={e => setSupplierSearch(e.target.value)}
                placeholder="Buscar por nome, razão social ou CNPJ..."
                className="h-7 w-72 bg-white dark:bg-[#1E1E18] border border-[#E0D8BF] dark:border-white/[0.10] pl-8 pr-7 text-xs font-semibold text-on-surface placeholder:text-on-surface/25 placeholder:font-medium caret-[#D81E1E] outline-none hover:border-[#CFC4A2] dark:hover:border-white/[0.20] focus:!border-[#D81E1E] transition-colors"
              />
              {supplierSearch && (
                <button onClick={() => setSupplierSearch('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-on-surface/30 hover:text-on-surface transition-colors">
                  <X size={13} />
                </button>
              )}
            </div>

            <div className="flex border border-[#E0D8BF] dark:border-white/[0.10] bg-white dark:bg-[#1E1E18]">
              {SUPPLIER_FILTERS.map((f, i) => {
                const on = supplierFilter === f.key;
                const n = supplierFilterCounts[f.key];
                return (
                  <button
                    key={f.key}
                    onClick={() => setSupplierFilter(f.key)}
                    className={cn(
                      'h-[26px] flex items-center gap-1.5 px-2.5 text-[10.5px] font-extrabold uppercase tracking-[0.05em] whitespace-nowrap transition-colors',
                      i > 0 && 'border-l border-[#E0D8BF] dark:border-white/[0.10]',
                      on ? 'bg-primary text-white' : 'text-on-surface/45 hover:text-on-surface',
                    )}
                  >
                    {f.label}
                    <span className={cn(
                      'text-[9px] font-black px-[5px] leading-[15px] rounded-full tracking-normal',
                      on ? 'bg-white/25'
                        : f.key === 'dup' && n > 0 ? 'bg-[rgba(217,119,6,0.18)] text-[#B45309] dark:bg-[rgba(252,211,77,0.14)] dark:text-[#FCD34D]'
                        : 'bg-black/[0.10] dark:bg-white/10',
                    )}>{n}</span>
                  </button>
                );
              })}
            </div>

            <button
              onClick={() => { setEditingSupplier(null); setShowAddSupplier(true); }}
              title="Cadastrar novo fornecedor"
              className="ml-auto w-7 h-7 flex items-center justify-center bg-primary text-on-primary hover:bg-[#B91818] active:scale-[0.97] transition-all"
            >
              <Plus size={14} strokeWidth={3} />
            </button>
          </div>

          {loadingPicker ? (
            <div className="flex items-center justify-center py-10 bg-white dark:bg-[#1E1E18] border border-[#E0D8BF] dark:border-white/[0.10]">
              <Loader2 size={18} className="animate-spin text-on-surface/30" />
            </div>
          ) : filteredSuppliers.length === 0 ? (
            <div className="bg-white dark:bg-[#1E1E18] p-10 border border-[#E0D8BF] dark:border-white/[0.10] flex flex-col items-center gap-2 text-on-surface/30">
              <Building2 size={28} />
              <p className="text-sm font-bold">
                {supplierSearch || supplierFilter !== 'todos' ? 'Nenhum fornecedor encontrado.' : 'Nenhum fornecedor cadastrado.'}
              </p>
            </div>
          ) : (
            <div className="bg-white dark:bg-[#1E1E18] border border-[#E0D8BF] dark:border-white/[0.10] overflow-x-auto">
              <table className="w-full min-w-[900px] table-fixed text-[13px] border-collapse [&_td]:h-9 [&_td]:px-2.5 [&_td]:whitespace-nowrap [&_td]:overflow-hidden [&_td]:text-ellipsis [&_td]:border-r [&_td]:border-b [&_td]:border-[#A8A290] dark:[&_td]:border-white/20 [&_td:last-child]:border-r-0">
                <thead>
                  <tr className="bg-[#FFEC4D]">
                    {([
                      { key: null, label: '#', cls: 'w-[42px] text-right' },
                      { key: 'nome', label: 'Fornecedor', cls: '' },
                      { key: 'doc', label: 'CNPJ / CPF', cls: 'w-[300px]' },
                      { key: 'favs', label: 'Favorecidos no financeiro', cls: 'w-[34%]' },
                      { key: null, label: '', cls: 'w-[48px]' },
                    ] as const).map((c, i) => (
                      <th key={i} className={cn('h-8 px-2.5 text-left whitespace-nowrap shadow-[inset_-1px_0_0_#B8A31F,inset_0_-1.5px_0_#8F7E10]', c.cls)}>
                        {c.key ? (
                          <button
                            onClick={() => toggleSupplierSort(c.key)}
                            className="inline-flex items-center gap-1 text-[9px] font-black uppercase tracking-[0.10em] text-[rgba(26,26,10,0.55)] hover:text-[#1A1A0E] transition-colors"
                          >
                            {c.label}
                            {supplierSort.key === c.key && (
                              supplierSort.dir === 1
                                ? <ChevronDown size={11} strokeWidth={3} className="text-[#D81E1E]" />
                                : <ChevronDown size={11} strokeWidth={3} className="text-[#D81E1E] rotate-180" />
                            )}
                          </button>
                        ) : (
                          <span className="text-[9px] font-black uppercase tracking-[0.10em] text-[rgba(26,26,10,0.55)]">{c.label}</span>
                        )}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {filteredSuppliers.map((s, idx) => {
                    const displayName = s.nome_fantasia || s.name;
                    const subtitle = s.razao_social && s.razao_social !== displayName ? s.razao_social : null;
                    const favNames = supplierFavNames[s.id] ?? [];
                    const isDup = dupSupplierIds.has(s.id);
                    return (
                      <tr
                        key={s.id}
                        onClick={() => { setEditingSupplier(s); setShowAddSupplier(true); }}
                        className={cn(
                          'group cursor-pointer transition-colors',
                          idx % 2 === 0 ? 'bg-white dark:bg-[#1E1E18]' : 'bg-[#FAF7EE] dark:bg-[#1A1A15]',
                          'hover:bg-[#FFF8D0] dark:hover:bg-[#FFE500]/[0.06]',
                        )}
                      >
                        <td className="text-right font-mono text-[11px] text-on-surface/30">{idx + 1}</td>
                        <td title={[displayName, subtitle].filter(Boolean).join(' — ')}>
                          <span className="font-extrabold text-on-surface">{displayName}</span>
                          {subtitle && <span className="ml-2 text-[10.5px] font-semibold text-on-surface/45">{subtitle}</span>}
                        </td>
                        <td>
                          {s.documento ? (
                            <span className={cn('inline-flex items-center gap-1.5 font-mono text-[12px] font-medium tracking-[0.03em]', isDup ? 'text-[#B45309] dark:text-[#FCD34D]' : 'text-on-surface')}>
                              <span className="font-sans text-[8.5px] font-black tracking-[0.08em] px-[5px] py-px bg-black/[0.07] dark:bg-white/[0.08] text-on-surface/50">{s.documento_tipo || 'CNPJ'}</span>
                              {s.documento}
                              {isDup && (
                                <span className="font-sans inline-flex items-center gap-[3px] text-[8.5px] font-black uppercase tracking-[0.06em] px-[5px] py-px text-[#B45309] dark:text-[#FCD34D] bg-[rgba(217,119,6,0.10)] dark:bg-[rgba(252,211,77,0.08)] border border-[rgba(217,119,6,0.35)] dark:border-[rgba(252,211,77,0.30)]">
                                  <Copy size={9} /> Repetido
                                </span>
                              )}
                            </span>
                          ) : (
                            <span className="text-[12px] italic text-on-surface/30">sem documento</span>
                          )}
                        </td>
                        <td title={favNames.join(', ')}>
                          {favNames.length ? (
                            <>
                              <span className="inline-flex items-center gap-1 text-[11.5px] font-extrabold text-[#D81E1E]">
                                <Wallet size={12} /> {favNames.length}
                              </span>
                              <span className="ml-1.5 text-[10.5px] font-semibold text-on-surface/45">· {favNames.join(', ')}</span>
                            </>
                          ) : (
                            <span className="text-on-surface/25">—</span>
                          )}
                        </td>
                        <td>
                          <span className="w-[26px] h-[26px] ml-auto flex items-center justify-center border border-[#E0D8BF] dark:border-white/[0.10] bg-white dark:bg-[#1E1E18] text-on-surface/45 opacity-0 group-hover:opacity-100 transition-opacity">
                            <Pencil size={13} />
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ── Fabricantes (aba) ────────────────────────────────────────────── */}
      {activeSection === 'fabricantes' && (
        <div className="hidden md:block space-y-2.5">
          {/* Barra de ferramentas — mesmo padrão das abas Notas / Fornecedores */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="h-7 flex items-center gap-1.5 px-2.5 border border-[#E0D8BF] dark:border-white/[0.10] text-[11px] font-bold text-on-surface/45 whitespace-nowrap">
              <b className="font-black text-on-surface">{filteredManufacturers.length}</b> {filteredManufacturers.length === 1 ? 'fabricante' : 'fabricantes'}
            </span>

            <div className="relative group">
              <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-on-surface/30 group-focus-within:text-primary transition-colors pointer-events-none" />
              <input
                type="text"
                value={manufacturerSearch}
                onChange={e => setManufacturerSearch(e.target.value)}
                placeholder="Buscar por nome, prefixo ou CNPJ..."
                className="h-7 w-72 bg-white dark:bg-[#1E1E18] border border-[#E0D8BF] dark:border-white/[0.10] pl-8 pr-7 text-xs font-semibold text-on-surface placeholder:text-on-surface/25 placeholder:font-medium caret-[#D81E1E] outline-none hover:border-[#CFC4A2] dark:hover:border-white/[0.20] focus:!border-[#D81E1E] transition-colors"
              />
              {manufacturerSearch && (
                <button onClick={() => setManufacturerSearch('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-on-surface/30 hover:text-on-surface transition-colors">
                  <X size={13} />
                </button>
              )}
            </div>

            <div className="flex border border-[#E0D8BF] dark:border-white/[0.10] bg-white dark:bg-[#1E1E18]">
              {MANUFACTURER_FILTERS.map((f, i) => {
                const on = manufacturerFilter === f.key;
                return (
                  <button
                    key={f.key}
                    onClick={() => setManufacturerFilter(f.key)}
                    className={cn(
                      'h-[26px] flex items-center gap-1.5 px-2.5 text-[10.5px] font-extrabold uppercase tracking-[0.05em] whitespace-nowrap transition-colors',
                      i > 0 && 'border-l border-[#E0D8BF] dark:border-white/[0.10]',
                      on ? 'bg-primary text-white' : 'text-on-surface/45 hover:text-on-surface',
                    )}
                  >
                    {f.label}
                    <span className={cn('text-[9px] font-black px-[5px] leading-[15px] rounded-full tracking-normal', on ? 'bg-white/25' : 'bg-black/[0.10] dark:bg-white/10')}>
                      {manufacturerFilterCounts[f.key]}
                    </span>
                  </button>
                );
              })}
            </div>

            {canManageManufacturers && (
              <button
                onClick={() => { setEditingManufacturer(null); setShowAddManufacturer(true); }}
                title="Cadastrar novo fabricante"
                className="ml-auto w-7 h-7 flex items-center justify-center bg-primary text-on-primary hover:bg-[#B91818] active:scale-[0.97] transition-all"
              >
                <Plus size={14} strokeWidth={3} />
              </button>
            )}
          </div>

          {loadingManufacturersPicker ? (
            <div className="flex items-center justify-center py-10 bg-white dark:bg-[#1E1E18] border border-[#E0D8BF] dark:border-white/[0.10]">
              <Loader2 size={18} className="animate-spin text-on-surface/30" />
            </div>
          ) : filteredManufacturers.length === 0 ? (
            <div className="bg-white dark:bg-[#1E1E18] p-10 border border-[#E0D8BF] dark:border-white/[0.10] flex flex-col items-center gap-2 text-on-surface/30">
              <Factory size={28} />
              <p className="text-sm font-bold">
                {manufacturerSearch || manufacturerFilter !== 'todos' ? 'Nenhum fabricante encontrado.' : 'Nenhum fabricante cadastrado.'}
              </p>
            </div>
          ) : (
            <div className="bg-white dark:bg-[#1E1E18] border border-[#E0D8BF] dark:border-white/[0.10] overflow-x-auto">
              <table className="w-full min-w-[900px] table-fixed text-[13px] border-collapse [&_td]:h-9 [&_td]:px-2.5 [&_td]:whitespace-nowrap [&_td]:overflow-hidden [&_td]:text-ellipsis [&_td]:border-r [&_td]:border-b [&_td]:border-[#A8A290] dark:[&_td]:border-white/20 [&_td:last-child]:border-r-0">
                <thead>
                  <tr className="bg-[#FFEC4D]">
                    {([
                      { key: null, label: '#', cls: 'w-[42px] text-right' },
                      { key: 'nome', label: 'Fabricante', cls: '' },
                      { key: 'prefixo', label: 'Prefixo', cls: 'w-[90px]' },
                      { key: null, label: 'CNPJ', cls: 'w-[200px]' },
                      { key: 'produtos', label: 'Produtos', cls: 'w-[110px]' },
                      { key: null, label: 'Próximo código', cls: 'w-[170px]' },
                      { key: null, label: 'Status', cls: 'w-[96px]' },
                      { key: null, label: '', cls: 'w-[48px]' },
                    ] as const).map((c, i) => (
                      <th key={i} className={cn('h-8 px-2.5 text-left whitespace-nowrap shadow-[inset_-1px_0_0_#B8A31F,inset_0_-1.5px_0_#8F7E10]', c.cls)}>
                        {c.key ? (
                          <button
                            onClick={() => toggleManufacturerSort(c.key)}
                            className="inline-flex items-center gap-1 text-[9px] font-black uppercase tracking-[0.10em] text-[rgba(26,26,10,0.55)] hover:text-[#1A1A0E] transition-colors"
                          >
                            {c.label}
                            {manufacturerSort.key === c.key && (
                              <ChevronDown size={11} strokeWidth={3} className={cn('text-[#D81E1E]', manufacturerSort.dir === -1 && 'rotate-180')} />
                            )}
                          </button>
                        ) : (
                          <span className="text-[9px] font-black uppercase tracking-[0.10em] text-[rgba(26,26,10,0.55)]">{c.label}</span>
                        )}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {filteredManufacturers.map((m, idx) => {
                    const nProd = manufacturerProductCounts[m.id] ?? 0;
                    return (
                      <tr
                        key={m.id}
                        onClick={canManageManufacturers ? () => { setEditingManufacturer(m); setShowAddManufacturer(true); } : undefined}
                        className={cn(
                          'group transition-colors',
                          canManageManufacturers && 'cursor-pointer',
                          idx % 2 === 0 ? 'bg-white dark:bg-[#1E1E18]' : 'bg-[#FAF7EE] dark:bg-[#1A1A15]',
                          'hover:bg-[#FFF8D0] dark:hover:bg-[#FFE500]/[0.06]',
                        )}
                      >
                        <td className="text-right font-mono text-[11px] text-on-surface/30">{idx + 1}</td>
                        <td title={m.name} className={cn('font-extrabold', m.active ? 'text-on-surface' : 'text-on-surface/40')}>{m.name}</td>
                        <td className="font-mono text-[12px] font-medium tracking-[0.03em] text-on-surface">{m.prefix}</td>
                        <td>
                          {m.cnpj
                            ? <span className="font-mono text-[12px] font-medium tracking-[0.03em] text-on-surface">{m.cnpj}</span>
                            : <span className="text-[12px] italic text-on-surface/30">sem CNPJ</span>}
                        </td>
                        <td>
                          {nProd > 0
                            ? <span className="inline-flex items-center gap-1 text-[11.5px] font-extrabold text-on-surface"><Package size={12} className="text-[#D81E1E]" /> {nProd.toLocaleString('pt-BR')}</span>
                            : <span className="text-on-surface/25">—</span>}
                        </td>
                        <td className="font-mono text-[12px] font-medium tracking-[0.03em] text-on-surface/55" title={`${Math.max((m.next_seq ?? 1) - 1, 0)} código(s) já gerado(s)`}>
                          {nextManufacturerCode(m)}
                        </td>
                        <td>
                          <span className={cn(
                            'inline-flex items-center gap-1 text-[8.5px] font-black uppercase tracking-[0.06em] px-[6px] py-px border',
                            m.active
                              ? 'text-[#0A7A55] dark:text-[#34D399] bg-[#0A7A55]/[0.07] dark:bg-[#34D399]/[0.08] border-[#0A7A55]/30 dark:border-[#34D399]/30'
                              : 'text-on-surface/45 bg-black/[0.04] dark:bg-white/[0.05] border-[#E0D8BF] dark:border-white/[0.12]',
                          )}>
                            {m.active ? 'Ativo' : 'Inativo'}
                          </span>
                        </td>
                        <td>
                          {canManageManufacturers && (
                            <span className="w-[26px] h-[26px] ml-auto flex items-center justify-center border border-[#E0D8BF] dark:border-white/[0.10] bg-white dark:bg-[#1E1E18] text-on-surface/45 opacity-0 group-hover:opacity-100 transition-opacity">
                              <Pencil size={13} />
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ── Confirm Approve Dialog ─────────────────────────────────────────── */}
      <AnimatePresence>
        {confirmNote && (() => {
          const blockedByMissingPrice = noteHasUnpricedLinkedItems(confirmNote);
          const pendingShortages = countPendingShortages(confirmNote.items);
          return (
          <div className="fixed inset-0 z-[80] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              className="absolute inset-0 bg-on-surface/60 backdrop-blur-md"
              onClick={() => setConfirmApproveId(null)}
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.94, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.94, y: 20 }}
              transition={{ type: 'spring', stiffness: 320, damping: 28 }}
              className="relative bg-white rounded-3xl p-8 max-w-sm w-full shadow-2xl"
            >
              {/* Ícone */}
              <div className="flex justify-center mb-5">
                <div className={cn('w-14 h-14 rounded-2xl flex items-center justify-center', blockedByMissingPrice ? 'bg-red-50' : 'bg-emerald-50')}>
                  <AlertTriangle size={28} className={blockedByMissingPrice ? 'text-red-500' : 'text-emerald-500'} />
                </div>
              </div>

              {blockedByMissingPrice ? (
                <>
                  {/* Texto — bloqueado */}
                  <div className="text-center mb-7 px-2">
                    <h3 className="text-lg font-black text-slate-900 mb-2">Faltam preços de venda</h3>
                    <p className="text-sm text-slate-500 leading-relaxed">
                      <span className="font-bold text-slate-800">{confirmNote.fileName}</span>{' '}
                      tem produtos vinculados sem preço de venda preenchido. Preencha o preço de todos os itens vinculados antes de aprovar.
                    </p>
                  </div>
                  <button
                    onClick={() => setConfirmApproveId(null)}
                    className="w-full py-4 rounded-2xl bg-slate-100 text-slate-600 font-black text-sm uppercase tracking-widest hover:bg-slate-200 transition-all"
                  >
                    Entendi
                  </button>
                </>
              ) : (
              <>
              {/* Texto */}
              <div className="text-center mb-7 px-2">
                <h3 className="text-lg font-black text-slate-900 mb-2">Aprovar esta nota?</h3>
                <p className="text-sm text-slate-500 leading-relaxed">
                  <span className="font-bold text-slate-800">{confirmNote.fileName}</span>{' '}
                  será movida para a seção{' '}
                  <span className="font-bold text-emerald-500">Aprovados</span>.{' '}
                  Essa ação não pode ser desfeita.
                </p>
              </div>

              {pendingShortages > 0 && <PendingShortagesWarning count={pendingShortages} />}

              {/* Botão confirmar */}
              <button
                onClick={() => {
                  onApproveNote(confirmNote.id);
                  setConfirmApproveId(null);
                }}
                className="w-full py-4 rounded-2xl bg-emerald-500 text-white font-black text-sm uppercase tracking-widest hover:bg-emerald-600 transition-all flex items-center justify-center gap-2 active:scale-95 mb-2"
              >
                <CheckCircle2 size={16} />
                Confirmar Aprovação
              </button>

              {/* Cancelar */}
              <button
                onClick={() => setConfirmApproveId(null)}
                className="w-full py-3 text-slate-400 font-bold text-xs uppercase tracking-widest hover:text-slate-600 transition-colors"
              >
                Cancelar
              </button>
              </>
              )}
            </motion.div>
          </div>
          );
        })()}
      </AnimatePresence>

      <AddSupplierModal
        isOpen={showAddSupplier}
        onClose={() => { setShowAddSupplier(false); setEditingSupplier(null); }}
        editingSupplier={editingSupplier}
        onSuccess={() => { fetchPickerSuppliers(); }}
      />

      <AddManufacturerModal
        isOpen={showAddManufacturer}
        onClose={() => { setShowAddManufacturer(false); setEditingManufacturer(null); }}
        editingManufacturer={editingManufacturer}
        onSuccess={() => { fetchPickerManufacturers(); }}
      />

      {/* ── Link Transaction Modal ─────────────────────────────────────────── */}
      {linkingNote && (
        <LinkTransactionModal
          note={linkingNote}
          isOpen={!!linkingNote}
          onClose={() => setLinkingNote(null)}
          onLink={(transactionId) => {
            onLinkNote?.(linkingNote.id, transactionId);
            setLinkingNote(null);
          }}
        />
      )}
    </div>
  );
}
