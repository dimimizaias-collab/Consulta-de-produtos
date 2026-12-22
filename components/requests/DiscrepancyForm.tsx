'use client';

import { useState } from 'react';
import { motion } from 'motion/react';
import { AlertTriangle, ArrowDown, ArrowUp, Check, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { NoteDiscrepancy } from '@/lib/noteShortage';

/** Rascunho do registro de falta/sobra (a quantidade fica como texto enquanto se digita). */
export interface DiscrepancyDraft {
  type: 'falta' | 'sobra';
  qty: string;
  missingAll: boolean;
  disregarded: boolean;
  obs: string;
}

export function discrepancyDraft(saved: NoteDiscrepancy | null, type: DiscrepancyDraft['type'] = saved?.type ?? 'falta'): DiscrepancyDraft {
  return {
    type,
    qty: saved && !saved.missingAll && saved.qty ? String(saved.qty).replace('.', ',') : '',
    missingAll: type === 'falta' && !!saved?.missingAll,
    // "Confirmada" (falta) e "somar ao valor" (sobra) são decisões diferentes: não passam de uma para a outra.
    disregarded: saved?.type === type && !!saved.disregarded,
    obs: saved?.obs ?? '',
  };
}

const draftQty = (d: DiscrepancyDraft) => parseFloat(d.qty.replace(',', '.')) || 0;
const fmt = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 3 });

/** Registro pronto para salvar, ou null enquanto falta informar a quantidade. */
export function draftToDiscrepancy(d: DiscrepancyDraft): NoteDiscrepancy | null {
  const missingAll = d.type === 'falta' && d.missingAll;
  const qty = missingAll ? 0 : draftQty(d);
  if (!missingAll && qty <= 0) return null;
  return { type: d.type, qty, missingAll, obs: d.obs.trim(), disregarded: d.disregarded };
}

/** "Marcada por Ana em 22/12, 14:30 · Confirmada por Beto em …" */
export function discrepancyHistory(d: NoteDiscrepancy): string {
  const when = (iso: string) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const line = (verb: string, who: string | null | undefined, iso: string) => `${verb}${who ? ` por ${who}` : ''} em ${when(iso)}`;
  return [
    d.at && line('Marcada', d.by, d.at),
    d.type === 'falta' && d.confirmedAt && line('Confirmada', d.confirmedBy, d.confirmedAt),
  ].filter(Boolean).join(' · ');
}

function resultText(d: DiscrepancyDraft, total: number): string {
  const next = draftToDiscrepancy(d);
  if (!next) return 'Informe a quantidade.';
  if (next.type === 'falta') {
    const arrived = next.missingAll ? 0 : Math.max(0, total - next.qty);
    return `Chegaram ${fmt(arrived)} de ${fmt(total)}. ${next.disregarded
      ? 'Abate a quantidade que faltou do valor da nota.'
      : 'Fica na lista de faltas a revisar; o valor da nota não muda.'}`;
  }
  return `Chegaram ${fmt(total + next.qty)} para ${fmt(total)} na nota. ${next.disregarded ? 'A sobra entra no valor da nota.' : 'O valor da nota não muda.'}`;
}

