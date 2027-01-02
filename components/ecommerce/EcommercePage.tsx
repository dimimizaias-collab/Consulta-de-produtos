'use client';

import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Building2, Edit2, FileSpreadsheet, ImageOff, Loader2, Search } from 'lucide-react';
import { cn } from '@/lib/utils';
import { supabase } from '@/lib/supabase';
import { useCompanyScope } from '@/lib/company-scope';
import { btnCls, inputCls, sectionCls, segBtnCls, segCls } from '@/components/inventory/labelUi';
import { squareTabCls } from '@/components/shared/squareTabs';
import { useCurrentRole } from '@/lib/current-role';
import { useViewMode } from '@/lib/view-mode';
import { usePedidosNovos } from '@/lib/pedidos-novos';
import { CatalogoImportModal } from './CatalogoImportModal';
import { PedidosPanel } from './PedidosPanel';

export interface Especificacao { nome: string; valor: string }

/** Item de cardapio_lista(): nas caixas da loja ou já configurado no catálogo. */
export interface ItemCatalogo {
  id: string;
  nome_cadastro: string;
  sku: string | null;
  ean: string | null;
  foto: string | null;
  marca: string | null;
  categoria: string | null;
  /** Ausente até rodar 20261231_cardapio_subcategoria.sql. */
  subcategoria?: string | null;
  publicar: boolean;
  caracteristicas: string[];
  especificacoes: Especificacao[];
  preco: number | null;
  /** Ausente até rodar 20270104_cardapio_promocional.sql. */
  preco_promocional?: number | null;
  /** Saldo das caixas. */
  quantidade: number;
  /** Em pedidos abertos. Ausente até rodar 20270103_pedidos_reserva.sql. */
  reservado?: number;
}
type Filtro = 'todos' | 'ativos' | 'pendentes' | 'inativos';

// Mesma margem padrão do servidor (CARDAPIO_MARGEM): até este saldo o produto não aparece ao cliente.
const MARGEM = 2;

export const fmtPreco = (v: number | null) =>
  v && v > 0 ? Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) : 'sem preço';

/** O promocional só vale abaixo do preço de venda (mesma regra de cardapio_publico). */
const emPromocao = (i: ItemCatalogo) => !!i.preco_promocional && Number(i.preco_promocional) < Number(i.preco);

/** Por que um produto ativo não aparece ao cliente. */
const pendencia = (i: ItemCatalogo): string | null =>
  !i.publicar ? null : !(Number(i.preco) > 0) ? 'sem preço' : i.quantidade - (i.reservado ?? 0) <= MARGEM ? 'saldo baixo' : null;

const Linha = memo(function Linha({ item, onPublicar, onEditar }: {
  item: ItemCatalogo;
  onPublicar: (id: string, publicar: boolean) => Promise<string | null>;
  onEditar: (item: ItemCatalogo) => void;
}) {
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const nome = item.nome_cadastro;
  const aviso = pendencia(item);
  const detalhes = item.caracteristicas.length + item.especificacoes.length;

  const alternar = async () => {
    setSalvando(true);
    setErro(await onPublicar(item.id, !item.publicar) ?? '');
    setSalvando(false);
  };

  return (
    <div className="flex items-center gap-3 px-3 py-2 bg-white dark:bg-[#1E1E18] border-b border-[#E0D8BF] dark:border-white/[0.10]">
      <button
        type="button"
        role="switch"
        aria-checked={item.publicar}
        aria-label={`${nome} no catálogo`}
        title={item.publicar ? 'Ativo no catálogo' : 'Fora do catálogo'}
        disabled={salvando}
        onClick={alternar}
        className={cn('relative w-10 h-[22px] shrink-0 rounded-full transition-colors disabled:opacity-50', item.publicar ? 'bg-emerald-600' : 'bg-on-surface/20')}
      >
        <span className={cn('absolute top-[3px] left-[3px] w-4 h-4 rounded-full bg-white transition-transform', item.publicar && 'translate-x-[18px]')} />
      </button>
      <div className="w-11 h-11 shrink-0 flex items-center justify-center overflow-hidden bg-on-surface/5 text-on-surface/25">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {item.foto ? <img src={item.foto} alt="" loading="lazy" className="w-full h-full object-contain" /> : <ImageOff size={16} />}
      </div>
      <div className="flex-1 min-w-0">
        <p className="line-clamp-2 sm:line-clamp-1 break-words text-[13px] leading-tight font-bold text-on-surface">{nome}</p>
        <p className="truncate text-[11px] font-semibold text-on-surface/50">
          {item.categoria ?? 'Sem categoria'}{item.subcategoria && ` › ${item.subcategoria}`}{item.marca && ` · ${item.marca}`}{detalhes > 0 && ` · ${detalhes} detalhe${detalhes > 1 ? 's' : ''}`}{item.sku && ` · SKU ${item.sku}`}
        </p>
        {erro && <p className="text-[11px] font-bold text-[#D81E1E]">{erro}</p>}
      </div>
      <div className="shrink-0 text-right whitespace-nowrap text-[12px] font-bold text-on-surface tabular-nums">
        {emPromocao(item)
          ? <p title="Preço promocional no catálogo"><s className="mr-1.5 text-[11px] font-semibold text-on-surface/50">{fmtPreco(item.preco)}</s><span className="text-[#D81E1E]">{fmtPreco(item.preco_promocional!)}</span></p>
          : <p>{fmtPreco(item.preco)}</p>}
        <p className={aviso ? 'text-[#92400E] dark:text-[#FCD34D]' : 'text-on-surface/45'} title={aviso ? 'Ativo, mas não aparece ao cliente' : undefined}>
          {aviso === 'saldo baixo' ? `saldo baixo: ${item.quantidade}` : `${item.quantidade} un.`}
        </p>
        {!!item.reservado && <p className="text-[11px] text-on-surface/60" title="Unidades em pedidos ainda não concluídos">{item.reservado} em pedidos</p>}
      </div>
      <button type="button" onClick={() => onEditar(item)} aria-label={`Editar ${nome}`} className={cn(btnCls, 'shrink-0 px-3')}>
        <Edit2 size={13} /> <span className="hidden sm:inline">Editar</span>
      </button>
    </div>
  );
});

