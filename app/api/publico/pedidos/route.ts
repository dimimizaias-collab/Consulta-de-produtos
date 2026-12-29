import { type NextRequest } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { inteiroEnv } from '@/lib/cardapioPublico';
import { criarPedidos } from '@/lib/pedidosPublico';

// Rota PÚBLICA (sem login) dos pedidos do catálogo: criar, acompanhar e cancelar. A loja e as
// regras ficam no servidor; quem acompanha precisa do código secreto do pedido.
export const dynamic = 'force-dynamic';

function loja(): string {
  const id = process.env.CARDAPIO_COMPANY_ID;
  if (!id) throw new Error('CARDAPIO_COMPANY_ID não configurada');
  return id;
}
async function rpc(nome: string, args: Record<string, unknown>) {
  const { data, error } = await supabaseAdmin.rpc(nome, args).abortSignal(AbortSignal.timeout(10_000));
  if (error) throw new Error(`${error.code ?? ''} ${error.message}`.trim());
  return data;
}

const responder = criarPedidos({
  origemPermitida: process.env.CARDAPIO_ORIGEM,
  banco: {
    criar: dados => rpc('pedido_criar', {
      p_company: loja(),
      p_margem: inteiroEnv(process.env.CARDAPIO_MARGEM, 2, 0),
      p_teto: inteiroEnv(process.env.CARDAPIO_TETO, 10, 1),
      // Em centavos, igual a minimoEntrega em cardapio/site/config.js.
      p_minimo_entrega: inteiroEnv(process.env.CARDAPIO_MINIMO_ENTREGA, 2000, 0) / 100,
      p_dados: dados,
    }),
    ver: tokens => rpc('pedido_ver', { p_company: loja(), p_tokens: tokens }),
    cancelar: token => rpc('pedido_cancelar_cliente', { p_company: loja(), p_token: token }),
  },
});

const tratar = (request: NextRequest) => responder({
  metodo: request.method,
  origem: request.headers.get('origin'),
  xForwardedFor: request.headers.get('x-forwarded-for'),
  corpo: () => request.text(),
});
export { tratar as POST, tratar as OPTIONS };