const labelCls = 'block text-[9px] font-extrabold uppercase tracking-[0.1em] text-[#1A1A0E]/45 dark:text-[#F2F0E3]/40 mb-1 whitespace-nowrap h-[14px] leading-[14px]';
const boxCls = 'border border-[#E0D8BF] dark:border-white/[0.12] bg-white dark:bg-[#1E1E18]';
const focusCls = 'transition-[border-color,box-shadow] duration-[130ms] focus-within:border-[#D81E1E] focus-within:shadow-[0_0_0_2px_rgba(216,30,30,0.12)]';
const textCls = 'text-[12.5px] font-semibold text-[#1A1A0E] dark:text-[#F2F0E3] caret-[#D81E1E] outline-none placeholder:font-medium placeholder:text-[#1A1A0E]/35 dark:placeholder:text-white/30';
const btnCls = 'h-[34px] px-3.5 border text-[11px] font-extrabold uppercase tracking-[0.04em] whitespace-nowrap transition-all duration-[130ms] active:scale-[0.97]';
const segBtnCls = 'flex-1 flex items-center justify-center gap-1.5 px-3 text-[12px] font-extrabold whitespace-nowrap transition-colors duration-[130ms] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#D81E1E]';
const segOffCls = 'text-[#1A1A0E]/50 dark:text-[#F2F0E3]/50 hover:bg-black/[0.04] dark:hover:bg-white/[0.04]';
const redOnCls = 'bg-[#D81E1E]/[0.12] text-[#C81A1A] dark:text-red-400 shadow-[inset_0_-3px_0_#D81E1E]';
const greenOnCls = 'bg-emerald-500/[0.14] text-[#0A7A55] dark:text-[#34D399] shadow-[inset_0_-3px_0_currentColor]';
const amberOnCls = 'bg-amber-400/20 dark:bg-amber-300/[0.12] text-[#92400E] dark:text-[#FCD34D] shadow-[inset_0_-3px_0_#D97706]';

function CheckField({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: React.ReactNode }) {
  return (
    <label className="h-[34px] flex items-center gap-2 text-[12.5px] font-bold text-[#1A1A0E] dark:text-[#F2F0E3] whitespace-nowrap cursor-pointer">
      <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} className="peer sr-only" />
      <span className={cn(
        'w-[18px] h-[18px] border flex items-center justify-center shrink-0 transition-colors peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-1 peer-focus-visible:outline-[#D81E1E]',
        checked ? 'bg-[#D81E1E] border-[#D81E1E] text-white' : 'bg-white dark:bg-[#1E1E18] border-[#1A1A0E]/45 dark:border-[#F2F0E3]/45',
      )}>
        {checked && <Check size={11} strokeWidth={3.2} />}
      </span>
      {children}
    </label>
  );
}

/**
 * Campos de falta/sobra. `inline` é a faixa dentro do Cadastro Rápido; sem ele, o corpo e o
 * rodapé da janela de Falta/Sobra.
 */
