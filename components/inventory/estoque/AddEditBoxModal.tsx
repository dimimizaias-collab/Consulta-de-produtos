'use client';

import { useState, useEffect, useMemo } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Package, X, ScanLine, Wand2, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { supabase } from '@/lib/supabase';
import type { ScopeCompany } from '@/lib/company-scope';
import { type Shelf } from './AddEditShelfModal';
import {
  modalBackdropCls, modalCls, barCls, barChipCls, barTitleCls, barSubtitleCls, closeBtnCls,
  labelCls, inputCls, footerCls, btnCls, btnPrimaryCls, sectionCls, sectionHeadCls, sectionTitleCls,
} from '../labelUi';

export type StorageBox = {
  id: string;
  code: string;
  shelfId: string | null;
  companyId: string | null;
  /** Número EAN-8 do código de barras da etiqueta (gerado pelo banco). */
  scanCode?: string | null;
  description?: string | null;
  productCount?: number;
  shelfName?: string;
};

/** "06", "6" e " 006 " contam como o mesmo código. */
export function normalizeBoxCode(code: string): string {
  const c = code.trim().toUpperCase();
  return /^\d+$/.test(c) ? c.replace(/^0+(?=\d)/, '') : c;
}

/** Próximo código numérico da sequência 01, 02, 03… (maior número + 1, mínimo 2 dígitos). */
export function nextSequentialCode(codes: string[]): string {
  let max = 0;
  for (const c of codes) {
    const t = c.trim();
    if (/^\d+$/.test(t)) max = Math.max(max, parseInt(t, 10));
  }
  return String(max + 1).padStart(2, '0');
}

export async function fetchCompanyCodes(companyId: string | null): Promise<{ id: string; code: string }[] | null> {
  const q = supabase.from('storage_boxes').select('id, code');
  const { data, error } = await (companyId ? q.eq('company_id', companyId) : q.is('company_id', null));
  if (error) return null;
  return (data ?? []) as { id: string; code: string }[];
}

interface AddEditBoxModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** Recebe a caixa recém-criada (só na criação) para quem chamou poder abri-la. */
  onSaved: (created?: StorageBox) => void;
  editing?: StorageBox | null;
  /** Prateleiras da loja em exibição. */
  shelves: Shelf[];
  defaultShelfId?: string | null;
  /** Loja selecionada em "Visualizar dados de" — onde a caixa nova é criada. */
  companyId: string | null;
  /** Lista de lojas: só usada para atribuir loja a uma caixa antiga ("Sem loja"). */
  companies: ScopeCompany[];
  /** Caixas já carregadas da loja em exibição — usadas para avisar de código repetido. */
  existingBoxes?: StorageBox[];
}

