'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Archive, CheckCircle2, Loader2, Minus, Package, Plus, Undo2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { supabase } from '@/lib/supabase';
import { usePedidosNovos } from '@/lib/pedidos-novos';
import { btnCls, btnPrimaryCls, iconBtnCls, sectionCls } from '@/components/inventory/labelUi';
import type { Pedido } from './PedidosPanel';

interface Separacao { id: number; codigo: string; box_id: string | null; box_code: string | null; quantidade: number; por: string; created_at: string }
interface CaixaDoProduto { id: string; codigo: string; prateleira: string | null; descricao: string | null; quantidade: number }

const pequeno = 'h-8 px-3 text-[11px] shrink-0';
const quando = (iso: string) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

/** Baixas do pedido e caixas da loja onde cada produto está. Atualiza junto com a lista de pedidos. */
export function useSeparacao(p: Pedido) {
  const { pulso } = usePedidosNovos();
  const [baixas, setBaixas] = useState<Separacao[]>([]);
  const [caixas, setCaixas] = useState<Record<string, CaixaDoProduto[]>>({});
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState('');
  const vez = useRef(0);
  const produtos = [...new Set(p.itens.flatMap(i => i.product_id ?? []))].join(',');

  const carregar = useCallback(async () => {
    const minha = ++vez.current;
    const [sep, cont] = await Promise.all([
      supabase.from('pedido_separacoes').select('id, codigo, box_id, box_code, quantidade, por, created_at').eq('pedido_id', p.id).order('id'),
      produtos
        ? supabase.from('box_contents').select('product_id, quantity, storage_boxes!inner(id, code, description, company_id, shelves(name))')
          .in('product_id', produtos.split(',')).eq('storage_boxes.company_id', p.company_id).gt('quantity', 0)
        : Promise.resolve({ data: [], error: null }),
    ]);
    if (minha !== vez.current) return; // chegou depois de uma consulta mais nova
    const falha = sep.error ?? cont.error;
    if (falha) {
      console.error('[pedidos] separação', falha);
      setErro(falha.code === 'PGRST205' || falha.code === '42P01'
        ? 'A separação ainda não foi criada no banco. Rode 20270105_pedidos_separacao.sql no Supabase.'
        : `Não foi possível carregar a separação: ${falha.message}`);
    } else {
      const mapa: Record<string, CaixaDoProduto[]> = {};
      for (const c of (cont.data ?? []) as any[]) {
        const b = c.storage_boxes;
        (mapa[c.product_id] ??= []).push({ id: b.id, codigo: b.code, prateleira: b.shelves?.name ?? null, descricao: b.description, quantidade: c.quantity });
      }
      for (const lista of Object.values(mapa)) lista.sort((a, b) => a.codigo.localeCompare(b.codigo, 'pt-BR', { numeric: true }));
      setErro('');
      setBaixas((sep.data ?? []) as Separacao[]);
      setCaixas(mapa);
    }
    setCarregando(false);
  }, [p.id, p.company_id, produtos]);
  useEffect(() => { carregar(); }, [carregar, pulso, p.status]);

  const total = p.itens.reduce((t, i) => t + i.quantidade, 0);
  const separado = baixas.reduce((t, b) => t + b.quantidade, 0);
  const aDevolver = baixas.reduce((t, b) => t + (b.box_id ? b.quantidade : 0), 0);
  return { baixas, caixas, carregando, erro, carregar, total, separado, aDevolver, pronto: !carregando && !erro };
}