export function EcommercePage({ onEditar, versao }: {
  /** Abre o cadastro do produto (a janela fica em app/page.tsx). */
  onEditar: (item: ItemCatalogo, companyId: string) => void;
  /** Muda quando o cadastro é salvo, para recarregar a lista. */
  versao: number;
}) {
  // A loja do usuário: "Visualizar dados de" (admin) ou a que ele escolheu no Estoque (demais).
  const { estoqueCompany, companies, isAdmin, setEstoqueCompany } = useCompanyScope();
  // Admin em "Todas" ou "Pessoal": a escolha vale só enquanto a página está aberta, para não
  // filtrar as outras páginas (no celular não há a lista do topo para desfazer).
  // Pedidos: todos os funcionários. Produtos do catálogo: só admin.
  const { isAdmin: podeEditar } = useCurrentRole();
  const { novos } = usePedidosNovos();
  const { isMobileView } = useViewMode();
  const [aba, setAba] = useState<'pedidos' | 'produtos'>('pedidos');
  const [provisoria, setProvisoria] = useState<string | null>(null);
  const loja = estoqueCompany ?? companies.find(c => c.id === provisoria) ?? (companies.length === 1 ? companies[0] : null);

  const abas = [
    ['pedidos', `Pedidos${novos > 0 ? ` (${novos} ${novos === 1 ? 'novo' : 'novos'})` : ''}`],
    ['produtos', 'Produtos'],
  ] as const;

  if (loja) {
    return (
      <div className="!mt-0 space-y-3">
        {/* No computador: abas penduradas no cabeçalho, como nas outras páginas (-ml-7/-mt-5
            desfazem o padding do conteúdo). No celular o cabeçalho é outro: seguem como botões. */}
        {podeEditar && (
          <div className={isMobileView ? cn(segCls, 'w-fit') : 'sticky top-11 z-20 -ml-7 -mt-5 w-max flex'}>
            {abas.map(([id, rotulo], i) => (
              <button
                key={id}
                type="button"
                onClick={() => setAba(id)}
                className={isMobileView ? cn(segBtnCls(aba === id), 'h-8 px-4 text-[10px]') : squareTabCls(aba === id, i === 0)}
              >
                <span className={cn(!isMobileView && 'transition-opacity', !isMobileView && aba !== id && 'opacity-55 hover:opacity-85')}>{rotulo}</span>
              </button>
            ))}
          </div>
        )}
        {aba === 'produtos' && podeEditar
          ? <Catalogo key={loja.id} companyId={loja.id} companyName={loja.nome_fantasia} onEditar={onEditar} versao={versao} />
          : <PedidosPanel key={loja.id} companyId={loja.id} />}
      </div>
    );
  }
  if (!companies.length) return null;
  return (
    <div className="!mt-0 space-y-3">
      <p className="text-[13px] font-bold text-on-surface/70">De qual loja você quer ver os pedidos e o catálogo?</p>
      <div className="flex flex-wrap gap-2">
        {companies.map(c => (
          <button key={c.id} type="button" onClick={() => (isAdmin ? setProvisoria : setEstoqueCompany)(c.id)} className={btnCls}>
            <Building2 size={14} /> {c.nome_fantasia}
          </button>
        ))}
      </div>
    </div>
  );
}

