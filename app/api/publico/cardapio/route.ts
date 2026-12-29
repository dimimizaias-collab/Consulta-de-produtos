import { type NextRequest } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { criarCardapio, inteiroEnv } from '@/lib/cardapioPublico';

// Rota PÚBLICA (sem login) do cardápio digital. A loja, a margem e o teto ficam no servidor:
// nada vem da requisição. A função cardapio_publico devolve só os campos liberados.
export const dynamic = 'force-dynamic';

const responder = criarCardapio({
  origemPermitida: process.env.CARDAPIO_ORIGEM,
  buscar: async () => {
    const loja = process.env.CARDAPIO_COMPANY_ID;
    if (!loja) throw new Error('CARDAPIO_COMPANY_ID não configurada');
    const { data, error } = await supabaseAdmin
      .rpc('cardapio_publico', {
        p_company: loja,
        p_margem: inteiroEnv(process.env.CARDAPIO_MARGEM, 2, 0),
        p_teto: inteiroEnv(process.env.CARDAPIO_TETO, 10, 1),
      })
      .abortSignal(AbortSignal.timeout(8000));
    if (error) throw new Error(`${error.code ?? ''} ${error.message}`.trim());
    return data;
  },
});

export function GET(request: NextRequest) {
  return responder({
    origem: request.headers.get('origin'),
    xForwardedFor: request.headers.get('x-forwarded-for'),
  });
}
