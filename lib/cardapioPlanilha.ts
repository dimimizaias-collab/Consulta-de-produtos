// Lê a aba "Produtos" da planilha revisada do cardápio. Só interpreta e confere o formato; ids e
// mudanças são conferidos no banco (cardapio_importar). Sem imports: testado por
// scripts/test-cardapio-planilha.mjs.

export interface ItemPlanilha {
  linha: number;
  id: string;
  nome: string;
  categoria: string | null;
  publicar: boolean;
  /** null = célula vazia ou zero: o preço da loja não muda. */
  preco: number | null;
}
export interface ErroPlanilha { linha: number; mensagem: string }
export interface LeituraPlanilha {
  itens: ItemPlanilha[];
  erros: ErroPlanilha[];
  /** Título da coluna usada para cada campo, para conferência na prévia. */
  colunas: Record<string, string>;
}

const chave = (v: unknown) => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const texto = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim();

// Do mais específico ao mais geral: a planilha pode ter também o nome e o preço do cadastro.
const COLUNAS: Record<string, string[]> = {
  id: ['id'],
  nome: ['nomenocardapio', 'nomecardapio', 'nomefinal', 'nome'],
  categoria: ['categorianocardapio', 'categoriacardapio', 'categoriafinal', 'categoria'],
  preco: ['precofinal'],
  publicar: ['publicar'],
};
const TITULO: Record<string, string> = { id: 'id', nome: 'Nome', categoria: 'Categoria', preco: 'Preço final', publicar: 'Publicar?' };

/** Número, ou texto como "R$ 9,90" e "1.234,50". undefined = inválido; null = vazio. */
export function lerPreco(v: unknown): number | null | undefined {
  if (v === null || v === undefined || texto(v) === '') return null;
  let n: number;
  if (typeof v === 'number') n = v;
  else if (typeof v === 'string') {
    const t = v.replace(/R\$/i, '').replace(/\s/g, '');
    if (/^\d+([.,]\d{1,2})?$/.test(t)) n = Number(t.replace(',', '.'));
    else if (/^\d{1,3}(\.\d{3})+,\d{2}$/.test(t)) n = Number(t.replace(/\./g, '').replace(',', '.'));
    else return undefined;
  } else return undefined;
  const centavos = Math.round(n * 100) / 100;
  // O Excel guarda 9,90 como 9.899999…; diferença maior que isso é casa decimal a mais.
  if (!Number.isFinite(n) || n < 0 || n > 99999.99 || Math.abs(n - centavos) > 1e-6) return undefined;
  return centavos;
}

function lerPublicar(v: unknown): boolean | undefined {
  if (typeof v === 'boolean') return v;
  const t = chave(v);
  if (['sim', 's', 'x', '1', 'true', 'verdadeiro'].includes(t)) return true;
  if (['', 'nao', 'n', '0', 'false', 'falso'].includes(t)) return false;
  return undefined;
}

/** `linhas`: a aba como matriz de células; `primeiraLinha`: número, no Excel, da primeira delas. */
export function lerPlanilhaCardapio(linhas: unknown[][], primeiraLinha = 1): LeituraPlanilha {
  const falha = (mensagem: string): LeituraPlanilha => ({ itens: [], erros: [{ linha: 0, mensagem }], colunas: {} });
  const cab = linhas.slice(0, 20).findIndex(l => l.some(c => chave(c) === 'id') && l.some(c => chave(c) === 'publicar'));
  if (cab < 0) return falha('Não encontrei os títulos das colunas. A aba Produtos precisa ter "id" e "Publicar?".');

  const titulos = Array.from(linhas[cab], chave);
  const pos: Record<string, number> = {};
  const colunas: Record<string, string> = {};
  for (const [campo, nomes] of Object.entries(COLUNAS)) {
    const nome = nomes.find(n => titulos.includes(n));
    if (!nome) return falha(`Falta a coluna "${TITULO[campo]}".`);
    pos[campo] = titulos.indexOf(nome);
    colunas[campo] = texto(linhas[cab][pos[campo]]);
    if (titulos.lastIndexOf(nome) !== pos[campo]) return falha(`A coluna "${colunas[campo]}" aparece mais de uma vez.`);
  }

  const itens: ItemPlanilha[] = [];
  const erros: ErroPlanilha[] = [];
  const vistos = new Map<string, number>();
  for (let i = cab + 1; i < linhas.length; i++) {
    const l = linhas[i] ?? [];
    if (Object.values(pos).every(p => texto(l[p]) === '')) continue;
    const linha = primeiraLinha + i;
    const erro = (mensagem: string) => erros.push({ linha, mensagem });

    const id = texto(l[pos.id]).toLowerCase();
    const nome = texto(l[pos.nome]);
    const publicar = lerPublicar(l[pos.publicar]);
    let preco = lerPreco(l[pos.preco]);
    if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) erro(id ? `id inválido: ${id}` : 'sem id');
    else if (vistos.has(id)) erro(`id repetido (também na linha ${vistos.get(id)})`);
    else vistos.set(id, linha);
    if (!nome) erro('sem nome');
    if (publicar === undefined) erro(`"${colunas.publicar}" deve ser sim ou não: ${texto(l[pos.publicar])}`);
    if (preco === undefined) erro(`preço inválido: ${texto(l[pos.preco])}`);
    if (preco === 0) preco = null;
    if (publicar && preco === null) erro('publicar = sim, mas sem preço');
    itens.push({ linha, id, nome, categoria: texto(l[pos.categoria]) || null, publicar: !!publicar, preco: preco ?? null });
  }
  if (itens.length === 0) return falha('A aba Produtos não tem nenhum produto.');
  return { itens, erros, colunas };
}
