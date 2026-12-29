'use client';

import { useState } from 'react';
import { Users, Check } from 'lucide-react';
import { cn } from '@/lib/utils';
import { sectionCls, sectionHeadCls, sectionTitleCls, sectionCountCls, inputCls } from './labelUi';

/** Usuário do sistema (id = hr_employees.id, o mesmo do colaborador logado). */
export interface PrintRequestUser { id: string; nome: string }

interface PrintAssigneePickerProps {
  users: PrintRequestUser[];
  /** Usuário logado — aparece marcado como "você" na lista. */
  currentUserId?: string | null;
  value: string[];
  onChange: (ids: string[]) => void;
}

// "Solicitar a" dos pedidos de impressão (produto e caixa) — quem for marcado recebe o aviso
// em Notificações na hora, via Realtime.
export function PrintAssigneePicker({ users, currentUserId, value, onChange }: PrintAssigneePickerProps) {
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const filtered = users.filter(u => !q || u.nome.toLowerCase().includes(q));
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter(x => x !== id) : [...value, id]);

  return (
    <div className={sectionCls}>
      <div className={sectionHeadCls}>
        <Users size={12} strokeWidth={2.4} className="text-[#D81E1E] shrink-0" />
        <span className={sectionTitleCls}>Solicitar a</span>
        <span className={sectionCountCls}>{value.length > 0 ? `${value.length} selecionado${value.length !== 1 ? 's' : ''}` : 'opcional'}</span>
      </div>
      <div className="p-2.5 flex flex-col gap-2">
        {users.length === 0 ? (
          <p className="text-[11px] font-semibold text-on-surface/40">Nenhum usuário disponível.</p>
        ) : (
          <>
            {users.length > 8 && (
              <input
                type="text"
                value={query}
                onChange={e => setQuery(e.target.value)}
                placeholder="Buscar usuário…"
                className={cn(inputCls, 'h-[30px]')}
              />
            )}
            <div className="flex flex-wrap gap-1.5 max-h-[112px] overflow-y-auto">
              {filtered.map(u => {
                const on = value.includes(u.id);
                return (
                  <button
                    key={u.id}
                    type="button"
                    onClick={() => toggle(u.id)}
                    className={cn(
                      'h-[28px] px-2.5 inline-flex items-center gap-1.5 border text-[11.5px] font-extrabold transition-colors active:scale-[0.97]',
                      on
                        ? 'bg-[#D81E1E] border-[#D81E1E] text-white'
                        : 'border-[#E0D8BF] dark:border-white/[0.10] bg-white dark:bg-[#1E1E18] text-on-surface/70 hover:text-on-surface hover:border-[#CFC4A2]',
                    )}
                  >
                    {on && <Check size={11} strokeWidth={3} />}
                    {u.nome}{u.id === currentUserId ? ' (você)' : ''}
                  </button>
                );
              })}
            </div>
            <p className="text-[10px] font-semibold text-on-surface/40">
              Quem for marcado recebe um aviso em Notificações. Você é avisado quando o pedido for impresso.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