export function DiscrepancyForm({ draft, setDraft, saved, total, inline, onCancel, onSave, onClear }: {
  draft: DiscrepancyDraft;
  setDraft: (d: DiscrepancyDraft) => void;
  saved: NoteDiscrepancy | null;
  /** Quantidade do item na nota, sem a falta/sobra. */
  total: number;
  inline?: boolean;
  onCancel: () => void;
  onSave: (d: NoteDiscrepancy) => void;
  onClear?: () => void;
}) {
  const isFalta = draft.type === 'falta';
  const missingAll = isFalta && draft.missingAll;
  const ready = draftToDiscrepancy(draft);
  const save = () => { if (ready) onSave(ready); };
  const setType = (type: DiscrepancyDraft['type']) => {
    if (type !== draft.type) setDraft({ ...draft, type, missingAll: false, disregarded: saved?.type === type && !!saved.disregarded });
  };
  const history = saved?.type === draft.type ? discrepancyHistory(saved) : '';

  return (
    <div
      onKeyDown={e => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCancel(); }
        const tag = (e.target as HTMLElement).tagName;
        if (e.key === 'Enter' && (tag === 'INPUT' || e.ctrlKey || e.metaKey)) { e.preventDefault(); save(); }
      }}
      className={inline
        ? cn(
            'relative flex flex-wrap items-end gap-x-3 gap-y-2.5 pl-[17px] pr-3.5 py-3 border-b border-[#E6DDC2] dark:border-white/[0.08] before:absolute before:left-0 before:inset-y-0 before:w-[3px]',
            isFalta ? 'bg-[#D81E1E]/[0.05] dark:bg-[#D81E1E]/[0.07] before:bg-[#D81E1E]' : 'bg-emerald-500/[0.07] before:bg-[#0A7A55] dark:before:bg-[#34D399]',
          )
        : 'grid grid-cols-2 gap-3 p-3.5'}
    >
      <div className={inline ? undefined : 'col-span-2'}>
        <span className={labelCls}>Tipo</span>
        <div className={cn(boxCls, 'flex h-[34px]')}>
          <button type="button" aria-pressed={isFalta} onClick={() => setType('falta')} className={cn(segBtnCls, isFalta ? redOnCls : segOffCls)}>
            <ArrowDown size={12} strokeWidth={2.6} /> Falta
          </button>
          <button type="button" aria-pressed={!isFalta} onClick={() => setType('sobra')} className={cn(segBtnCls, 'border-l border-[#E0D8BF] dark:border-white/[0.12]', !isFalta ? greenOnCls : segOffCls)}>
            <ArrowUp size={12} strokeWidth={2.6} /> Sobra
          </button>
        </div>
      </div>

      <label className={cn('block', inline && 'w-[150px]')}>
        <span className={labelCls}>{isFalta ? 'Qtd. faltando' : 'Qtd. sobrando'}</span>
        <span className={cn(boxCls, focusCls, 'h-[34px] flex items-center gap-1.5 px-2.5', missingAll && 'opacity-45')}>
          <input
            autoFocus
            inputMode="decimal"
            value={missingAll ? fmt(total) : draft.qty}
            disabled={missingAll}
            onChange={e => setDraft({ ...draft, qty: e.target.value.replace(/[^\d.,]/g, '') })}
            placeholder="0"
            className={cn(textCls, 'flex-1 min-w-0 w-full bg-transparent font-mono tabular-nums')}
          />
          <span className="text-[10px] font-black whitespace-nowrap text-[#1A1A0E]/50 dark:text-[#F2F0E3]/45">de {fmt(total)} un.</span>
        </span>
      </label>

      {isFalta ? (
        <>
          <div className="self-end">
            <CheckField checked={draft.missingAll} onChange={v => setDraft({ ...draft, missingAll: v })}>Produto não veio</CheckField>
          </div>
          <div className={inline ? undefined : 'col-span-2'}>
            <span className={labelCls}>Situação da falta</span>
            <div className={cn(boxCls, 'flex h-[34px]')}>
              <button type="button" aria-pressed={!draft.disregarded} onClick={() => setDraft({ ...draft, disregarded: false })} className={cn(segBtnCls, !draft.disregarded ? amberOnCls : segOffCls)}>A revisar</button>
              <button type="button" aria-pressed={draft.disregarded} onClick={() => setDraft({ ...draft, disregarded: true })} className={cn(segBtnCls, 'border-l border-[#E0D8BF] dark:border-white/[0.12]', draft.disregarded ? redOnCls : segOffCls)}>Confirmada</button>
            </div>
          </div>
        </>
      ) : (
        <div className={inline ? undefined : 'col-span-2'}>
          <span className={labelCls}>Valor da nota</span>
          <CheckField checked={draft.disregarded} onChange={v => setDraft({ ...draft, disregarded: v })}>Somar a sobra ao valor</CheckField>
        </div>
      )}

      <label className={cn('block', inline ? 'flex-1 min-w-[200px]' : 'col-span-2')}>
        <span className={labelCls}>Observação</span>
        {inline ? (
          <span className={cn(boxCls, focusCls, 'h-[34px] flex items-center px-2.5')}>
            <input value={draft.obs} onChange={e => setDraft({ ...draft, obs: e.target.value })} placeholder="Ex.: conferir no depósito" className={cn(textCls, 'w-full bg-transparent')} />
          </span>
        ) : (
          <textarea value={draft.obs} onChange={e => setDraft({ ...draft, obs: e.target.value })} placeholder="Ex.: conferir no depósito"
            className={cn(boxCls, textCls, 'block w-full h-14 resize-none px-2.5 py-2 transition-[border-color,box-shadow] duration-[130ms] focus:border-[#D81E1E] focus:shadow-[0_0_0_2px_rgba(216,30,30,0.12)]')} />
        )}
      </label>

      <div className={cn('text-[11.5px] font-bold leading-[1.45] text-[#1A1A0E]/55 dark:text-[#F2F0E3]/50', inline ? 'order-last w-full' : 'col-span-2')}>
        <p aria-live="polite">{resultText(draft, total)}</p>
        {history && <p className="mt-0.5 font-semibold">{history}</p>}
      </div>

      <div className={cn('flex justify-end gap-1.5', !inline && 'col-span-2 -mx-3.5 -mb-3.5 px-3.5 py-2.5 bg-[#FFF7B0] dark:bg-[#252520] border-t border-[#DDD000] dark:border-white/[0.06]')}>
        <button
          type="button"
          onClick={saved && onClear ? onClear : onCancel}
          className={cn(btnCls, 'border-[#1A1A0E]/[0.14] dark:border-white/[0.12] text-[#1A1A0E]/55 dark:text-[#F2F0E3]/50 hover:bg-black/[0.05] dark:hover:bg-white/[0.06]')}
        >
          {saved && onClear ? (saved.type === 'falta' ? 'Item encontrado' : 'Limpar') : 'Cancelar'}
        </button>
        <button type="button" onClick={save} disabled={!ready} title={ready ? undefined : 'Informe a quantidade'}
          className={cn(btnCls, 'border-transparent bg-[#D81E1E] hover:bg-[#B91818] text-white disabled:opacity-40 disabled:pointer-events-none')}>
          Salvar
        </button>
      </div>
    </div>
  );
}

