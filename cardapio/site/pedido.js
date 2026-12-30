// Regras do pedido, sem tela: valores em centavos, carrinho e mensagem do WhatsApp.
// Testado por cardapio/pedido.test.mjs.

export const centavos = preco => Math.round(Number(preco) * 100);
export const reais = c => 'R$ ' + (c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const semAcento = t => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const linha = t => String(t ?? '').replace(/\s+/g, ' ').trim();

const SIGLAS = new Set(['LED', 'PVC', 'USB', 'MDF', 'EVA', 'TNT', 'LCD', 'TV', 'UV', 'ABS']);
/** Nome do cadastro com a primeira letra de cada palavra maiúscula. Medidas (500ML, 1,5L) e siglas ficam como estão. */
export const titulo = t => linha(t).split(' ').map(p => (SIGLAS.has(p.toUpperCase()) ? p.toUpperCase()
  : /\d/.test(p) ? p.replace(/^\p{L}/u, l => l.toLocaleUpperCase('pt-BR'))
  : p.toLocaleLowerCase('pt-BR').replace(/(^|[/(+.&"])(\p{L})/gu, (_, antes, letra) => antes + letra.toLocaleUpperCase('pt-BR')))).join(' ');

/** Descarta itens malformados, para um cadastro ruim não derrubar a página. */
export function lerProdutos(resposta) {
  if (!Array.isArray(resposta?.produtos)) throw new Error('Resposta inesperada');
  return resposta.produtos.filter(p => p && p.codigo && p.nome && centavos(p.preco) > 0 && p.disponivel > 0).map(p => ({
    codigo: String(p.codigo),
    nome: titulo(p.nome),
    marca: linha(p.marca),
    composicao: linha(p.detalhe),
    categoria: linha(p.categoria) || 'Geral',
    subcategoria: linha(p.subcategoria),
    preco: centavos(p.preco),
    precoDe: centavos(p.preco_de) > centavos(p.preco) ? centavos(p.preco_de) : 0, // preço normal, riscado; 0 = sem promoção
    fotos: [...new Set(Array.isArray(p.fotos) ? p.fotos : [p.foto])].filter(f => /^https:\/\//i.test(f ?? '')),
    disponivel: Math.floor(p.disponivel),
    caracteristicas: Array.isArray(p.caracteristicas) ? p.caracteristicas.map(linha).filter(Boolean) : [],
    especificacoes: Array.isArray(p.especificacoes)
      ? p.especificacoes.map(e => ({ nome: linha(e?.nome), valor: linha(e?.valor) })).filter(e => e.nome && e.valor) : [],
  }));
}

/** Separa por um campo, em ordem alfabética, com o valor "sem grupo" sempre no fim: [[valor, produtos]]. */
export function agrupar(produtos, campo, semGrupo) {
  const grupos = new Map();
  for (const p of produtos) grupos.set(p[campo], [...(grupos.get(p[campo]) ?? []), p]);
  return [...grupos].sort(([a], [b]) => (a === semGrupo) - (b === semGrupo) || a.localeCompare(b, 'pt-BR'));
}

/** Ajusta o carrinho ({ codigo: quantidade }) à lista atual e conta o que mudou. */
export function conferirCarrinho(carrinho, produtos) {
  const porCodigo = new Map(produtos.map(p => [p.codigo, p]));
  const novo = {};
  let removidos = 0, reduzidos = 0;
  for (const [codigo, valor] of Object.entries(carrinho ?? {})) {
    const pedido = Math.floor(Number(valor));
    if (!(pedido > 0)) continue;
    const p = porCodigo.get(codigo);
    if (!p) { removidos++; continue; }
    if (pedido > p.disponivel) reduzidos++;
    novo[codigo] = Math.min(pedido, p.disponivel);
  }
  return { carrinho: novo, removidos, reduzidos };
}

export function itensDoCarrinho(carrinho, produtos) {
  return produtos.filter(p => carrinho[p.codigo] > 0).map(p => ({ produto: p, quantidade: carrinho[p.codigo], total: p.preco * carrinho[p.codigo] }));
}
export const somar = itens => itens.reduce((s, i) => s + i.total, 0);

const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
/** "Aberto até 18:00" ou "Fechado, abre amanhã às 09:30", sempre no horário de São Paulo. */
export function situacao({ abre, fechadoEm }, agora = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(agora).map(x => [x.type, x.value]));
  const hora = `${p.hour}:${p.minute}`;
  for (let i = 0; i < 30; i++) {
    const dia = new Date(Date.UTC(p.year, p.month - 1, +p.day + i)), h = abre[dia.getUTCDay()];
    if (!h || fechadoEm.includes(dia.toISOString().slice(0, 10)) || (i === 0 && hora >= h[1])) continue;
    if (i === 0 && hora >= h[0]) return `Aberto até ${h[1]}`;
    const quando = i === 0 ? 'hoje' : i === 1 ? 'amanhã' : i < 7 ? DIAS[dia.getUTCDay()] : `dia ${dia.getUTCDate()}/${dia.getUTCMonth() + 1}`;
    return `Fechado, abre ${quando} às ${h[0]}`;
  }
  return 'Fechado no momento';
}

/** Só os números, sem o 55; vazio se não for um telefone com DDD (igual a lib/pedidosPublico.ts). */
export function telefone(v) {
  let n = String(v ?? '').replace(/\D/g, '');
  if (n.length >= 12 && n.startsWith('55')) n = n.slice(2);
  return /^[1-9]\d{9,10}$/.test(n) ? n : '';
}

/** Devolve { campo: mensagem } com o que falta para enviar. */
export function validar(dados, total, minimoEntrega) {
  const erros = {};
  if (!linha(dados.nome)) erros.nome = 'Informe seu nome.';
  if (!telefone(dados.telefone)) erros.telefone = 'Informe seu WhatsApp com DDD.';
  if (dados.entrega !== 'casa' && dados.entrega !== 'loja') erros.entrega = 'Escolha como quer receber.';
  if (dados.entrega === 'casa') {
    if (total < minimoEntrega) erros.minimo = `Faltam ${reais(minimoEntrega - total)} para o pedido mínimo de entrega.`;
    if (!linha(dados.rua)) erros.rua = 'Informe a rua e o número.';
    if (!linha(dados.bairro)) erros.bairro = 'Informe o bairro.';
  }
  return erros;
}

export const STATUS = { novo: 'Recebido', confirmado: 'Confirmado', separacao: 'Em separação', pronto: 'Pronto para retirada', entrega: 'Saiu para entrega', concluido: 'Concluído', cancelado: 'Cancelado' };
export const passos = tipo => ['novo', 'confirmado', 'separacao', tipo === 'casa' ? 'entrega' : 'pronto', 'concluido'];

/** Aviso no WhatsApp de um pedido já salvo no sistema. */
export function mensagemPedido(p, link) {
  return [`*Pedido nº ${p.numero}*`, ...p.itens.map(i => `${i.quantidade}x ${titulo(i.nome)}`), '', `Total dos produtos: ${reais(centavos(p.total))}`,
    p.tipo === 'casa' ? 'Receber em casa' : 'Retirar na loja', '', `Acompanhar: ${link}`].join('\n');
}

/** Pedido inteiro por mensagem: só quando o servidor não respondeu. */
export function mensagem(itens, dados, endereco) {
  const l = ['*Pedido pelo cardápio*', `Nome: ${linha(dados.nome)}`, `Telefone: ${telefone(dados.telefone)}`, ''];
  for (const i of itens) l.push(`${i.quantidade}x ${i.produto.nome} (${i.produto.codigo}): ${reais(i.total)}`);
  l.push('', `*Total dos produtos: ${reais(somar(itens))}*`, '');
  if (dados.entrega === 'casa') {
    l.push('*Receber em casa*', `Endereço: ${linha(dados.rua)}, ${linha(dados.bairro)}`);
    if (linha(dados.complemento)) l.push(`Complemento: ${linha(dados.complemento)}`);
    l.push('Entrega paga por mim, valor a combinar.');
  } else l.push('*Retirar na loja*', endereco);
  if (linha(dados.observacao)) l.push('', `Observação: ${linha(dados.observacao)}`);
  return l.join('\n');
}

export const linkWhatsapp = (numero, texto) => `https://wa.me/${numero}?text=${encodeURIComponent(texto.toWellFormed?.() ?? texto)}`;
