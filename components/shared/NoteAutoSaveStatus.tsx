'use client';

import { useEffect, useState } from 'react';
import { AlertTriangle, Check, CloudUpload, RotateCw } from 'lucide-react';
import { cn } from '@/lib/utils';

// Estado do salvamento automático da nota (ver noteAutoSave em app/page.tsx).
export type NoteAutoSaveState =
  | { kind: 'idle' }
  | { kind: 'saving' }
  | { kind: 'saved'; at: number }
  | { kind: 'needs_company' }
  | { kind: 'error'; message: string };

function savedLabel(at: number, now: number): string {
  // `now` só avança a cada 20s; uma gravação mais nova que ele conta como "agora".
  const secs = Math.max(0, Math.round((now - at) / 1000));
  if (secs < 10) return 'Salvo agora';
  if (secs < 60) return 'Salvo há alguns segundos';
  const mins = Math.round(secs / 60);
  return mins === 1 ? 'Salvo há 1 minuto' : `Salvo há ${mins} minutos`;
}

// Mostra no lugar do antigo botão "Salvar" o que o salvamento automático está fazendo.
// Em erro, oferece "Tentar de novo" (única ação manual que sobrou).
export function NoteAutoSaveStatus({
  state, onRetry, variant = 'desktop',
}: {
  state: NoteAutoSaveState;
  onRetry: () => void;
  variant?: 'desktop' | 'mobile';
}) {
  // Re-renderiza a cada 20s só pra atualizar o "Salvo há X minutos".
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (state.kind !== 'saved') return;
    const id = setInterval(() => setNow(Date.now()), 20_000);
    return () => clearInterval(id);
  }, [state]);

  const mobile = variant === 'mobile';
  const base = cn(
    'flex items-center gap-2 font-bold select-none',
    mobile ? 'w-full justify-center py-3.5 rounded-2xl text-sm border' : 'px-4 py-3 rounded-xl text-sm border',
  );

  if (state.kind === 'error') {
    return (
      <div className={cn(base, 'bg-red-500/10 border-red-500/25 text-red-500 dark:text-red-400')} title={state.message}>
        <AlertTriangle size={15} className="shrink-0" />
        <span className="truncate">Erro ao salvar</span>
        <button
          onClick={onRetry}
          className="ml-1 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-red-600 text-white text-xs font-black hover:bg-red-700 active:scale-[0.97] transition-all"
        >
          <RotateCw size={12} /> Tentar de novo
        </button>
      </div>
    );
  }
  if (state.kind === 'needs_company') {
    return (
      <div className={cn(base, 'bg-amber-500/10 border-amber-500/25 text-amber-600 dark:text-amber-400')}>
        <AlertTriangle size={15} className="shrink-0" />
        Defina a Empresa para salvar
      </div>
    );
  }
  if (state.kind === 'saving') {
    return (
      <div className={cn(base, 'border-on-surface/[0.1] text-on-surface/55', mobile && 'border-white/[0.08] text-white/55')}>
        <span className="w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full animate-spin shrink-0" />
        Salvando…
      </div>
    );
  }
  if (state.kind === 'saved') {
    return (
      <div className={cn(base, 'border-emerald-500/25 text-emerald-600 dark:text-emerald-400 bg-emerald-500/[0.06]')}>
        <Check size={15} strokeWidth={3} className="shrink-0" />
        {savedLabel(state.at, now)}
      </div>
    );
  }
  return (
    <div className={cn(base, 'border-on-surface/[0.1] text-on-surface/45', mobile && 'border-white/[0.08] text-white/45')}>
      <CloudUpload size={15} className="shrink-0" />
      Salvamento automático
    </div>
  );
}
