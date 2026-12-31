'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ChevronRight, Loader2, MapPin, MessageCircle, Search, ShoppingBag, Store, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { supabase } from '@/lib/supabase';
import { useCurrentRole } from '@/lib/current-role';
import { usePedidosNovos } from '@/lib/pedidos-novos';
import {
  barChipCls, barCls, barSubtitleCls, barTitleCls, btnCls, btnPrimaryCls, closeBtnCls, footerCls, inputCls, labelCls, modalBackdropCls, modalCls,
  sectionCls, sectionHeadCls, sectionTitleCls, segBtnCls, segCls,
} from '@/components/inventory/labelUi';
import { fmtPreco } from './EcommercePage';
import { SeparacaoTab, useSeparacao } from './SeparacaoTab';

type Status = 'novo' | 'confirmado' | 'separacao' | 'pronto' | 'entrega' | 'concluido' | 'cancelado';
export interface Pedido {
  id: string;
  company_id: string;
  numero: number;
  status: Status;
  tipo: 'loja' | 'casa';
  nome: string;
  telefone: string | null;
  rua: string | null;
  bairro: string | null;
  complemento: string | null;
  observacao: string | null;
  itens: { codigo: string; product_id: string | null; ean: string | null; nome: string; preco: number; quantidade: number }[];
  total: number;
  motivo: string | null;
  created_at: string;
  dados_apagados_em: string | null;
}
interface Evento { id: number; status: Status; por: string; motivo: string | null; created_at: string }

const COLUNAS = 'id, company_id, numero, status, tipo, nome, telefone, rua, bairro, complemento, observacao, itens, total, motivo, created_at, dados_apagados_em';
const MAX = 500;
const ROTULO: Record<Status, string> = {
  novo: 'Novo', confirmado: 'Confirmado', separacao: 'Em separação', pronto: 'Pronto para retirada',
  entrega: 'Saiu para entrega', concluido: 'Concluído', cancelado: 'Cancelado',
};
const ACAO: Partial<Record<Status, string>> = {
  confirmado: 'Confirmar pedido', separacao: 'Começar separação', pronto: 'Pronto para retirada', entrega: 'Saiu para entrega', concluido: 'Concluir pedido',
};
const COR: Record<Status, string> = {
  novo: 'bg-[#D81E1E] text-white',
  confirmado: 'bg-[#FFE500] text-[#1A1A0E]',
  separacao: 'bg-[#FFE500] text-[#1A1A0E]',
  pronto: 'bg-emerald-600 text-white',
  entrega: 'bg-emerald-600 text-white',
  concluido: 'bg-on-surface/10 text-on-surface/70',
  cancelado: 'bg-on-surface/10 text-on-surface/50 line-through',
};
const etapas = (tipo: Pedido['tipo']): Status[] => ['novo', 'confirmado', 'separacao', tipo === 'loja' ? 'pronto' : 'entrega', 'concluido'];
const aberto = (p: Pedido) => p.status !== 'concluido' && p.status !== 'cancelado';
const unidades = (p: Pedido) => p.itens.reduce((t, i) => t + i.quantidade, 0);
const quando = (iso: string) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const fmtTelefone = (t: string) => t.replace(/^(\d{2})(\d{4,5})(\d{4})$/, '($1) $2-$3');
const semAcento = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const Selo = ({ status }: { status: Status }) => (
  <span className={cn('inline-block px-2 py-1 text-[10px] font-extrabold whitespace-nowrap', COR[status])}>{ROTULO[status]}</span>
);

