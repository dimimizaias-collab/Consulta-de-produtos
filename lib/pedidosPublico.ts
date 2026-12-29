// Regras da rota pública de pedidos (app/api/publico/pedidos): validação, limites e CORS.
// Banco e relógio injetados, para scripts/test-pedidos-rota.mjs testar sozinho.
import { criarLimitador, ipDoCliente } from './cardapioPublico';

export interface DadosPedido {
  token: string;
  tipo: 'loja' | 'casa';
  nome: string;
  telefone: string;
  rua: string | null;
  bairro: string | null;
  complemento: string | null;
  observacao: string | null;
  itens: { codigo: string; quantidade: number; preco: number }[];
}
export interface BancoPedidos {
  criar: (dados: DadosPedido) => Promise<{ pedido?: unknown; erro?: string; produtos?: unknown }>;
  ver: (tokens: string[]) => Promise<unknown[]>;
  cancelar: (token: string) => Promise<{ cancelado: boolean; pedido: unknown }>;
}

const MAX_CORPO = 30_000;
const MAX_ITENS = 100;
const MAX_TOKENS = 20;
const TOKEN = /^[0-9a-f]{32}$/;

const texto = (v: unknown, max: number) =>
  (typeof v === 'string' ? v : '').replace(/[\s\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max);

/** Só os números, sem o 55; vazio se não for um telefone com DDD. */
export function lerTelefone(v: unknown): string {
  let n = texto(v, 40).replace(/\D/g, '');
  if (n.length >= 12 && n.startsWith('55')) n = n.slice(2);
  return /^[1-9]\d{9,10}$/.test(n) ? n : '';
}

/** Dados prontos para o banco, ou null se faltar algo (o site já avisa campo a campo). */
export function lerPedido(b: Record<string, unknown>): DadosPedido | null {
  const token = String(b.token ?? '');
  const tipo = b.tipo === 'casa' || b.tipo === 'loja' ? b.tipo : null;
  const nome = texto(b.nome, 80), telefone = lerTelefone(b.telefone);
  const casa = tipo === 'casa';
  const rua = casa ? texto(b.rua, 150) : '', bairro = casa ? texto(b.bairro, 80) : '';
  if (!TOKEN.test(token) || !tipo || !nome || !telefone || (casa && (!rua || !bairro))) return null;
  if (!Array.isArray(b.itens) || !b.itens.length || b.itens.length > MAX_ITENS) return null;
  const itens = b.itens.map(i => ({ codigo: texto(i?.codigo, 80), quantidade: Number(i?.quantidade), preco: Number(i?.preco) }));
  if (itens.some(i => !i.codigo || !Number.isInteger(i.quantidade) || i.quantidade < 1 || i.quantidade > 999 || !(i.preco > 0 && i.preco < 1e6))) return null;
  if (new Set(itens.map(i => i.codigo)).size !== itens.length) return null;
  return {
    token, tipo, nome, telefone, rua: rua || null, bairro: bairro || null,
    complemento: (casa && texto(b.complemento, 100)) || null, observacao: texto(b.observacao, 300) || null, itens,
  };
}

export function criarPedidos(opcoes: { banco: BancoPedidos; origemPermitida: string | undefined; agora?: () => number }) {
  const agora = opcoes.agora ?? Date.now;
  const origemPermitida = opcoes.origemPermitida?.trim().replace(/\/+$/, '') || null;
  const muitosAcessos = criarLimitador(60, 60_000, agora);
  const muitosPedidos = criarLimitador(15, 10 * 60_000, agora);

  return async function responder(req: {
    metodo: string; origem: string | null; xForwardedFor: string | null; corpo?: () => Promise<string>;
  }): Promise<Response> {
    const headers: Record<string, string> = { Vary: 'Origin', 'Cache-Control': 'no-store' };
    const falha = (status: number, erro: string, extra = {}) => Response.json({ erro, ...extra }, { status, headers });
    if (!origemPermitida || req.origem !== origemPermitida) return falha(403, 'Acesso não permitido.');
    headers['Access-Control-Allow-Origin'] = origemPermitida;
    if (req.metodo === 'OPTIONS') {
      return new Response(null, { status: 204, headers: { ...headers,
        'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400' } });
    }

    const ip = ipDoCliente(req.xForwardedFor);
    const ESPERE = 'Muitas tentativas. Espere alguns minutos e tente de novo.';
    if (muitosAcessos(ip)) return falha(429, ESPERE);

    let b: Record<string, unknown>;
    try {
      const corpo = await req.corpo!();
      if (corpo.length > MAX_CORPO) return falha(413, 'Pedido grande demais.');
      b = JSON.parse(corpo);
      if (!b || typeof b !== 'object') throw new Error();
    } catch { return falha(400, 'Dados inválidos.'); }

    try {
      if (b.acao === 'ver') {
        const tokens = (Array.isArray(b.tokens) ? b.tokens : []).filter((t): t is string => typeof t === 'string' && TOKEN.test(t)).slice(0, MAX_TOKENS);
        return Response.json({ pedidos: tokens.length ? await opcoes.banco.ver(tokens) : [] }, { headers });
      }
      if (b.acao === 'cancelar') {
        const token = String(b.token ?? '');
        if (!TOKEN.test(token)) return falha(400, 'Dados inválidos.');
        const r = await opcoes.banco.cancelar(token);
        return r.cancelado ? Response.json({ pedido: r.pedido }, { headers })
          : falha(409, 'A loja já começou a cuidar deste pedido. Fale com ela pelo WhatsApp para cancelar.', { pedido: r.pedido });
      }
      if (b.acao === 'criar') {
        const dados = lerPedido(b);
        if (!dados) return falha(400, 'Confira os dados do pedido e tente de novo.');
        if (muitosPedidos(ip)) return falha(429, ESPERE);
        const r = await opcoes.banco.criar(dados);
        if (r.pedido) return Response.json({ pedido: r.pedido }, { headers });
        if (r.erro === 'mudou') return falha(409, 'mudou', { produtos: r.produtos, atualizado_em: new Date(agora()).toISOString() });
        if (r.erro === 'minimo') return falha(422, 'O pedido não chegou ao mínimo para entrega.');
        if (r.erro === 'limite') return falha(429, 'Há muitos pedidos esperando confirmação. Fale com a loja pelo WhatsApp.');
        throw new Error('resposta inesperada do banco');
      }
      return falha(400, 'Dados inválidos.');
    } catch (erro) {
      console.error('[pedidos] falha', erro);
      return falha(503, 'Pedidos indisponíveis no momento.');
    }
  };
}
