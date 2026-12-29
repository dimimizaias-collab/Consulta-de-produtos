'use client';

import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, FileSpreadsheet, Loader2, Search } from 'lucide-react';
import { cn } from '@/lib/utils';
import { supabase } from '@/lib/supabase';
import { btnCls, inputCls, segBtnCls, segCls, sectionCls } from '../labelUi';
import { CardapioImportModal } from './CardapioImportModal';

/** Item de cardapio_lista(): nas caixas da loja ou já configurado no cardápio. */
interface CardapioItem {
  id: string;
  nome_cadastro: string;
  sku: string | null;
  ean: string | null;
  /** null = ainda não configurado: vale o nome do cadastro como sugestão. */
  nome: string | null;
  categoria: string | null;
  publicar: boolean;
  preco: number | null;
  quantidade: number;
}
type Filtro = 'todos' | 'mostrando' | 'fora' | 'pendentes';
type Campos = { nome: string; categoria: string | null; publicar: boolean };

// Mesma margem padrão do servidor (CARDAPIO_MARGEM): até este saldo o produto não aparece ao cliente.
const MARGEM = 2;

export const fmtPreco = (v: number | null) =>
  v && v > 0 ? Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) : 'sem preço';

/** Por que um produto marcado não aparece ao cliente. */
const pendencia = (i: CardapioItem): string | null =>
  !i.publicar ? null : !(Number(i.preco) > 0) ? 'sem preço' : i.quantidade <= MARGEM ? 'saldo baixo' : null;

const Linha = memo(function Linha({ item, onSalvar }: {
  item: CardapioItem;
  onSalvar: (id: string, campos: Campos) => Promise<string | null>;
}) {
  const [nome, setNome] = useState(item.nome ?? item.nome_cadastro);
  const [categoria, setCategoria] = useState(item.categoria ?? '');
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');

  useEffect(() => { setNome(item.nome ?? item.nome_cadastro); }, [item.nome, item.nome_cadastro]);
  useEffect(() => { setCategoria(item.categoria ?? ''); }, [item.categoria]);

  const salvar = async (publicar: boolean) => {
    const campos = { nome: nome.trim(), categoria: categoria.trim() || null, publicar };
    if (!campos.nome) { setErro('Informe o nome.'); return; }
    if (campos.nome === (item.nome ?? item.nome_cadastro) && campos.categoria === item.categoria && publicar === item.publicar) { setErro(''); return; }
    setSalvando(true);
    setErro(await onSalvar(item.id, campos) ?? '');
    setSalvando(false);
  };
  const aoTeclar = (e: React.KeyboardEvent<HTMLInputElement>) => { if (e.key === 'Enter') e.currentTarget.blur(); };
  const aviso = pendencia(item);

  return (
    <div className="grid grid-cols-[auto_1fr] md:grid-cols-[auto_minmax(0,1fr)_190px_220px] gap-x-3 gap-y-1.5 items-center px-3 py-2 bg-white dark:bg-[#1E1E18] border-b border-[#E0D8BF] dark:border-white/[0.10]">
      <input
        type="checkbox"
        checked={item.publicar}
        disabled={salvando}
        onChange={e => salvar(e.target.checked)}
        aria-label={`Mostrar ${nome} no cardápio`}
        className="w-5 h-5 accent-[#D81E1E] cursor-pointer disabled:opacity-40"
      />
      <div className="min-w-0">
        <input value={nome} onChange={e => setNome(e.target.value)} onBlur={() => salvar(item.publicar)} onKeyDown={aoTeclar} aria-label="Nome no cardápio" className={inputCls} />
        <p className="mt-0.5 truncate text-[10.5px] font-semibold text-on-surface/45">
          {item.nome_cadastro}{item.sku ? ` · SKU ${item.sku}` : ''}{item.ean ? ` · ${item.ean}` : ''}
        </p>
        {erro && <p className="text-[11px] font-bold text-[#D81E1E]">{erro}</p>}
      </div>
      <input
        value={categoria} onChange={e => setCategoria(e.target.value)} onBlur={() => salvar(item.publicar)} onKeyDown={aoTeclar}
        list="cardapio-categorias" placeholder="Categoria" aria-label="Categoria no cardápio" className={cn(inputCls, 'col-start-2 md:col-start-auto')}
      />
      <div className="col-start-2 md:col-start-auto flex items-center gap-2 md:justify-end whitespace-nowrap text-[12px] font-bold text-on-surface tabular-nums">
        {salvando && <Loader2 size={12} className="animate-spin text-on-surface/40" />}
        {aviso && <span className="px-1.5 py-0.5 bg-[#FFFBEB] dark:bg-[rgba(251,191,36,0.07)] text-[10px] font-extrabold uppercase text-[#92400E] dark:text-[#FCD34D]" title="Marcado, mas não aparece ao cliente">{aviso}</span>}
        <span>{fmtPreco(item.preco)}</span>
        <span className="text-on-surface/45">{item.quantidade} un.</span>
      </div>
    </div>
  );
});

