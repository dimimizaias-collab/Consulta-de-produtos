'use client';

import { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Package, X, ScanLine } from 'lucide-react';
import { cn } from '@/lib/utils';
import { supabase } from '@/lib/supabase';
import type { ScopeCompany } from '@/lib/company-scope';
import { type Shelf } from './AddEditShelfModal';
import {
  modalBackdropCls, modalCls, barCls, barChipCls, barTitleCls, barSubtitleCls, closeBtnCls,
  labelCls, inputCls, footerCls, btnCls, btnPrimaryCls,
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

interface AddEditBoxModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSaved: () => void;
  editing?: StorageBox | null;
  /** Prateleiras da loja em exibição. */
  shelves: Shelf[];
  defaultShelfId?: string | null;
  /** Loja selecionada em "Visualizar dados de" — onde a caixa nova é criada. */
  companyId: string | null;
  /** Lista de lojas: só usada para atribuir loja a uma caixa antiga ("Sem loja"). */
  companies: ScopeCompany[];
}

export function AddEditBoxModal({ isOpen, onClose, onSaved, editing, shelves, defaultShelfId, companyId, companies }: AddEditBoxModalProps) {
  const [code, setCode] = useState('');
  const [shelfId, setShelfId] = useState<string>('');
  const [description, setDescription] = useState('');
  const [assignCompany, setAssignCompany] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const isLegacy = !!editing && !editing.companyId;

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
    setSaving(true);
    try {
      // Atribuir loja a uma caixa antiga tira ela da prateleira (as prateleiras listadas são "Sem loja").
      const moving = isLegacy && !!assignCompany;
      const payload = {
        code: code.trim().toUpperCase(),
        shelf_id: moving ? null : (shelfId || null),
        description: description.trim() || null,
      };
      const { error: dbError } = editing
        ? await supabase.from('storage_boxes').update({
            ...payload,
            ...(moving ? { company_id: assignCompany } : {}),
            updated_at: new Date().toISOString(),
          }).eq('id', editing.id)
        : await supabase.from('storage_boxes').insert([{ ...payload, company_id: companyId }]);
      if (dbError?.code === '23505') { setError('Este código já existe nesta loja.'); return; }
      if (dbError) { setError('Não foi possível salvar.'); return; }
      onSaved();
      onClose();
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
            className={cn(modalCls, 'max-w-sm')}
          >
            <div className={barCls}>
              <div className={barChipCls}><Package size={15} strokeWidth={2.5} /></div>
              <div className="flex-1 min-w-0">
                <p className={barTitleCls}>{editing ? 'Editar caixa' : 'Nova caixa'}</p>
                {isLegacy && <p className={barSubtitleCls}>Sem loja</p>}
              </div>
              <button onClick={onClose} className={closeBtnCls}><X size={14} strokeWidth={2.5} /></button>
            </div>

            <div className="p-3.5 flex flex-col gap-3">
              <div>
                <label className={labelCls}><ScanLine size={11} strokeWidth={2.5} /> Código da caixa *</label>
                <input
                  autoFocus
                  value={code}
                  onChange={e => { setCode(e.target.value.toUpperCase()); setError(''); }}
                  onKeyDown={e => e.key === 'Enter' && handleSave()}
                  placeholder="Ex: CX-001"
                  className={cn(inputCls, 'font-mono', error && '!border-[#D81E1E]')}
                />
                <p className="text-[10.5px] font-semibold text-on-surface/40 mt-1">Vai no QR da etiqueta colada na caixa.</p>
              </div>

              <div>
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
                  placeholder="Ex: Materiais de escritório pequenos"
                  className={inputCls}
                />
              </div>

              {isLegacy && (
                <div>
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

            <div className={footerCls}>
              <button onClick={onClose} className={btnCls}>Cancelar</button>
              <button onClick={handleSave} disabled={saving} className={cn(btnPrimaryCls, 'flex-1')}>
                {saving ? 'Salvando…' : editing ? 'Salvar' : 'Criar caixa'}
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
