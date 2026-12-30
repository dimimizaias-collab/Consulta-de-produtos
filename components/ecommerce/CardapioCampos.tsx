'use client';

import { Plus, ShoppingBag, Trash2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { btnCls, deleteBtnCls, inputCls, labelCls, sectionCls, sectionHeadCls, sectionTitleCls } from '@/components/inventory/labelUi';
import { fmtPreco, type Especificacao } from './EcommercePage';

/** Produto aberto pela página E-commerce: o que é só do cardápio desta loja. */
export interface EdicaoCardapio {
  companyId: string;
  /** Soma das caixas de estoque da loja. */
  quantidade: number;
  publicar: boolean;
  especificacoes: Especificacao[];
  /** null = sem promoção; undefined = a coluna ainda não existe no banco. */
  precoPromocional: number | null | undefined;
}

const SUGESTOES = ['Material', 'Cor', 'Medidas', 'Capacidade', 'Peso', 'Quantidade na embalagem'];

/** Colunas de cardapio_produtos. Lança erro se uma especificação estiver pela metade. */
export function colunasCardapio(e: EdicaoCardapio) {
  const especificacoes = e.especificacoes.map(s => ({ nome: s.nome.trim(), valor: s.valor.trim() })).filter(s => s.nome || s.valor);
  if (especificacoes.some(s => !s.nome || !s.valor)) throw new Error('Preencha os dois lados de cada especificação, ou apague a linha.');
  return { publicar: e.publicar, especificacoes, ...(e.precoPromocional !== undefined && { preco_promocional: e.precoPromocional }) };
}

/** O que impede o preço promocional de valer, ou null. */
export function erroPromocional(promocional: number | null | undefined, precoVenda: number): string | null {
  if (!promocional) return null;
  if (!(precoVenda > 0)) return 'Preencha o preço de venda para usar o preço promocional.';
  return promocional < precoVenda ? null : `O preço promocional precisa ser menor que o preço de venda (${fmtPreco(precoVenda)}).`;
}

/** Parte "Cardápio" da janela Editar Produto. Fica dentro do <form> dela: todo botão é type="button". */
export function CardapioCampos({ valor, precoVenda, onChange }: {
  valor: EdicaoCardapio;
  /** Preço de venda digitado na janela, para comparar com o promocional. */
  precoVenda: number;
  onChange: (valor: EdicaoCardapio) => void;
}) {
  const specs = valor.especificacoes;
  const promo = valor.precoPromocional;
  const erroPromo = erroPromocional(promo, precoVenda);
  const mudarSpec = (i: number, campo: Partial<Especificacao>) =>
    onChange({ ...valor, especificacoes: specs.map((s, j) => (j === i ? { ...s, ...campo } : s)) });

  return (
    <div className={sectionCls}>
      <div className={sectionHeadCls}>
        <ShoppingBag size={12} strokeWidth={2.4} className="text-[#D81E1E]" />
        <span className={sectionTitleCls}>Cardápio</span>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 p-2.5 items-start">
        <div className="flex flex-col gap-2.5 min-w-0">
          <label className="flex items-center gap-2 text-[13px] font-bold text-on-surface cursor-pointer">
            <input type="checkbox" checked={valor.publicar} onChange={e => onChange({ ...valor, publicar: e.target.checked })} className="w-4 h-4 accent-[#D81E1E]" />
            Ativo no cardápio
          </label>
          <p className="text-[12px] font-semibold text-on-surface/55">O catálogo mostra o nome do cadastro, com a primeira letra de cada palavra maiúscula.</p>
          <div>
            <label htmlFor="cardapio-promocional" className={labelCls}>Preço promocional</label>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <input
                id="cardapio-promocional"
                type="text"
                inputMode="numeric"
                value={promo ? promo.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : ''}
                onChange={e => onChange({ ...valor, precoPromocional: Number(e.target.value.replace(/\D/g, '').slice(0, 9)) / 100 || null })}
                disabled={promo === undefined}
                placeholder="0,00"
                aria-invalid={!!erroPromo}
                aria-describedby="cardapio-promocional-ajuda"
                className={cn(inputCls, '!w-28 text-right font-mono disabled:opacity-60')}
              />
              <p id="cardapio-promocional-ajuda" className={cn('flex-1 min-w-[180px] text-[12px] font-semibold', erroPromo ? 'text-[#D81E1E]' : 'text-on-surface/55')}>
                {promo === undefined ? 'Rode 20270104_cardapio_promocional.sql no Supabase para usar.'
                  : erroPromo ?? (promo
                    ? <>No catálogo: <s>{fmtPreco(precoVenda)}</s> <b className="text-[13px] text-[#D81E1E]">{fmtPreco(promo)}</b></>
                    : 'Deixe vazio para usar só o preço de venda.')}
              </p>
            </div>
          </div>
        </div>
        <div className="min-w-0">
          <span className={labelCls}>Especificações</span>
          <div className="flex flex-col gap-1.5">
            {specs.map((s, i) => (
              <div key={i} className="flex items-center gap-1.5">
                <input value={s.nome} onChange={e => mudarSpec(i, { nome: e.target.value })} list="cardapio-specs" placeholder="Material" aria-label={`Especificação ${i + 1}: nome`} className={inputCls} />
                <input value={s.valor} onChange={e => mudarSpec(i, { valor: e.target.value })} placeholder="Vidro" aria-label={`Especificação ${i + 1}: valor`} className={inputCls} />
                <button type="button" onClick={() => onChange({ ...valor, especificacoes: specs.filter((_, j) => j !== i) })} aria-label={`Apagar especificação ${i + 1}`} className={deleteBtnCls}><Trash2 size={12} /></button>
              </div>
            ))}
          </div>
          <datalist id="cardapio-specs">{SUGESTOES.map(s => <option key={s} value={s} />)}</datalist>
          <button type="button" onClick={() => onChange({ ...valor, especificacoes: [...specs, { nome: '', valor: '' }] })} className={cn(btnCls, specs.length > 0 && 'mt-2')}><Plus size={13} /> Especificação</button>
        </div>
      </div>
    </div>
  );
}