export function AddEditBoxModal({ isOpen, onClose, onSaved, editing, shelves, defaultShelfId, companyId, companies, existingBoxes = [] }: AddEditBoxModalProps) {
  const [code, setCode] = useState('');
  const [shelfId, setShelfId] = useState<string>('');
  const [description, setDescription] = useState('');
  const [assignCompany, setAssignCompany] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [generating, setGenerating] = useState(false);

  const isLegacy = !!editing && !editing.companyId;
  // Loja onde o código precisa ser único (caixa antiga sendo movida → loja de destino).
  const targetCompanyId = isLegacy && assignCompany ? assignCompany : (editing ? editing.companyId : companyId);
  const checkAgainstLoaded = targetCompanyId === companyId;

  const duplicate = useMemo(() => {
    if (!checkAgainstLoaded || !code.trim()) return null;
    const n = normalizeBoxCode(code);
    return existingBoxes.find(b => b.id !== editing?.id && normalizeBoxCode(b.code) === n) ?? null;
  }, [code, existingBoxes, editing, checkAgainstLoaded]);

  const handleGenerate = async () => {
    if (!targetCompanyId && !editing) { setError('Selecione uma loja em "Visualizar dados de".'); return; }
    setGenerating(true);
    try {
      const rows = await fetchCompanyCodes(targetCompanyId);
      const codes = (rows ?? existingBoxes).filter(b => b.id !== editing?.id).map(b => b.code);
      setCode(nextSequentialCode(codes));
      setError('');
    } finally {
      setGenerating(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      setCode(editing?.code ?? '');
      setShelfId(editing?.shelfId ?? defaultShelfId ?? shelves[0]?.id ?? '');
      setDescription(editing?.description ?? '');
      setAssignCompany('');
      setError('');
    }
  }, [isOpen, editing, defaultShelfId, shelves]);

  const handleSave = async () => {
    if (!code.trim()) { setError('Código obrigatório.'); return; }
    if (!editing && !companyId) { setError('Selecione uma loja em "Visualizar dados de".'); return; }
    if (duplicate) { setError(`Já existe a caixa ${duplicate.code} nesta loja.`); return; }
    setSaving(true);
    try {
      // Confere no banco (a lista da tela pode estar desatualizada).
      const rows = await fetchCompanyCodes(targetCompanyId);
      const n = normalizeBoxCode(code);
      const clash = rows?.find(b => b.id !== editing?.id && normalizeBoxCode(b.code) === n);
      if (clash) { setError(`Já existe a caixa ${clash.code} nesta loja.`); return; }

      // Atribuir loja a uma caixa antiga tira ela da prateleira (as prateleiras listadas são "Sem loja").
      const moving = isLegacy && !!assignCompany;
      const payload = {
        code: code.trim().toUpperCase(),
        shelf_id: moving ? null : (shelfId || null),
        description: description.trim() || null,
      };
      const { data: saved, error: dbError } = editing
        ? await supabase.from('storage_boxes').update({
            ...payload,
            ...(moving ? { company_id: assignCompany } : {}),
            updated_at: new Date().toISOString(),
          }).eq('id', editing.id).select().maybeSingle()
        : await supabase.from('storage_boxes').insert([{ ...payload, company_id: companyId }]).select().single();
      if (dbError?.code === '23505') { setError('Este código já existe nesta loja.'); return; }
      if (dbError) { setError('Não foi possível salvar.'); return; }
      const created: StorageBox | undefined = !editing && saved ? {
        id: saved.id, code: saved.code, shelfId: saved.shelf_id, companyId: saved.company_id ?? null,
        scanCode: saved.scan_code ?? null, description: saved.description, productCount: 0,
        shelfName: shelves.find(s => s.id === saved.shelf_id)?.name,
      } : undefined;
      onClose();
      onSaved(created);
    } finally {
      setSaving(false);
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
        >
          <div className={modalBackdropCls} onClick={onClose} />
          <motion.div
            initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.97 }}
            transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
            className={cn(modalCls, 'max-w-[1180px] h-[min(860px,calc(100vh-32px))] max-h-none')}
          >
            <div className={barCls}>
              <div className={barChipCls}><Package size={15} strokeWidth={2.5} /></div>
              <div className="flex-1 min-w-0">
                <p className={barTitleCls}>{editing ? 'Editar caixa' : 'Nova caixa'}</p>
                <p className={barSubtitleCls}>
                  {isLegacy ? 'Sem loja' : editing ? <span className="font-mono">{editing.code}</span> : 'Cadastro de caixa do estoque'}
                </p>
              </div>
              <button onClick={onClose} className={closeBtnCls}><X size={14} strokeWidth={2.5} /></button>
            </div>

            {/* Faixa de abas — mesmo layout da janela da caixa */}
            <div className="flex items-center gap-1 px-3.5 border-b border-[#DDD2B0] dark:border-white/[0.08] shrink-0">
              <span className="h-10 px-4 flex items-center gap-2 text-[11px] font-black uppercase tracking-[0.06em] border-b-[2.5px] -mb-px border-[#D81E1E] text-on-surface">
                <Package size={13} strokeWidth={2.5} /> Dados da caixa
              </span>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto p-3.5">
              <div className="grid gap-3.5 md:grid-cols-[minmax(0,1fr)_320px] items-start">
                <div className={sectionCls}>
                  <div className={sectionHeadCls}>
                    <span className={sectionTitleCls}>Identificação</span>
                  </div>
                  <div className="p-3.5 flex flex-col gap-4">
                    <div>
                      <label className={labelCls}><ScanLine size={11} strokeWidth={2.5} /> Código da caixa *</label>
                      <div className="flex gap-2 max-w-md">
                        <input
                          autoFocus
                          value={code}
                          onChange={e => { setCode(e.target.value.toUpperCase()); setError(''); }}
                          onKeyDown={e => e.key === 'Enter' && handleSave()}
                          placeholder="Ex: 01"
                          className={cn(inputCls, 'font-mono flex-1', (error || duplicate) && '!border-[#D81E1E]')}
                        />
                        <button
                          type="button"
                          onClick={handleGenerate}
                          disabled={generating}
                          title="Gerar o próximo código da sequência (01, 02, 03…)"
                          className={cn(btnCls, 'h-[34px] px-3 shrink-0')}
                        >
                          {generating ? <Loader2 size={13} strokeWidth={2.5} className="animate-spin" /> : <Wand2 size={13} strokeWidth={2.5} />}
                          Gerar
                        </button>
                      </div>
                      {duplicate ? (
                        <p className="text-[10.5px] font-bold text-[#D81E1E] mt-1">Código já usado pela caixa {duplicate.code} nesta loja.</p>
                      ) : (
                        <p className="text-[10.5px] font-semibold text-on-surface/40 mt-1">Vai no QR da etiqueta colada na caixa.</p>
                      )}
                    </div>

                    <div className="max-w-md">
                      <label className={labelCls}>Prateleira</label>
                      <select
                        value={isLegacy && assignCompany ? '' : shelfId}
                        onChange={e => setShelfId(e.target.value)}
                        disabled={isLegacy && !!assignCompany}
                        className={cn(inputCls, 'cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed')}
                      >
                        <option value="">Sem prateleira</option>
                        {shelves.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                      </select>
                    </div>

                    <div>
                      <label className={labelCls}>Descrição (opcional)</label>
                      <input
                        value={description}
                        onChange={e => setDescription(e.target.value)}
                        onKeyDown={e => e.key === 'Enter' && handleSave()}
                        placeholder="Ex: Materiais de escritório pequenos"
                        className={inputCls}
                      />
                    </div>

                    {isLegacy && (
                      <div className="max-w-md">
                        <label className={labelCls}>Loja</label>
                        <select
                          value={assignCompany}
                          onChange={e => setAssignCompany(e.target.value)}
                          className={cn(inputCls, 'cursor-pointer', !assignCompany && 'text-on-surface/40')}
                        >
                          <option value="">Sem loja</option>
                          {companies.map(c => <option key={c.id} value={c.id}>{c.nome_fantasia}</option>)}
                        </select>
                        <p className="text-[10.5px] font-semibold text-on-surface/40 mt-1">
                          A caixa vai para a loja sem prateleira; escolha a prateleira depois, na loja.
                        </p>
                      </div>
                    )}

                    {error && <p className="text-[11px] font-bold text-[#D81E1E]">{error}</p>}
                  </div>
                </div>

                <div className={sectionCls}>
                  <div className={sectionHeadCls}>
                    <span className={sectionTitleCls}>Resumo</span>
                  </div>
                  <div className="p-3.5 flex flex-col gap-3">
                    <div className="h-24 flex flex-col items-center justify-center bg-white dark:bg-[#1E1E18] border border-[#E0D8BF] dark:border-white/[0.10]">
                      <span className="text-[9px] font-black uppercase tracking-[0.1em] text-on-surface/40">Caixa</span>
                      <span className={cn('font-mono text-[30px] font-black leading-tight', code.trim() ? 'text-on-surface' : 'text-on-surface/20')}>
                        {code.trim() || '—'}
                      </span>
                    </div>
                    <dl className="flex flex-col text-[12px]">
                      {([
                        ['Prateleira', isLegacy && assignCompany ? 'Sem prateleira' : (shelves.find(s => s.id === shelfId)?.name ?? 'Sem prateleira')],
                        ['Descrição', description.trim() || '—'],
                        ...(isLegacy ? [['Loja', companies.find(c => c.id === assignCompany)?.nome_fantasia ?? 'Sem loja']] : []),
                        ...(editing ? [['Produtos', String(editing.productCount ?? 0)]] : []),
                      ] as [string, string][]).map(([k, v], i) => (
                        <div key={k} className={cn('flex items-baseline gap-3 py-1.5', i > 0 && 'border-t border-[#E0D8BF] dark:border-white/[0.08]')}>
                          <dt className="w-20 shrink-0 text-[9.5px] font-black uppercase tracking-[0.08em] text-on-surface/45">{k}</dt>
                          <dd className="flex-1 min-w-0 font-bold text-on-surface truncate">{v}</dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                </div>
              </div>
            </div>

            <div className={footerCls}>
              <button onClick={onClose} className={btnCls}>Cancelar</button>
              <button
                onClick={handleSave}
                disabled={saving || !!duplicate}
                className={cn(btnPrimaryCls, 'ml-auto flex-1 sm:flex-none sm:min-w-[240px]')}
              >
                {saving ? 'Salvando…' : editing ? 'Salvar' : 'Criar caixa'}
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
