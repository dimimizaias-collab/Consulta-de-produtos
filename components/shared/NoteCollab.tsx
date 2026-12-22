'use client';

import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { Users, X } from 'lucide-react';

// Outro usuário com a mesma nota aberta (presença do Realtime, ver canal note-collab-* em app/page.tsx).
export interface NotePeer { clientId: string; name: string; itemUid: string | null }
export interface NoteCollabNotice { id: string; text: string }

const initials = (name: string) => name.trim().split(/\s+/).map(p => p[0]).slice(0, 2).join('').toUpperCase() || '?';

export function NotePeers({ peers, items }: { peers: NotePeer[]; items: any[] }) {
  if (peers.length === 0) return null;
  const where = (p: NotePeer) => {
    const idx = p.itemUid ? items.findIndex(it => it.uid === p.itemUid) : -1;
    return idx >= 0 ? `item ${idx + 1}` : null;
  };
  return (
    <div className="flex items-center gap-1.5" aria-label="Também nesta nota">
      <Users size={13} className="text-on-surface/35 shrink-0" />
      {peers.slice(0, 3).map(p => (
        <span
          key={p.clientId}
          title={`${p.name} também está nesta nota${where(p) ? ` (${where(p)})` : ''}`}
          className="h-[26px] inline-flex items-center gap-1.5 pl-[3px] pr-2 border border-[#E0D8BF] dark:border-white/[0.10] bg-white dark:bg-[#1E1E18]"
        >
          <span className="w-5 h-5 bg-[#0A7A55] text-white text-[9px] font-black flex items-center justify-center">{initials(p.name)}</span>
          <span className="text-[11px] font-bold text-on-surface max-w-[90px] truncate">{p.name.split(' ')[0]}</span>
          {where(p) && <span className="text-[10px] font-semibold text-on-surface/45 whitespace-nowrap">{where(p)}</span>}
        </span>
      ))}
      {peers.length > 3 && (
        <span className="text-[11px] font-bold text-on-surface/45" title={peers.slice(3).map(p => p.name).join(', ')}>+{peers.length - 3}</span>
      )}
    </div>
  );
}

export function NoteCollabNotices({ notices, onDismiss }: { notices: NoteCollabNotice[]; onDismiss: (id: string) => void }) {
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div className="fixed z-[400] top-3 left-1/2 -translate-x-1/2 w-[min(440px,calc(100vw-24px))] flex flex-col gap-1.5" role="status" aria-live="polite">
      <AnimatePresence>
        {notices.map(n => (
          <motion.div
            key={n.id}
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="flex items-start gap-2.5 px-3 py-2.5 border border-amber-500/40 bg-[#FFF8E1] dark:bg-[#2A2618] shadow-lg"
          >
            <Users size={14} className="mt-[2px] shrink-0 text-amber-700 dark:text-amber-300" />
            <span className="flex-1 min-w-0 text-[12.5px] font-semibold leading-snug text-[#1A1A0E] dark:text-[#F2F0E3] break-words">{n.text}</span>
            <button onClick={() => onDismiss(n.id)} aria-label="Fechar aviso" className="shrink-0 text-on-surface/40 hover:text-on-surface"><X size={14} /></button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>,
    document.body,
  );
}
