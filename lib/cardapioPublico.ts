// Regras da rota pública do cardápio (app/api/publico/cardapio): cache, limite de acessos e CORS.
// Sem imports, com relógio e busca injetados, para scripts/test-cardapio-rota.mjs testar sozinho.

export interface CardapioItem {
  codigo: string;
  nome: string;
  marca: string | null;
  /** Composição do cadastro. */
  detalhe: string | null;
  categoria: string;
  subcategoria: string | null;
  /** O que o cliente paga: o promocional, se houver. */
  preco: number;
  /** Preço normal, riscado no site; null fora de promoção. */
  preco_de: number | null;
  foto: string | null;
  /** Todas, com a principal primeiro. */
  fotos: string[];
  disponivel: number;
  caracteristicas: string[];
  especificacoes: { nome: string; valor: string }[];
}
export interface CardapioLista { atualizado_em: string; produtos: CardapioItem[] }

const CACHE_MS = 3 * 60_000;
/** Com o banco fora do ar, a última lista boa vale até esta idade; depois, 503. */
const MAX_IDADE_MS = 30 * 60_000;
/** Depois de uma falha, espera antes de tentar o banco de novo. */
const PAUSA_FALHA_MS = 10_000;
const JANELA_MS = 60_000;
const LIMITE_POR_JANELA = 120;

/** Inteiro vindo de variável de ambiente; vazio, inválido ou abaixo do mínimo usa o padrão. */
export function inteiroEnv(valor: string | undefined, padrao: number, minimo: number): number {
  const v = (valor ?? '').trim();
  return /^\d+$/.test(v) && Number(v) >= minimo ? Number(v) : padrao;
}

/**
 * IP do cliente: o ÚLTIMO endereço do x-forwarded-for, que é o que o proxy da VPS escreveu.
 * Os anteriores podem ter sido inventados pelo cliente. Vale para um único proxy na frente do app.
 */
export function ipDoCliente(xForwardedFor: string | null): string {
  return xForwardedFor?.split(',').pop()?.trim() || 'sem-ip';
}

/** Conta acessos por chave (IP) numa janela de tempo; true = passou do limite. */
export function criarLimitador(limite: number, janelaMs: number, agora: () => number) {
  const acessos = new Map<string, { n: number; ate: number }>();
  let proximaLimpeza = 0;
  return (chave: string): boolean => {
    const t = agora();
    if (t >= proximaLimpeza) {
      for (const [k, v] of acessos) if (v.ate <= t) acessos.delete(k);
      proximaLimpeza = t + janelaMs;
    }
    const a = acessos.get(chave);
    if (!a || a.ate <= t) { acessos.set(chave, { n: 1, ate: t + janelaMs }); return false; }
    return ++a.n > limite;
  };
}

export function criarCardapio(opcoes: {
  buscar: () => Promise<CardapioItem[]>;
  origemPermitida: string | undefined;
  agora?: () => number;
}) {
  const agora = opcoes.agora ?? Date.now;
  const origemPermitida = opcoes.origemPermitida?.trim().replace(/\/+$/, '') || null;
  let lista: { em: number; corpo: CardapioLista } | null = null;
  let buscando: Promise<void> | null = null;
  let proximaTentativa = 0;
  const excedeuLimite = criarLimitador(LIMITE_POR_JANELA, JANELA_MS, agora);

  async function atualizar(): Promise<void> {
    try {
      const produtos = await opcoes.buscar();
      if (!Array.isArray(produtos)) throw new Error('resposta inesperada do banco');
      const em = agora();
      lista = { em, corpo: { atualizado_em: new Date(em).toISOString(), produtos } };
    } catch (erro) {
      proximaTentativa = agora() + PAUSA_FALHA_MS;
      console.error('[cardapio] falha ao buscar a lista', erro);
    }
  }

  return async function responder(req: { origem: string | null; xForwardedFor: string | null }): Promise<Response> {
    const headers: Record<string, string> = { Vary: 'Origin', 'Cache-Control': 'no-store' };
    if (origemPermitida && req.origem === origemPermitida) headers['Access-Control-Allow-Origin'] = origemPermitida;

    if (excedeuLimite(ipDoCliente(req.xForwardedFor))) {
      return Response.json({ erro: 'Muitos acessos. Tente de novo em 1 minuto.' },
        { status: 429, headers: { ...headers, 'Retry-After': '60' } });
    }

    const vencida = !lista || agora() - lista.em >= CACHE_MS;
    if (vencida && agora() >= proximaTentativa) {
      buscando ??= atualizar().finally(() => { buscando = null; });
      await buscando;
    }

    const idade = lista ? agora() - lista.em : Infinity;
    if (!lista || idade > MAX_IDADE_MS) {
      return Response.json({ erro: 'Cardápio indisponível no momento.' },
        { status: 503, headers: { ...headers, 'Retry-After': '30' } });
    }
    // O navegador guarda só pelo tempo que falta, para não somar com o cache do servidor.
    if (idade < CACHE_MS) headers['Cache-Control'] = `public, max-age=${Math.floor((CACHE_MS - idade) / 1000)}`;
    return Response.json(lista.corpo, { headers });
  };
}
