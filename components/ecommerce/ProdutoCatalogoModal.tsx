'use client';

import { useState } from 'react';
import { Plus, ShoppingBag, Trash2, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  barChipCls, barCls, barSubtitleCls, barTitleCls, btnCls, btnPrimaryCls, closeBtnCls, deleteBtnCls, footerCls, inputCls, labelCls, modalBackdropCls, modalCls,
} from '@/components/inventory/labelUi';
import type { CamposCatalogo, Especificacao, ItemCatalogo } from './EcommercePage';

const SUGESTOES = ['Material', 'Cor', 'Medidas', 'Capacidade', 'Marca', 'Peso', 'Quantidade na embalagem'];

export function ProdutoCatalogoModal({ item, categorias, onSalvar, onClose }: {
  item: ItemCatalogo;
  categorias: string[];
  onSalvar: (id: string, campos: CamposCatalogo) => Promise<string | null>;
  onClose: () => void;
}) {
  const [nome, setNome] = useState(item.nome ?? item.nome_cadastro);
  const [categoria, setCategoria] = useState(item.categoria ?? '');
  const [publicar, setPublicar] = useState(item.publicar);
  const [caracteristicas, setCaracteristicas] = useState(item.caracteristicas.join('\n'));
  const [specs, setSpecs] = useState<Especificacao[]>(item.especificacoes.length ? item.especificacoes : [{ nome: '', valor: '' }]);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');

  const mudarSpec = (i: number, campo: Partial<Especificacao>) => setSpecs(prev => prev.map((s, j) => (j === i ? { ...s, ...campo } : s)));

  const salvar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nome.trim()) { setErro('Informe o nome.'); return; }
    const especificacoes = specs.map(s => ({ nome: s.nome.trim(), valor: s.valor.trim() })).filter(s => s.nome || s.valor);
    if (especificacoes.some(s => !s.nome || !s.valor)) { setErro('Preencha os dois lados de cada especificação, ou apague a linha.'); return; }
    setSalvando(true);
    const falha = await onSalvar(item.id, {
      nome: nome.trim(), categoria: categoria.trim() || null, publicar, especificacoes,
      caracteristicas: caracteristicas.split('\n').map(c => c.trim()).filter(Boolean),
    });
    setSalvando(false);
    if (falha) setErro(falha); else onClose();
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
      <div className={modalBackdropCls} onClick={salvando ? undefined : onClose} />
      <form onSubmit={salvar} role="dialog" aria-modal="true" aria-label="Editar produto do catálogo" className={cn(modalCls, 'max-w-xl')}>
        <div className={barCls}>
          <div className={barChipCls}><ShoppingBag size={15} strokeWidth={2.5} /></div>
          <div className="flex-1 min-w-0">
            <p className={barTitleCls}>Produto no catálogo</p>
            <p className={barSubtitleCls}>{item.nome_cadastro}</p>
          </div>
          <button type="button" onClick={onClose} disabled={salvando} aria-label="Fechar" className={closeBtnCls}><X size={14} strokeWidth={2.5} /></button>
        </div>

        <div className="flex-1 overflow-y-auto p-3.5 flex flex-col gap-3.5">
          <label className="flex items-center gap-2 text-[13px] font-bold text-on-surface cursor-pointer">
            <input type="checkbox" checked={publicar} onChange={e => setPublicar(e.target.checked)} className="w-4 h-4 accent-[#D81E1E]" />
            Ativo no catálogo
          </label>
          <label>
            <span className={labelCls}>Nome para o cliente</span>
            <input value={nome} onChange={e => setNome(e.target.value)} className={inputCls} />
          </label>
          <label>
            <span className={labelCls}>Categoria</span>
            <input value={categoria} onChange={e => setCategoria(e.target.value)} list="catalogo-categorias" placeholder="Escolha ou digite uma nova" className={inputCls} />
            <datalist id="catalogo-categorias">{categorias.map(c => <option key={c} value={c} />)}</datalist>
          </label>
          <label>
            <span className={labelCls}>Características (uma por linha)</span>
            <textarea value={caracteristicas} onChange={e => setCaracteristicas(e.target.value)} rows={4} placeholder={'Vai ao micro-ondas\nTampa com vedação'} className={cn(inputCls, 'h-auto py-2 resize-y')} />
          </label>
          <div>
            <span className={labelCls}>Especificações</span>
            <div className="flex flex-col gap-1.5">
              {specs.map((s, i) => (
                <div key={i} className="flex items-center gap-1.5">
                  <input value={s.nome} onChange={e => mudarSpec(i, { nome: e.target.value })} list="catalogo-specs" placeholder="Material" aria-label={`Especificação ${i + 1}: nome`} className={inputCls} />
                  <input value={s.valor} onChange={e => mudarSpec(i, { valor: e.target.value })} placeholder="Vidro" aria-label={`Especificação ${i + 1}: valor`} className={inputCls} />
                  <button type="button" onClick={() => setSpecs(prev => prev.filter((_, j) => j !== i))} aria-label={`Apagar especificação ${i + 1}`} className={deleteBtnCls}><Trash2 size={12} /></button>
                </div>
              ))}
            </div>
            <datalist id="catalogo-specs">{SUGESTOES.map(s => <option key={s} value={s} />)}</datalist>
            <button type="button" onClick={() => setSpecs(prev => [...prev, { nome: '', valor: '' }])} className={cn(btnCls, 'mt-2')}><Plus size={13} /> Especificação</button>
          </div>
        </div>

        <div className={cn(footerCls, 'justify-end')}>
          {erro && <p className="mr-auto text-[12px] font-bold text-[#D81E1E]">{erro}</p>}
          <button type="button" onClick={onClose} disabled={salvando} className={btnCls}>Cancelar</button>
          <button type="submit" disabled={salvando} className={btnPrimaryCls}>Salvar</button>
        </div>
      </form>
    </div>
  );
}
