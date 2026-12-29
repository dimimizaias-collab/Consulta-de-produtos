'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, FileSpreadsheet, Loader2, Undo2, X } from 'lucide-react';
import * as XLSX from 'xlsx';
import { cn } from '@/lib/utils';
import { supabase } from '@/lib/supabase';
import { lerPlanilhaCardapio, type ItemPlanilha } from '@/lib/cardapioPlanilha';
import {
  barChipCls, barCls, barSubtitleCls, barTitleCls, btnCls, btnPrimaryCls, closeBtnCls, footerCls, modalBackdropCls, modalCls, sectionCls,
} from '@/components/inventory/labelUi';
import { fmtPreco } from './EcommercePage';

interface Lado { no_cardapio: boolean; nome: string | null; categoria: string | null; publicar: boolean; tem_registro: boolean; preco: number | null }
interface ItemPrevia { linha: number; id: string; nome_cadastro: string; quantidade: number; antes: Lado; depois: Lado; mudou: boolean }
interface Previa { loja: string; padrao: boolean; erros: { linha: number; id?: string; mensagem: string }[]; itens: ItemPrevia[]; assinatura?: string }
interface Importacao { id: string; arquivo: string | null; total: number; created_at: string }
interface Desfeito { cardapio: number; precos: number; mantidos: { id: string; nome: string; motivo: string }[] }

const mudouPreco = (i: ItemPrevia) => Number(i.antes.preco ?? 0) !== Number(i.depois.preco ?? 0);
const simNao = (v: boolean) => (v ? 'sim' : 'não');
const cel = 'px-2 py-1.5 align-top border-b border-[#E0D8BF] dark:border-white/[0.10]';

function Troca({ de, para }: { de: string; para: string }) {
  if (de === para) return <span className="text-on-surface/45">{para}</span>;
  return <><span className="text-on-surface/45 line-through">{de}</span> <b>{para}</b></>;
}

