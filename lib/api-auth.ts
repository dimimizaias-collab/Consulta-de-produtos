import { createServerSupabaseClient } from '@/lib/supabase/server';
import { supabaseAdmin } from '@/lib/supabase';

// Quem está chamando uma rota de API: o usuário da sessão (cookie) com o papel da tabela usuarios.
// Retorna null se não houver sessão, se o usuário não estiver cadastrado ou se estiver inativo.
export interface ApiCaller {
  authUserId: string;
  usuarioId: string;
  role: string;
}

export async function getApiCaller(): Promise<ApiCaller | null> {
  const sb = await createServerSupabaseClient();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return null;

  const { data } = await supabaseAdmin
    .from('usuarios')
    .select('id, role, ativo')
    .eq('auth_user_id', user.id)
    .maybeSingle();
  if (!data || !data.ativo) return null;

  return { authUserId: user.id, usuarioId: data.id, role: data.role };
}

/**
 * Há alguém logado? Para rotas que só exigem login, sem papel. Conta sem registro em `usuarios`
 * passa, porque o app a trata como admin (ver lib/current-role.ts); usuário inativo não passa.
 */
export async function isLoggedIn(): Promise<boolean> {
  const sb = await createServerSupabaseClient();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return false;

  const { data, error } = await supabaseAdmin
    .from('usuarios')
    .select('ativo')
    .eq('auth_user_id', user.id)
    .maybeSingle();
  return !error && data?.ativo !== false;
}