export function CardapioManager({ companyId, companyName }: { companyId: string; companyName: string }) {
  const [itens, setItens] = useState<CardapioItem[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState('');
  const [busca, setBusca] = useState('');
  const [filtro, setFiltro] = useState<Filtro>('todos');
  const [importando, setImportando] = useState(false);

  const carregar = useCallback(async () => {
    setErro('');
    const { data, error } = await supabase.rpc('cardapio_lista', { p_company: companyId });
    if (error) {
      console.error('[cardapio] lista', error);
      setErro(error.code === 'PGRST202'
        ? 'Cardápio ainda não configurado no banco. Rode a migração 20261229_cardapio_publico.sql no Supabase.'
        : `Não foi possível carregar o cardápio: ${error.message}`);
    } else setItens(data ?? []);
    setCarregando(false);
  }, [companyId]);

  useEffect(() => { setCarregando(true); setItens([]); carregar(); }, [carregar]);

  const salvar = useCallback(async (id: string, campos: Campos): Promise<string | null> => {
    // .select() confirma a gravação: sem permissão, o banco pode não devolver erro.
    const { data, error } = await supabase.from('cardapio_produtos')
      .upsert({ company_id: companyId, product_id: id, ...campos, updated_at: new Date().toISOString() }, { onConflict: 'company_id,product_id' })
      .select('product_id');
    if (error || !data?.length) {
      console.error('[cardapio] salvar', error);
      return `Não foi salvo: ${error?.message ?? 'sem permissão.'}`;
    }
    setItens(prev => prev.map(i => (i.id === id ? { ...i, ...campos } : i)));
    return null;
  }, [companyId]);

  const categorias = useMemo(
    () => Array.from(new Set(itens.map(i => i.categoria).filter((c): c is string => !!c))).sort((a, b) => a.localeCompare(b, 'pt-BR')),
    [itens],
  );
  const contagem = useMemo(() => ({
    todos: itens.length,
    mostrando: itens.filter(i => i.publicar && !pendencia(i)).length,
    fora: itens.filter(i => !i.publicar).length,
    pendentes: itens.filter(pendencia).length,
  }), [itens]);
  const visiveis = useMemo(() => {
    const q = busca.trim().toLowerCase();
    return itens.filter(i =>
      (filtro === 'todos' || (filtro === 'fora' ? !i.publicar : filtro === 'pendentes' ? !!pendencia(i) : i.publicar && !pendencia(i)))
      && (!q || [i.nome, i.nome_cadastro, i.categoria, i.sku, i.ean].some(v => v?.toLowerCase().includes(q))));
  }, [itens, busca, filtro]);

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-72">
          <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-on-surface/30 pointer-events-none" />
          <input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Nome, categoria, SKU ou EAN…" className={cn(inputCls, 'pl-8')} />
        </div>
        <div className={cn(segCls, 'flex-wrap')}>
          {([['todos', 'Todos'], ['mostrando', 'No cardápio'], ['pendentes', 'Marcado, não aparece'], ['fora', 'Fora']] as const).map(([v, rotulo]) => (
            <button key={v} type="button" onClick={() => setFiltro(v)} className={segBtnCls(filtro === v)}>{rotulo} ({contagem[v]})</button>
          ))}
        </div>
        <button type="button" onClick={() => setImportando(true)} disabled={carregando || !!erro} className={cn(btnCls, 'sm:ml-auto')}>
          <FileSpreadsheet size={14} /> Importar planilha
        </button>
      </div>

      <p className="text-[11.5px] font-semibold text-on-surface/50">
        Nome e categoria valem só no cardápio; o cadastro do produto não muda. O preço é o desta loja. As mudanças são salvas ao sair do campo e chegam ao cliente em alguns minutos.
      </p>

      {erro && (
        <div className="flex items-start gap-2 px-3 py-2.5 border border-[#D81E1E]/30 bg-[#D81E1E]/[0.06] text-[12px] font-bold text-[#D81E1E]">
          <AlertTriangle size={14} className="shrink-0 mt-px" /> {erro}
        </div>
      )}

      {!erro && (
        <div className={sectionCls}>
          {carregando ? (
            <div className="flex justify-center py-10"><Loader2 size={18} className="animate-spin text-on-surface/30" /></div>
          ) : visiveis.length === 0 ? (
            <p className="py-10 text-center text-[12px] font-semibold text-on-surface/45">
              {itens.length === 0 ? 'Nenhum produto nas caixas desta loja.' : 'Nenhum produto com esse filtro.'}
            </p>
          ) : visiveis.map(i => <Linha key={i.id} item={i} onSalvar={salvar} />)}
        </div>
      )}
      <datalist id="cardapio-categorias">{categorias.map(c => <option key={c} value={c} />)}</datalist>

      {importando && (
        <CardapioImportModal companyId={companyId} companyName={companyName} onClose={() => setImportando(false)} onChanged={carregar} />
      )}
    </div>
  );
}