/** Janela de Falta/Sobra aberta pela coluna Qtd. da nota. */
export function DiscrepancyModal({ title, saved, total, onSave, onClear, onClose }: {
  title: string;
  saved: NoteDiscrepancy | null;
  total: number;
  onSave: (d: NoteDiscrepancy) => void;
  onClear: () => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(() => discrepancyDraft(saved));
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.15 }}
      className="absolute inset-0 z-[200] flex items-center justify-center p-4 bg-[#1A1A0E]/40 dark:bg-black/55 backdrop-blur-[3px]"
      onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.97 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.97 }}
        transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
        role="dialog"
        aria-modal="true"
        aria-label="Falta / Sobra"
        className="w-full max-w-[520px] max-h-full overflow-y-auto shadow-2xl border border-black/[0.12] dark:border-white/[0.08] bg-[#FDFAF0] dark:bg-[#1E1E18] text-[#1A1A0E] dark:text-[#F2F0E3]"
      >
        <div className="flex items-center gap-3 px-3.5 py-2.5 bg-[#FFE500] dark:bg-[#252520] border-b border-[#D4C000] dark:border-white/[0.08]">
          <div className="w-[30px] h-[30px] flex items-center justify-center shrink-0 bg-black/[0.09] dark:bg-[#FFE500] text-[#1A1A0E]">
            <AlertTriangle size={15} strokeWidth={2.4} />
          </div>
          <div className="flex-1 min-w-0">
            <h2 className="text-sm font-black leading-tight">Falta / Sobra</h2>
            <p className="text-[10.5px] font-bold text-[#1A1A0E]/55 dark:text-[#F2F0E3]/45 truncate" title={title}>{title}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Fechar"
            className="w-8 h-8 flex items-center justify-center transition-all duration-[130ms] active:scale-[0.93] border border-black/[0.14] dark:border-white/[0.11] text-[#1A1A0E]/50 dark:text-[#F2F0E3]/40 hover:bg-[#D81E1E]/[0.09] hover:text-[#D81E1E] hover:border-[#D81E1E]/25">
            <X size={15} strokeWidth={2.6} />
          </button>
        </div>
        <DiscrepancyForm draft={draft} setDraft={setDraft} saved={saved} total={total} onCancel={onClose} onSave={onSave} onClear={onClear} />
      </motion.div>
    </motion.div>
  );
}
