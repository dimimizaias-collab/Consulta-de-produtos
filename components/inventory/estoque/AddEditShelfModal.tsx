'use client';

import { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { LayoutList, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { supabase } from '@/lib/supabase';
import type { ScopeCompany } from '@/lib/company-scope';
import {
  modalBackdropCls, modalCls, barCls, barChipCls, barTitleCls, barSubtitleCls, closeBtnCls,
  labelCls, inputCls, footerCls, btnCls, btnPrimaryCls,
} from '../labelUi';

export type Shelf = { id: string; name: string; description?: string | null; companyId: string | null };

interface AddEditShelfModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSaved: () => void;
  editing?: Shelf | null;
  /** Loja selecionada em "Visualizar dados de" — onde a prateleira nova é criada. */
  companyId: string | null;
  /** Lista de lojas: só usada para atribuir loja a uma prateleira antiga ("Sem loja"). */
  companies: ScopeCompany[];
}

export function AddEditShelfModal({ isOpen, onClose, onSaved, editing, companyId, companies }: AddEditShelfModalProps) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [assignCompany, setAssignCompany] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const isLegacy = !!editing && !editing.companyId;

  useEffect(() => {
    if (isOpen) {
      setName(editing?.name ?? '');
      setDescription(editing?.description ?? '');
      setAssignCompany('');
      setError('');
    }
  }, [isOpen, editing]);

  const handleSave = async () => {
    if (!name.trim()) { setError('Nome obrigatório.'); return; }
    if (!editing && !companyId) { setError('Selecione uma loja em "Visualizar dados de".'); return; }
    setSaving(true);
    try {
      const base = { name: name.trim(), description: description.trim() || null };
      const { error: dbError } = editing
        ? await supabase.from('shelves').update({
            ...base,
            ...(isLegacy && assignCompany ? { company_id: assignCompany } : {}),
            updated_at: new Date().toISOString(),
          }).eq('id', editing.id)
        : await supabase.from('shelves').insert([{ ...base, company_id: companyId }]);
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
              <div className={barChipCls}><LayoutList size={15} strokeWidth={2.5} /></div>
              <div className="flex-1 min-w-0">
                <p className={barTitleCls}>{editing ? 'Editar prateleira' : 'Nova prateleira'}</p>
                {isLegacy && <p className={barSubtitleCls}>Sem loja</p>}
              </div>
              <button onClick={onClose} className={closeBtnCls}><X size={14} strokeWidth={2.5} /></button>
            </div>

            <div className="p-3.5 flex flex-col gap-3">
              <div>
                <label className={labelCls}>Nome da prateleira *</label>
                <input
                  autoFocus
                  value={name}
                  onChange={e => { setName(e.target.value); setError(''); }}
                  onKeyDown={e => e.key === 'Enter' && handleSave()}
                  placeholder="Ex: Prateleira A"
                  className={cn(inputCls, error && '!border-[#D81E1E]')}
                />
              </div>
              <div>
                <label className={labelCls}>Descrição (opcional)</label>
                <input
                  value={description}
                  onChange={e => setDescription(e.target.value)}
                  placeholder="Ex: Materiais de escritório"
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
                    As caixas desta prateleira e o bloco na planta vão para a loja escolhida.
                  </p>
                </div>
              )}
              {error && <p className="text-[11px] font-bold text-[#D81E1E]">{error}</p>}
            </div>

            <div className={footerCls}>
              <button onClick={onClose} className={btnCls}>Cancelar</button>
              <button onClick={handleSave} disabled={saving} className={cn(btnPrimaryCls, 'flex-1')}>
                {saving ? 'Salvando…' : editing ? 'Salvar' : 'Criar prateleira'}
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
