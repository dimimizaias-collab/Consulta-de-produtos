'use client';

import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';

// Papel do usuário logado (tabela usuarios). Carregado uma vez por sessão da página.
// Sem registro em usuarios = tratado como admin (mesma regra da página principal).
type RoleInfo = { role: string | null; email: string | null };

let cached: Promise<RoleInfo> | null = null;

const loadCurrentRole = (): Promise<RoleInfo> => {
  if (!cached) {
    cached = (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return { role: null, email: null };
      const { data } = await supabase.from('usuarios').select('role, email').eq('auth_user_id', user.id).maybeSingle();
      return { role: data?.role ?? null, email: data?.email ?? user.email ?? null };
    })();
  }
  return cached;
};

export interface CurrentRole {
  role: string | null;
  email: string | null;
  /** false enquanto o papel ainda está sendo carregado. */
  loaded: boolean;
  /** Só vale depois de carregado: antes disso, nada restrito aparece. */
  isAdmin: boolean;
}

export function useCurrentRole(): CurrentRole {
  const [state, setState] = useState<{ role: string | null; email: string | null; loaded: boolean }>({
    role: null, email: null, loaded: false,
  });
  useEffect(() => {
    let alive = true;
    loadCurrentRole().then(info => { if (alive) setState({ ...info, loaded: true }); });
    return () => { alive = false; };
  }, []);
  return {
    ...state,
    isAdmin: state.loaded && (state.role === null || state.role === 'admin'),
  };
}