export function PedidosPanel({ companyId }: { companyId: string }) {
  const { pulso, conferir } = usePedidosNovos();
  const [pedidos, setPedidos] = useState<Pedido[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState('');
  const [busca, setBusca] = useState('');
  const [filtro, setFiltro] = useState<'abertos' | 'todos' | Status>('abertos');
  const [abertoId, setAbertoId] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    const { data, error } = await supabase.from('pedidos').select(COLUNAS).eq('company_id', companyId).order('numero', { ascending: false }).limit(MAX);
    if (error) {
      console.error('[pedidos] lista', error);
      setErro(error.code === 'PGRST205' || error.code === '42P01'
        ? 'A central de pedidos ainda não foi criada no banco. Rode 20270101_pedidos.sql no Supabase.'
        : `Não foi possível atualizar os pedidos: ${error.message}`);
    } else { setErro(''); setPedidos((data ?? []) as Pedido[]); }
    setCarregando(false);
  }, [companyId]);
  useEffect(() => { carregar(); }, [carregar, pulso]);

  const contagem = useMemo(() => {
    const c: Record<string, number> = { todos: pedidos.length, abertos: pedidos.filter(aberto).length };
    for (const p of pedidos) c[p.status] = (c[p.status] ?? 0) + 1;
    return c;
  }, [pedidos]);
  const visiveis = useMemo(() => {
    const q = semAcento(busca.trim()).replace(/^#/, ''), digitos = q.replace(/\D/g, '');
    return pedidos.filter(p => (filtro === 'todos' || (filtro === 'abertos' ? aberto(p) : p.status === filtro))
      && (!q || String(p.numero) === q || semAcento(p.nome).includes(q) || (digitos.length >= 4 && !!p.telefone?.includes(digitos))));
  }, [pedidos, busca, filtro]);
  const selecionado = pedidos.find(p => p.id === abertoId) ?? null;

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-64">
          <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-on-surface/30 pointer-events-none" />
          <input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Número, nome ou telefone…" className={cn(inputCls, 'pl-8')} />
        </div>
        <select value={filtro} onChange={e => setFiltro(e.target.value as typeof filtro)} aria-label="Filtrar por status" className={cn(inputCls, 'w-auto')}>
          <option value="abertos">Em aberto ({contagem.abertos})</option>
          {(Object.keys(ROTULO) as Status[]).map(s => <option key={s} value={s}>{ROTULO[s]} ({contagem[s] ?? 0})</option>)}
          <option value="todos">Todos os pedidos ({contagem.todos})</option>
        </select>
      </div>
      {erro && (
        <p className="flex items-start gap-2 px-3 py-2.5 border border-[#D81E1E]/30 bg-[#D81E1E]/[0.06] text-[12px] font-bold text-[#D81E1E]">
          <AlertTriangle size={14} className="shrink-0 mt-px" /> {erro}
        </p>
      )}

      <div className={sectionCls}>
        {carregando ? (
          <div className="flex justify-center py-10"><Loader2 size={18} className="animate-spin text-on-surface/30" /></div>
        ) : visiveis.length === 0 ? (
          <p className="py-10 text-center text-[12px] font-semibold text-on-surface/45">
            {pedidos.length === 0 ? 'Nenhum pedido feito pelo catálogo desta loja ainda.' : filtro === 'abertos' && !busca ? 'Nenhum pedido em aberto.' : 'Nenhum pedido com esse filtro.'}
          </p>
        ) : visiveis.map(p => (
          <button key={p.id} type="button" onClick={() => setAbertoId(p.id)}
            className="w-full flex items-center gap-3 px-3 py-2.5 text-left bg-white dark:bg-[#1E1E18] border-b border-[#E0D8BF] dark:border-white/[0.10] last:border-b-0 hover:bg-[#FFF8D0] dark:hover:bg-white/[0.04] transition-colors">
            <span className="w-12 shrink-0 text-[15px] font-black tabular-nums text-on-surface">{p.numero}</span>
            <span className="flex-1 min-w-0">
              <span className="block truncate text-[13px] font-bold text-on-surface">{p.nome}</span>
              <span className="block truncate text-[11px] font-semibold text-on-surface/55">
                {quando(p.created_at)}, {p.tipo === 'loja' ? 'retirada' : `entrega${p.bairro ? ` em ${p.bairro}` : ''}`}
              </span>
              <span className="sm:hidden block mt-1"><Selo status={p.status} /></span>
            </span>
            <span className="hidden sm:block"><Selo status={p.status} /></span>
            <span className="w-20 shrink-0 text-right">
              <span className="block text-[13px] font-extrabold tabular-nums text-on-surface">{fmtPreco(p.total)}</span>
              <span className="block text-[11px] font-semibold text-on-surface/45">{unidades(p)} un.</span>
            </span>
            <ChevronRight size={15} className="shrink-0 text-on-surface/30" />
          </button>
        ))}
      </div>
      {pedidos.length === MAX && <p className="text-[11px] font-semibold text-on-surface/45">Mostrando os {MAX} pedidos mais recentes.</p>}

      {selecionado && <PedidoModal key={selecionado.id} pedido={selecionado} onClose={() => setAbertoId(null)} onMudou={() => { carregar(); conferir(); }} />}
    </div>
  );
}