export function CatalogoImportModal({ companyId, companyName, onClose, onChanged }: {
  companyId: string;
  companyName: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [arquivo, setArquivo] = useState('');
  const [itens, setItens] = useState<ItemPlanilha[]>([]);
  const [colunas, setColunas] = useState<Record<string, string>>({});
  const [previa, setPrevia] = useState<Previa | null>(null);
  const [conferi, setConferi] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState('');
  const [sucesso, setSucesso] = useState('');
  const [ultima, setUltima] = useState<Importacao | null>(null);
  const [desfazendo, setDesfazendo] = useState<Desfeito | null>(null);

  const carregarUltima = useCallback(async () => {
    const { data } = await supabase.from('cardapio_importacoes').select('id, arquivo, total, created_at')
      .eq('company_id', companyId).is('desfeita_em', null).order('created_at', { ascending: false }).limit(1);
    setUltima(data?.[0] ?? null);
  }, [companyId]);
  useEffect(() => { carregarUltima(); }, [carregarUltima]);

  const mensagemErro = (e: { code?: string; message: string }) => e.code === 'PGRST202'
    ? 'Importação ainda não configurada no banco. Rode a migração 20261229_cardapio_publico.sql no Supabase.'
    : e.message;

  const abrir = async (file: File | undefined) => {
    if (!file) return;
    setArquivo(file.name); setPrevia(null); setConferi(false); setErro(''); setSucesso(''); setDesfazendo(null); setOcupado(true);
    try {
      if (!/\.xlsx$/i.test(file.name)) throw new Error('Use um arquivo .xlsx.');
      const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
      const aba = wb.SheetNames.find(n => n.trim().toLowerCase() === 'produtos');
      if (!aba) throw new Error(`A planilha não tem a aba "Produtos". Abas encontradas: ${wb.SheetNames.join(', ')}.`);
      const ws = wb.Sheets[aba];
      const linhas = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: null, blankrows: true });
      const lida = lerPlanilhaCardapio(linhas, XLSX.utils.decode_range(ws['!ref'] ?? 'A1').s.r + 1);
      setItens(lida.itens); setColunas(lida.colunas);
      if (lida.erros.length) { setPrevia({ loja: companyName, padrao: false, erros: lida.erros, itens: [] }); return; }
      const { data, error } = await supabase.rpc('cardapio_importar', { p_company: companyId, p_itens: lida.itens, p_arquivo: file.name });
      if (error) throw new Error(mensagemErro(error));
      setPrevia(data);
    } catch (e: any) {
      setErro(e.message || 'Não foi possível ler a planilha.');
    } finally {
      setOcupado(false);
    }
  };

  const gravar = async () => {
    if (!previa?.assinatura || !conferi) return;
    setOcupado(true); setErro('');
    const { data, error } = await supabase.rpc('cardapio_importar', {
      p_company: companyId, p_itens: itens, p_arquivo: arquivo, p_assinatura: previa.assinatura,
    });
    setOcupado(false);
    if (error) { setErro(mensagemErro(error)); setConferi(false); return; }
    setPrevia(null); setConferi(false);
    setSucesso(`Importação concluída: ${data.total} produto(s) alterado(s).`);
    carregarUltima(); onChanged();
  };

  const desfazer = async (confirmar: boolean) => {
    if (!ultima) return;
    setOcupado(true); setErro(''); setSucesso('');
    const { data, error } = await supabase.rpc('cardapio_desfazer_importacao', { p_importacao: ultima.id, p_confirmar: confirmar });
    setOcupado(false);
    if (error) { setErro(mensagemErro(error)); setDesfazendo(null); return; }
    if (!confirmar) { setDesfazendo(data); return; }
    setDesfazendo(null);
    setSucesso(`Importação desfeita: ${data.cardapio} item(ns) do catálogo e ${data.precos} preço(s) restaurados. ${data.mantidos.length} mantido(s).`);
    carregarUltima(); onChanged();
  };

  const mudam = useMemo(() => previa?.itens.filter(i => i.mudou) ?? [], [previa]);
  const resumo = useMemo(() => ({
    precos: mudam.filter(mudouPreco).length,
    novos: mudam.filter(i => !i.antes.tem_registro && i.depois.tem_registro).length,
    publicar: previa?.itens.filter(i => i.depois.publicar).length ?? 0,
    semCaixa: previa?.itens.filter(i => i.depois.publicar && i.quantidade <= 0).length ?? 0,
  }), [mudam, previa]);

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
      <div className={modalBackdropCls} onClick={ocupado ? undefined : onClose} />
      <div role="dialog" aria-modal="true" aria-label="Importar planilha do catálogo" className={cn(modalCls, 'max-w-5xl')}>
        <div className={barCls}>
          <div className={barChipCls}><FileSpreadsheet size={15} strokeWidth={2.5} /></div>
          <div className="flex-1 min-w-0">
            <p className={barTitleCls}>Importar planilha do catálogo</p>
            <p className={barSubtitleCls}>{companyName}</p>
          </div>
          <button type="button" onClick={onClose} disabled={ocupado} aria-label="Fechar" className={closeBtnCls}><X size={14} strokeWidth={2.5} /></button>
        </div>

        <div className="flex-1 overflow-y-auto p-3.5 flex flex-col gap-3 text-[12.5px] font-semibold text-on-surface">
          <div className="flex flex-wrap items-center gap-2.5">
            <label className={cn(btnCls, 'cursor-pointer', ocupado && 'opacity-45 pointer-events-none')}>
              Escolher arquivo .xlsx
              <input type="file" accept=".xlsx" className="sr-only" onChange={e => { abrir(e.target.files?.[0]); e.target.value = ''; }} />
            </label>
            {arquivo && <span className="truncate">{arquivo}</span>}
            {ocupado && <Loader2 size={15} className="animate-spin text-on-surface/40" />}
          </div>

          {erro && <p className="flex items-start gap-2 text-[#D81E1E] font-bold"><AlertTriangle size={14} className="shrink-0 mt-0.5" /> {erro}</p>}
          {sucesso && <p className="flex items-start gap-2 text-emerald-700 dark:text-emerald-400 font-bold"><CheckCircle2 size={14} className="shrink-0 mt-0.5" /> {sucesso}</p>}

          {previa && previa.erros.length > 0 && (
            <div className={cn(sectionCls, 'p-3')}>
              <p className="font-black text-[#D81E1E]">{previa.erros.length} erro(s). Nada foi gravado: corrija a planilha e escolha o arquivo de novo.</p>
              <ul className="mt-2 max-h-72 overflow-y-auto space-y-0.5">
                {previa.erros.map((e, i) => <li key={i}>{e.linha > 0 && <b>Linha {e.linha}: </b>}{e.mensagem}{e.id && <span className="text-on-surface/45"> ({e.id})</span>}</li>)}
              </ul>
            </div>
          )}

          {previa && previa.erros.length === 0 && (
            <>
              <p>
                <b>{previa.itens.length}</b> produtos na planilha, <b>{mudam.length}</b> com mudança. <b>{resumo.precos}</b> preços mudam
                ({resumo.novos} sem registro nesta loja). <b>{resumo.publicar}</b> marcados para o catálogo
                {resumo.semCaixa > 0 && <>, dos quais <b>{resumo.semCaixa}</b> sem saldo em caixas</>}.
              </p>
              <p className="text-on-surface/55">
                Colunas usadas: {Object.values(colunas).join(' · ')}. Preço vazio ou zero não muda o preço da loja. A categoria da planilha só vale para produto sem categoria no cadastro.
              </p>
              {previa.padrao && (
                <p className="flex items-start gap-2 px-3 py-2 border border-[rgba(251,191,36,0.55)] bg-[#FFFBEB] dark:bg-[rgba(251,191,36,0.07)] text-[#92400E] dark:text-[#FCD34D]">
                  <AlertTriangle size={14} className="shrink-0 mt-0.5" />
                  {previa.loja} é a empresa padrão do sistema: o preço geral do cadastro também recebe o preço novo, porque é ele que o app mostra para esta loja.
                </p>
              )}
              {mudam.length > 0 && (
                <div className={cn(sectionCls, 'max-h-[46vh] overflow-auto bg-white dark:bg-[#1E1E18]')}>
                  <table className="w-full min-w-[760px] text-left text-[12px]">
                    <thead className="sticky top-0 bg-[#FFEC4D] text-[#1A1A0E] text-[10px] font-black uppercase tracking-[0.06em]">
                      <tr>{['Linha', 'Produto', 'Categoria', 'Preço antigo', 'Preço novo', 'Mostrar'].map(t => <th key={t} className="px-2 py-1.5">{t}</th>)}</tr>
                    </thead>
                    <tbody>
                      {mudam.map(i => (
                        <tr key={i.id}>
                          <td className={cn(cel, 'text-on-surface/45')}>{i.linha}</td>
                          <td className={cel}><Troca de={i.antes.nome ?? i.nome_cadastro} para={i.depois.nome ?? ''} /></td>
                          <td className={cel}><Troca de={i.antes.categoria ?? '—'} para={i.depois.categoria ?? '—'} /></td>
                          <td className={cn(cel, 'whitespace-nowrap tabular-nums')}>{fmtPreco(i.antes.preco)}</td>
                          <td className={cn(cel, 'whitespace-nowrap tabular-nums', mudouPreco(i) ? 'font-black text-[#D81E1E]' : 'text-on-surface/45')}>
                            {mudouPreco(i) ? fmtPreco(i.depois.preco) : 'não muda'}
                          </td>
                          <td className={cel}><Troca de={simNao(i.antes.publicar)} para={simNao(i.depois.publicar)} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {mudam.length > 0 && (
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={conferi} disabled={ocupado} onChange={e => setConferi(e.target.checked)} className="w-4 h-4 accent-[#D81E1E]" />
                  Conferi a lista e quero gravar {mudam.length} produto(s) em {previa.loja}.
                </label>
              )}
            </>
          )}

          {!previa && ultima && (
            <div className={cn(sectionCls, 'p-3 flex flex-col gap-2')}>
              <p>
                Última importação: <b>{ultima.arquivo ?? 'planilha'}</b>, {new Date(ultima.created_at).toLocaleString('pt-BR')}, {ultima.total} produto(s).
              </p>
              {!desfazendo ? (
                <button type="button" onClick={() => desfazer(false)} disabled={ocupado} className={cn(btnCls, 'self-start')}><Undo2 size={14} /> Desfazer</button>
              ) : (
                <>
                  <p>
                    Voltam aos valores antigos: <b>{desfazendo.cardapio}</b> item(ns) do catálogo e <b>{desfazendo.precos}</b> preço(s).
                    {desfazendo.mantidos.length > 0 && <> <b>{desfazendo.mantidos.length}</b> ficam como estão, porque foram alterados depois:</>}
                  </p>
                  {desfazendo.mantidos.length > 0 && (
                    <ul className="max-h-40 overflow-y-auto">{desfazendo.mantidos.map((m, i) => <li key={i}>{m.nome}: {m.motivo}</li>)}</ul>
                  )}
                  <div className="flex gap-2">
                    <button type="button" onClick={() => desfazer(true)} disabled={ocupado} className={btnPrimaryCls}>Confirmar e desfazer</button>
                    <button type="button" onClick={() => setDesfazendo(null)} disabled={ocupado} className={btnCls}>Cancelar</button>
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        <div className={cn(footerCls, 'justify-end')}>
          <button type="button" onClick={onClose} disabled={ocupado} className={btnCls}>Fechar</button>
          {mudam.length > 0 && (
            <button type="button" onClick={gravar} disabled={ocupado || !conferi} className={btnPrimaryCls}>Gravar importação</button>
          )}
        </div>
      </div>
    </div>
  );
}
