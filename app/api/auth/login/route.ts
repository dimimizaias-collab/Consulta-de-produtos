import { NextRequest, NextResponse } from 'next/server';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import { supabaseAdmin } from '@/lib/supabase';

// Nome de usuário que não existe também passa pela conferência de senha, com este e-mail, para
// resposta e tempo não revelarem quais usuários existem.
const EMAIL_INEXISTENTE = 'usuario-inexistente@login.invalid';

// O nome de usuário vira e-mail só aqui no servidor; o e-mail nunca volta para quem não entrou.
async function resolveEmail(login: string): Promise<string> {
  if (login.includes('@')) return login;
  const { data } = await supabaseAdmin
    .from('usuarios')
    .select('email')
    .eq('username', login.toLowerCase())
    .maybeSingle();
  return data?.email ?? EMAIL_INEXISTENTE;
}

// Login feito no servidor, não no cliente.
//
// As duas tentativas anteriores de corrigir o login travando no Safari
// (406d1fa, af30d87) mexeram no lado do cliente: o signInWithPassword ali
// grava a sessão via document.cookie, e o WebKit tem um bug conhecido onde
// a navegação seguinte pode começar antes desse cookie ser persistido em
// disco — o middleware não vê sessão, redireciona de volta pro /login, e o
// formulário "reseta" sem erro nenhum. Um delay fixo (setTimeout) reduz a
// chance da race mas não a elimina — daí o problema ter voltado depois de
// "corrigido" mais de uma vez.
//
// Fazendo o signIn aqui, a sessão é gravada via Set-Cookie na resposta HTTP
// (não via document.cookie), que o navegador aplica de forma confiável antes
// de resolver o fetch — sem depender de timing. Isso remove a classe inteira
// do bug em vez de só torná-la menos provável.
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  // `email` é o nome antigo do campo: abas abertas antes da atualização ainda mandam assim.
  const login = body?.login ?? body?.email;
  const password = body?.password;
  if (typeof login !== 'string' || typeof password !== 'string' || !login.trim() || !password) {
    return NextResponse.json({ error: 'Usuário e senha são obrigatórios.' }, { status: 400 });
  }

  const email = await resolveEmail(login.trim());
  const supabase = await createServerSupabaseClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });

  if (error) {
    return NextResponse.json({ error: 'E-mail/usuário ou senha incorretos.' }, { status: 401 });
  }

  return NextResponse.json({ ok: true });
}
