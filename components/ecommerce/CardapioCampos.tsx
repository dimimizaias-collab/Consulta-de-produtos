'use client';

import { Plus, ShoppingBag, Trash2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { btnCls, deleteBtnCls, inputCls, labelCls, sectionCls, sectionHeadCls, sectionTitleCls } from '@/components/inventory/labelUi';
import type { Especificacao } from './EcommercePage';

/** Produto aberto pela página E-commerce: o que é só do cardápio desta loja. */
export interface EdicaoCardapio {
  companyId: string;
  /** Soma das caixas de estoque da loja. */
  quantidade: number;
  publicar: boolean;
  /** Vazio = usa o nome do cadastro. */
  nome: string;
  especificacoes: Especificacao[];
}

const SUGESTOES = ['Material', 'Cor', 'Medidas', 'Capacidade', 'Peso', 'Quantidade na embalagem'];

/** Colunas de cardapio_produtos. Lança erro se uma especificação estiver pela metade. */
export function colunasCardapio(e: EdicaoCardapio, nomeCadastro: string) {
  const especificacoes = e.especificacoes.map(s => ({ nome: s.nome.trim(), valor: s.valor.trim() })).filter(s => s.nome || s.valor);
  if (especificacoes.some(s => !s.nome || !s.valor)) throw new Error('Preencha os dois lados de cada especificação, ou apague a linha.');
  const nome = e.nome.trim();
  return { publicar: e.publicar, nome: nome && nome !== nomeCadastro.trim() ? nome : null, especificacoes };
}

/** Parte "Cardápio" da janela Editar Produto. Fica dentro do <form> dela: todo botão é type="button". */
export function CardapioCampos({ valor, nomeCadastro, onChange }: {
  valor: EdicaoCardapio;
  nomeCadastro: string;
  onChange: (valor: EdicaoCardapio) => void;
}) {
  const specs = valor.especificacoes;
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
          <label>
            <span className={labelCls}>Nome no cardápio (opcional)</span>
            <input value={valor.nome} onChange={e => onChange({ ...valor, nome: e.target.value })} placeholder={nomeCadastro} className={inputCls} />
          </label>
          <label className="flex items-center gap-2 text-[13px] font-bold text-on-surface cursor-pointer">
            <input type="checkbox" checked={valor.publicar} onChange={e => onChange({ ...valor, publicar: e.target.checked })} className="w-4 h-4 accent-[#D81E1E]" />
            Ativo no cardápio
          </label>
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
