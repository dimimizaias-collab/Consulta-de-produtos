import { NextRequest, NextResponse } from 'next/server';

// Compatibilidade com abas abertas antes da atualização. Antes, esta rota devolvia o e-mail do
// usuário a quem não tinha login. Agora devolve só o que recebeu, sem consultar o banco: a tela
// antiga repassa isso para /api/auth/login, que descobre o e-mail no servidor.
// Pode ser apagada quando ninguém mais usar a tela de login antiga.
export function GET(request: NextRequest) {
  const username = request.nextUrl.searchParams.get('username')?.trim();
  if (!username) {
    return NextResponse.json({ error: 'Nome de usuário é obrigatório.' }, { status: 400 });
  }
  return NextResponse.json({ email: username });
}