function Catalogo({ companyId, companyName, onEditar, versao }: {
  companyId: string; companyName: string; onEditar: (item: ItemCatalogo, companyId: string) => void; versao: number;
}) {
  const [itens, setItens] = useState<ItemCatalogo[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState('');
  const [busca, setBusca] = useState('');
  const [filtro, setFiltro] = useState<Filtro>('todos');
  const [categoria, setCategoria] = useState('');
  const [importando, setImportando] = useState(false);

  const carregar = useCallback(async () => {
    setErro('');
    const { data, error } = await supabase.rpc('cardapio_lista', { p_company: companyId });
    if (error) {
      console.error('[e-commerce] lista', error);
      setErro(error.code === 'PGRST202'
        ? 'O catálogo ainda não foi criado no banco. Rode 20261229_cardapio_publico.sql no Supabase.'
        : `Não foi possível carregar o catálogo: ${error.message}`);
    } else setItens(data ?? []);
    setCarregando(false);
  }, [companyId]);
  useEffect(() => { carregar(); }, [carregar, versao]);

  const publicarItem = useCallback(async (id: string, publicar: boolean): Promise<string | null> => {
    // .select() confirma a gravação: sem permissão, o banco pode não devolver erro.
    const { data, error } = await supabase.from('cardapio_produtos')
      .upsert({ company_id: companyId, product_id: id, publicar, updated_at: new Date().toISOString() }, { onConflict: 'company_id,product_id' })
      .select('product_id');
    if (error || !data?.length) {
      console.error('[e-commerce] salvar', error);
      return `Não foi salvo: ${error?.message ?? 'sem permissão.'}`;
    }
    setItens(prev => prev.map(i => (i.id === id ? { ...i, publicar } : i)));
    return null;
  }, [companyId]);

  const categorias = useMemo(
    () => Array.from(new Set(itens.map(i => i.categoria).filter((c): c is string => !!c))).sort((a, b) => a.localeCompare(b, 'pt-BR')),
    [itens],
  );
  const contagem = useMemo(() => ({
    todos: itens.length,
    ativos: itens.filter(i => i.publicar).length,
    pendentes: itens.filter(pendencia).length,
    inativos: itens.filter(i => !i.publicar).length,
  }), [itens]);
  const visiveis = useMemo(() => {
    const q = busca.trim().toLowerCase();
    return itens.filter(i =>
      (filtro === 'todos' || (filtro === 'pendentes' ? !!pendencia(i) : i.publicar === (filtro === 'ativos')))
      && (!categoria || i.categoria === categoria)
      && (!q || [i.nome_cadastro, i.marca, i.categoria, i.subcategoria, i.sku, i.ean].some(v => v?.toLowerCase().includes(q))));
  }, [itens, busca, filtro, categoria]);

  if (erro) {
    return (
      <p className="flex items-start gap-2 px-3 py-2.5 border border-[#D81E1E]/30 bg-[#D81E1E]/[0.06] text-[12px] font-bold text-[#D81E1E]">
        <AlertTriangle size={14} className="shrink-0 mt-px" /> {erro}
      </p>
    );
  }

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-64">
          <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-on-surface/30 pointer-events-none" />
          <input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Nome, marca, categoria, SKU…" className={cn(inputCls, 'pl-8')} />
        </div>
        <select value={categoria} onChange={e => setCategoria(e.target.value)} aria-label="Filtrar por categoria" className={cn(inputCls, 'w-auto')}>
          <option value="">Todas as categorias</option>
          {categorias.map(c => <option key={c} value={c}>{c}</option>)}
        </select>
        <select value={filtro} onChange={e => setFiltro(e.target.value as Filtro)} aria-label="Filtrar por situação" className={cn(inputCls, 'w-auto')}>
          {([['todos', 'Todos os produtos'], ['ativos', 'Ativos'], ['pendentes', 'Ativos que não aparecem'], ['inativos', 'Inativos']] as const).map(([v, rotulo]) => (
            <option key={v} value={v}>{rotulo} ({contagem[v]})</option>
          ))}
        </select>
        <button type="button" onClick={() => setImportando(true)} disabled={carregando} className={cn(btnCls, 'sm:ml-auto')}>
          <FileSpreadsheet size={14} /> Importar planilha
        </button>
      </div>

      <div className={sectionCls}>
        {carregando ? (
          <div className="flex justify-center py-10"><Loader2 size={18} className="animate-spin text-on-surface/30" /></div>
        ) : visiveis.length === 0 ? (
          <p className="py-10 text-center text-[12px] font-semibold text-on-surface/45">
            {itens.length === 0 ? 'Nenhum produto nas caixas desta loja.' : 'Nenhum produto com esse filtro.'}
          </p>
        ) : visiveis.map(i => <Linha key={i.id} item={i} onPublicar={publicarItem} onEditar={i => onEditar(i, companyId)} />)}
      </div>

      {importando && <CatalogoImportModal companyId={companyId} companyName={companyName} onClose={() => setImportando(false)} onChanged={carregar} />}
    </div>
  );
}