export function SeparacaoTab({ pedido: p, sep, onMudou }: { pedido: Pedido; sep: ReturnType<typeof useSeparacao>; onMudou: () => void }) {
  const [salvando, setSalvando] = useState('');
  const [erro, setErro] = useState('');
  // Quantidade escolhida por item; sem escolha = tudo o que falta.
  const [qtds, setQtds] = useState<Record<string, number>>({});

  const executar = async (chave: string, codigo: string, fn: string, args: Record<string, unknown>) => {
    setSalvando(chave);
    setErro('');
    const { error } = await supabase.rpc(fn, args);
    if (error) setErro(error.message.replace(/^SALDO_INSUFICIENTE: a/, 'A'));
    else setQtds(({ [codigo]: _, ...resto }) => resto);
    await sep.carregar(); // também no erro: outra pessoa pode ter mudado
    onMudou();
    setSalvando('');
  };

  if (sep.carregando) return <div className="flex justify-center py-10"><Loader2 size={18} className="animate-spin text-on-surface/30" /></div>;
  if (sep.erro) return <p className="px-3 py-2 border border-[#D81E1E]/30 bg-[#D81E1E]/[0.06] text-[12px] font-bold text-[#D81E1E]">{sep.erro}</p>;

  const podeBaixar = p.status !== 'novo' && p.status !== 'concluido' && p.status !== 'cancelado';
  const podeDesfazer = p.status !== 'concluido';
  const aviso = p.status === 'novo' ? 'Confirme o pedido para dar baixa nos itens.'
    : p.status === 'concluido' ? 'Pedido concluído. Para mudar a separação, reabra o pedido.'
    : p.status === 'cancelado' ? (sep.aDevolver > 0 ? 'Pedido cancelado com itens fora das caixas. Devolva cada um para a caixa.' : 'Pedido cancelado. Nenhum item para devolver às caixas.')
    : null;

  return (
    <div className="space-y-3">
      {aviso && <p className="px-3 py-2 border border-[#E0D8BF] dark:border-white/[0.10] text-[12px] font-bold text-on-surface/70">{aviso}</p>}
      {erro && <p role="alert" className="px-3 py-2 border border-[#D81E1E]/30 bg-[#D81E1E]/[0.06] text-[12px] font-bold text-[#D81E1E]">{erro}</p>}

      {p.itens.map(i => {
        const baixas = sep.baixas.filter(b => b.codigo === i.codigo);
        const falta = i.quantidade - baixas.reduce((t, b) => t + b.quantidade, 0);
        const qtd = Math.min(qtds[i.codigo] ?? falta, falta);
        const caixas = (i.product_id && sep.caixas[i.product_id]) || [];
        const mudarQtd = (n: number) => setQtds(q => ({ ...q, [i.codigo]: n }));
        return (
          <section key={i.codigo} className={sectionCls}>
            <div className="flex items-center gap-3 px-3 py-2 bg-white dark:bg-[#1E1E18]">
              <span className="w-9 shrink-0 text-[15px] font-black tabular-nums text-on-surface">{i.quantidade}x</span>
              <span className="flex-1 min-w-0">
                <span className="block text-[13px] font-bold text-on-surface">{i.nome}</span>
                <span className="block text-[11px] font-semibold text-on-surface/50">{i.ean ? `EAN ${i.ean}` : `Código ${i.codigo}`}</span>
              </span>
              {falta <= 0
                ? <span className="flex items-center gap-1.5 text-[12px] font-extrabold text-emerald-700 dark:text-emerald-400"><CheckCircle2 size={15} /> Separado</span>
                : <span className="text-[12px] font-extrabold tabular-nums text-on-surface/70">{falta === 1 ? 'Falta 1' : `Faltam ${falta}`}</span>}
            </div>

            {baixas.map(b => (
              <div key={b.id} className="flex items-center gap-2.5 px-3 py-2 border-t border-[#E0D8BF] dark:border-white/[0.10]">
                <CheckCircle2 size={14} className="shrink-0 text-emerald-700 dark:text-emerald-400" />
                <span className="flex-1 min-w-0 text-[12px] font-semibold text-on-surface">
                  <b>{b.quantidade} un. {b.box_code ? `da caixa ${b.box_code}` : 'sem caixa'}</b>
                  {b.box_code && !b.box_id && ' (caixa apagada)'}
                  <span className="block text-[11px] text-on-surface/50">{b.por}, {quando(b.created_at)}</span>
                </span>
                {podeDesfazer && (
                  <button type="button" disabled={!!salvando} className={cn(btnCls, pequeno)}
                    onClick={() => executar(`d${b.id}`, i.codigo, 'pedido_desfazer_separacao', { p_separacao: b.id })}>
                    {salvando === `d${b.id}` ? <Loader2 size={13} className="animate-spin" /> : <Undo2 size={13} />}
                    {p.status === 'cancelado' && b.box_id ? 'Devolver' : 'Desfazer'}
                  </button>
                )}
              </div>
            ))}

            {falta > 0 && p.status !== 'cancelado' && p.status !== 'concluido' && (
              <>
                {podeBaixar && falta > 1 && (
                  <div className="flex items-center gap-2 px-3 py-2 border-t border-[#E0D8BF] dark:border-white/[0.10]">
                    <span className="flex-1 text-[12px] font-bold text-on-surface/70">Quantidade para dar baixa</span>
                    <button type="button" aria-label={`Diminuir quantidade de ${i.nome}`} disabled={qtd <= 1} onClick={() => mudarQtd(qtd - 1)} className={cn(iconBtnCls, 'w-8 h-8 disabled:opacity-40')}><Minus size={13} /></button>
                    <span className="w-7 text-center text-[14px] font-black tabular-nums text-on-surface">{qtd}</span>
                    <button type="button" aria-label={`Aumentar quantidade de ${i.nome}`} disabled={qtd >= falta} onClick={() => mudarQtd(qtd + 1)} className={cn(iconBtnCls, 'w-8 h-8 disabled:opacity-40')}><Plus size={13} /></button>
                  </div>
                )}
                {caixas.map(c => {
                  // Caixa com menos do que o pedido: tira o que tem, o resto sai de outra.
                  const tirar = Math.min(qtd, c.quantidade), chave = `${i.codigo}:${c.id}`;
                  return (
                    <div key={c.id} className="flex items-center gap-2.5 px-3 py-2 border-t border-[#E0D8BF] dark:border-white/[0.10]">
                      <Archive size={14} className="shrink-0 text-on-surface/45" />
                      <span className="flex-1 min-w-0 text-[13px] font-extrabold text-on-surface">
                        Caixa {c.codigo}
                        <span className="block text-[11px] font-semibold text-on-surface/55">
                          {[c.prateleira ?? 'Sem prateleira', c.descricao, `${c.quantidade} un. na caixa`].filter(Boolean).join(', ')}
                        </span>
                      </span>
                      {podeBaixar && (
                        <button type="button" disabled={!!salvando} className={cn(btnPrimaryCls, pequeno)}
                          onClick={() => executar(chave, i.codigo, 'pedido_separar', { p_id: p.id, p_codigo: i.codigo, p_box: c.id, p_quantidade: tirar })}>
                          {salvando === chave && <Loader2 size={13} className="animate-spin" />} Dar baixa{falta > 1 ? ` (${tirar})` : ''}
                        </button>
                      )}
                    </div>
                  );
                })}
                <div className="flex items-center gap-2.5 px-3 py-2 border-t border-[#E0D8BF] dark:border-white/[0.10]">
                  <Package size={14} className="shrink-0 text-on-surface/45" />
                  <span className="flex-1 min-w-0 text-[12px] font-semibold text-on-surface/60">
                    {caixas.length ? 'Pegou em outro lugar da loja?' : 'Este produto não está em nenhuma caixa desta loja.'}
                  </span>
                  {podeBaixar && (
                    <button type="button" disabled={!!salvando} className={cn(btnCls, pequeno)}
                      onClick={() => executar(`${i.codigo}:`, i.codigo, 'pedido_separar', { p_id: p.id, p_codigo: i.codigo, p_box: null, p_quantidade: qtd })}>
                      {salvando === `${i.codigo}:` && <Loader2 size={13} className="animate-spin" />} Separar sem caixa{falta > 1 ? ` (${qtd})` : ''}
                    </button>
                  )}
                </div>
              </>
            )}
          </section>
        );
      })}
    </div>
  );
}