function PedidoModal({ pedido: p, onClose, onMudou }: { pedido: Pedido; onClose: () => void; onMudou: () => void }) {
  const { loaded, isAdmin, role } = useCurrentRole();
  const chefe = loaded && (isAdmin || role === 'gerente');
  const [eventos, setEventos] = useState<Evento[]>([]);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const [cancelando, setCancelando] = useState(false);
  const [motivo, setMotivo] = useState('');
  const [aba, setAba] = useState<'pedido' | 'separacao'>(p.status === 'separacao' ? 'separacao' : 'pedido');
  const sep = useSeparacao(p);

  useEffect(() => {
    let vivo = true;
    supabase.from('pedido_eventos').select('id, status, por, motivo, created_at').eq('pedido_id', p.id).order('id')
      .then(({ data }) => { if (vivo && data) setEventos(data as Evento[]); });
    return () => { vivo = false; };
  }, [p.id, p.status]);
  useEffect(() => {
    const tecla = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', tecla);
    return () => document.removeEventListener('keydown', tecla);
  }, [onClose]);

  const mudar = async (para: Status) => {
    setSalvando(true);
    setErro('');
    const { error } = await supabase.rpc('pedido_mudar_status', { p_id: p.id, p_de: p.status, p_para: para, p_motivo: para === 'cancelado' ? motivo : null });
    if (error) setErro(error.message);
    else { setCancelando(false); setMotivo(''); if (para === 'separacao') setAba('separacao'); }
    onMudou(); // também no erro: outra pessoa pode ter mudado
    setSalvando(false);
  };

  const fluxo = etapas(p.tipo);
  const proximo = aberto(p) ? fluxo[fluxo.indexOf(p.status) + 1] : undefined;
  const outros = (aberto(p) || chefe) ? fluxo.filter(s => s !== 'novo' && s !== p.status && s !== proximo) : [];
  const falta = sep.pronto ? sep.total - sep.separado : 0;
  const texto = `Olá, ${p.nome}! Sobre o seu pedido nº ${p.numero} no Universo do R$1,99: `;

  return (
    <div className="fixed inset-0 z-[120] flex items-end sm:items-center justify-center sm:p-4" role="dialog" aria-modal="true" aria-label={`Pedido ${p.numero}`}>
      <div className={modalBackdropCls} onClick={onClose} />
      <div className={cn(modalCls, 'sm:max-w-2xl')}>
        <div className={barCls}>
          <span className={barChipCls}><ShoppingBag size={15} /></span>
          <div className="min-w-0 flex-1">
            <p className={barTitleCls}>Pedido nº {p.numero}</p>
            <p className={barSubtitleCls}>{quando(p.created_at)}</p>
          </div>
          <Selo status={p.status} />
          <button type="button" onClick={onClose} aria-label="Fechar" className={closeBtnCls}><X size={15} /></button>
        </div>

        <div className="px-3 pt-3 shrink-0">
          <div role="tablist" className={segCls}>
            {(['pedido', 'separacao'] as const).map(a => (
              <button key={a} type="button" role="tab" aria-selected={aba === a} onClick={() => setAba(a)} className={cn(segBtnCls(aba === a), 'flex-1 h-8 justify-center text-[11px]')}>
                {a === 'pedido' ? 'Pedido' : `Separação${sep.pronto ? ` (${sep.separado}/${sep.total})` : ''}`}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3">
          {erro && <p className="px-3 py-2 border border-[#D81E1E]/30 bg-[#D81E1E]/[0.06] text-[12px] font-bold text-[#D81E1E]">{erro}</p>}
          {p.motivo && <p className="px-3 py-2 border border-[#E0D8BF] dark:border-white/[0.10] text-[12px] font-bold text-on-surface/70">Cancelado: {p.motivo}</p>}

          {aba === 'separacao' ? <SeparacaoTab pedido={p} sep={sep} onMudou={onMudou} /> : <>
          <section className={sectionCls}>
            <div className={sectionHeadCls}>{p.tipo === 'loja' ? <Store size={12} /> : <MapPin size={12} />}<h4 className={sectionTitleCls}>{p.tipo === 'loja' ? 'Retirar na loja' : 'Entregar em casa'}</h4></div>
            <div className="p-3 flex flex-wrap items-start gap-3">
              <div className="flex-1 min-w-[180px] text-[13px] font-semibold text-on-surface space-y-0.5">
                <p className="font-extrabold">{p.nome}</p>
                {p.telefone && <p>{fmtTelefone(p.telefone)}</p>}
                {p.rua && <p>{p.rua}, {p.bairro}</p>}
                {p.complemento && <p>{p.complemento}</p>}
                {p.tipo === 'casa' && !p.dados_apagados_em && <p className="text-on-surface/55">Entrega paga pelo cliente, valor a combinar.</p>}
                {p.observacao && <p className="pt-1.5">Observação: {p.observacao}</p>}
                {p.dados_apagados_em && <p className="text-on-surface/55">Telefone e endereço apagados após 6 meses.</p>}
              </div>
              {p.telefone && (
                <a href={`https://wa.me/55${p.telefone}?text=${encodeURIComponent(texto)}`} target="_blank" rel="noopener noreferrer" className={btnCls}>
                  <MessageCircle size={14} /> Chamar no WhatsApp
                </a>
              )}
            </div>
          </section>

          <section className={sectionCls}>
            <div className={sectionHeadCls}><ShoppingBag size={12} /><h4 className={sectionTitleCls}>Itens</h4></div>
            <ul>
              {p.itens.map(i => (
                <li key={i.codigo} className="flex items-center gap-3 px-3 py-2 bg-white dark:bg-[#1E1E18] border-b border-[#E0D8BF] dark:border-white/[0.10]">
                  <span className="w-9 shrink-0 text-[15px] font-black tabular-nums text-on-surface">{i.quantidade}x</span>
                  <span className="flex-1 min-w-0">
                    <span className="block text-[13px] font-bold text-on-surface">{i.nome}</span>
                    <span className="block text-[11px] font-semibold text-on-surface/50">{i.ean ? `EAN ${i.ean}` : `Código ${i.codigo}`}</span>
                  </span>
                  <span className="text-right text-[12px] font-bold tabular-nums text-on-surface">{fmtPreco(i.preco * i.quantidade)}<span className="block text-[11px] font-semibold text-on-surface/45">{fmtPreco(i.preco)} cada</span></span>
                </li>
              ))}
            </ul>
            <p className="flex justify-between px-3 py-2.5 text-[14px] font-black text-on-surface"><span>Total dos produtos</span><span className="tabular-nums">{fmtPreco(p.total)}</span></p>
          </section>

          <section>
            <h4 className={labelCls}>Histórico</h4>
            <ul className="text-[12px] font-semibold text-on-surface/70 space-y-1">
              {eventos.map(e => <li key={e.id}><b className="text-on-surface">{ROTULO[e.status]}</b>, {quando(e.created_at)}, por {e.por}</li>)}
            </ul>
          </section>
          </>}
        </div>

        {cancelando && sep.aDevolver > 0 && (
          <p className="px-3.5 py-2 border-t border-[#E0D8BF] dark:border-white/[0.10] text-[12px] font-bold text-on-surface/70">
            Este pedido tem {sep.aDevolver} un. fora das caixas. Depois de cancelar, devolva para as caixas na aba Separação.
          </p>
        )}
        {!cancelando && falta > 0 && (p.status === 'separacao' || p.status === 'pronto' || p.status === 'entrega') && (
          <p className="px-3.5 py-2 border-t border-[#E0D8BF] dark:border-white/[0.10] text-[12px] font-bold text-[#D81E1E]">
            {falta === 1 ? 'Falta separar 1 unidade.' : `Falta separar ${falta} unidades.`}
          </p>
        )}
        {cancelando ? (
          <form onSubmit={e => { e.preventDefault(); mudar('cancelado'); }} className={cn(footerCls, 'flex-wrap')}>
            <input autoFocus required maxLength={300} value={motivo} onChange={e => setMotivo(e.target.value)} placeholder="Motivo (o cliente vai ver)" aria-label="Motivo do cancelamento" className={cn(inputCls, 'h-9 flex-1 basis-52')} />
            <button type="button" onClick={() => setCancelando(false)} className={btnCls}>Voltar</button>
            <button type="submit" disabled={salvando || !motivo.trim()} className={btnPrimaryCls}>Cancelar pedido</button>
          </form>
        ) : (proximo || outros.length > 0) && (
          <div className={cn(footerCls, 'flex-wrap')}>
            {chefe && p.status !== 'cancelado' && <button type="button" onClick={() => { setErro(''); setCancelando(true); }} disabled={salvando} className={btnCls}>Cancelar pedido</button>}
            <select value="" onChange={e => mudar(e.target.value as Status)} disabled={salvando} aria-label="Mudar para outro status" className={cn(inputCls, 'h-9 w-auto sm:ml-auto')}>
              <option value="" disabled>{aberto(p) ? 'Outro status…' : 'Reabrir como…'}</option>
              {outros.map(s => <option key={s} value={s}>{ROTULO[s]}</option>)}
            </select>
            {proximo && (
              <button type="button" onClick={() => mudar(proximo)} disabled={salvando} className={cn(btnPrimaryCls, 'flex-1 sm:flex-none')}>
                {salvando && <Loader2 size={14} className="animate-spin" />} {ACAO[proximo]}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
