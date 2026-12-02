import { supabase } from '@/lib/supabase';

export type Actor = { id: string | null; name: string | null };

let cached: Promise<Actor> | null = null;

/** Usuário logado para assinar o histórico do estoque (nome do colaborador; senão o e-mail). */
export function getCurrentActor(): Promise<Actor> {
  if (!cached) {
    cached = (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return { id: null, name: null };
      let name: string | null = null;
      const { data: usuario } = await supabase
        .from('usuarios').select('employee_id').eq('auth_user_id', user.id).maybeSingle();
      if (usuario?.employee_id) {
        const { data: emp } = await supabase
          .from('hr_employees').select('nome').eq('id', usuario.employee_id).maybeSingle();
        name = emp?.nome ?? null;
      }
      return { id: user.id, name: name ?? user.email ?? null };
    })().catch(() => { cached = null; return { id: null, name: null }; });
  }
  return cached;
}
