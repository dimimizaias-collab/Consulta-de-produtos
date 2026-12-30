// Prévia do cardápio no computador, sem publicar: http://localhost:4600
//   node cardapio/previa.mjs            produtos reais, pela consulta pública
//   node cardapio/previa.mjs --exemplo  produtos de exemplo
import http from 'node:http';
import { readFileSync } from 'node:fs';
const raiz = new URL('./site/', import.meta.url);
const { CONFIG } = await import(new URL('config.js', raiz));
const TIPOS = { html: 'text/html; charset=utf-8', css: 'text/css', js: 'text/javascript', png: 'image/png', svg: 'image/svg+xml', woff2: 'font/woff2' };
const csp = readFileSync(new URL('./nginx.conf', import.meta.url), 'utf8').match(/Content-Security-Policy "([^"]+)"/)[1].replace('connect-src', "connect-src 'self'");
const p = (codigo, nome, categoria, preco, disponivel, extra = {}) => ({ codigo, nome, categoria, preco, disponivel, subcategoria: null, detalhe: null, foto: null, caracteristicas: [], especificacoes: [], preco_de: null, ...extra });
const EXEMPLO = [
  p('EX-1', 'Porta-frios 3 litros com tampa', 'Cozinha', 14.5, 6, { subcategoria: 'Potes e porta-frios', caracteristicas: ['Vai à geladeira', 'Empilhável'], marca: 'Rainha', detalhe: 'Polipropileno', especificacoes: [{ nome: 'Capacidade', valor: '3000 ml' }] }),
  p('EX-2', 'COPO AMERICANO 190ML', 'Cozinha', 1.99, 10, { preco_de: 2.99, subcategoria: 'Copos', fotos: ['icone-180.png', 'logo.svg', 'nao-existe.png', 'icone-32.png'].map(f => `https://cardapio.universodoumr199.cloud/${f}`) }), p('EX-3', 'Escorredor de arroz', 'Cozinha', 8.9, 2),
  p('EX-8', 'Copo long drink 300 ml', 'Cozinha', 3.5, 10, { subcategoria: 'Copos' }), p('EX-9', 'Assadeira retangular', 'Cozinha', 19.9, 4, { subcategoria: 'Assadeiras e formas' }),
  p('EX-4', 'Balde 8 litros', 'Limpeza', 11.9, 10, { preco_de: 15.9 }), p('EX-5', 'Vassoura de cerdas macias com cabo de madeira 1,20 m', 'Limpeza', 15.9, 7),
  p('EX-6', 'Caderno brochura 96 folhas', 'Papelaria', 6.5, 10), p('EX-7', 'Pregador de roupa, 12 unidades', 'Geral', 3.99, 1),
];

// Pedidos da prévia: sempre de mentira, só na memória. O status anda a cada consulta.
const pedidos = new Map();
async function responderPedido(req) {
  let corpo = '';
  for await (const d of req) corpo += d;
  const b = JSON.parse(corpo);
  if (b.acao === 'ver') {
    const lista = b.tokens.map(t => pedidos.get(t)).filter(Boolean);
    const copia = structuredClone(lista);
    for (const x of lista) x.status = { novo: 'confirmado', confirmado: 'separacao', separacao: x.tipo === 'casa' ? 'entrega' : 'pronto' }[x.status] ?? x.status;
    return [200, { pedidos: copia }];
  }
  if (b.acao === 'cancelar') { const x = pedidos.get(b.token); x.status = 'cancelado'; x.motivo = 'Cancelado pelo cliente'; return [200, { pedido: x }]; }
  // Nomes especiais para ver os erros: "falha" e "mudou".
  if (b.nome === 'falha') return [503, {}];
  if (b.nome === 'mudou') return [409, { erro: 'mudou', atualizado_em: new Date().toISOString(), produtos: EXEMPLO.map(x => ({ ...x, preco: x.preco + 1 })) }];
  const pedido = pedidos.get(b.token) ?? { token: b.token, numero: 125 + pedidos.size, status: 'novo', tipo: b.tipo, motivo: null, criado_em: new Date().toISOString(), historico: [],
    total: b.itens.reduce((t, i) => t + i.preco * i.quantidade, 0), itens: b.itens.map(i => ({ nome: EXEMPLO.find(x => x.codigo === i.codigo)?.nome ?? i.codigo, preco: i.preco, quantidade: i.quantidade })) };
  pedidos.set(b.token, pedido);
  return [200, { pedido }];
}

http.createServer(async (req, res) => {
  const caminho = new URL(req.url, 'http://x').pathname;
  try {
    if (caminho === '/pedidos') {
      const [status, corpo] = await responderPedido(req);
      res.statusCode = status;
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify(corpo));
    }
    if (caminho === '/api') {
      res.setHeader('Content-Type', 'application/json');
      if (process.argv.includes('--exemplo')) return res.end(JSON.stringify({ atualizado_em: new Date().toISOString(), produtos: EXEMPLO }));
      const r = await fetch(CONFIG.api);
      res.statusCode = r.status;
      return res.end(await r.text());
    }
    const nome = caminho === '/' ? 'index.html' : caminho.slice(1);
    if (!/^[\w-]+\.\w+$/.test(nome)) throw new Error('fora do site');
    let corpo = readFileSync(new URL(nome, raiz));
    if (nome === 'config.js') corpo = corpo.toString().replace(CONFIG.api, '/api').replace(CONFIG.pedidos, '/pedidos');
    res.setHeader('Content-Type', TIPOS[nome.split('.').pop()] ?? 'application/octet-stream');
    res.setHeader('Content-Security-Policy', csp);
    res.end(corpo);
  } catch { res.statusCode = 404; res.end('Não encontrado'); }
}).listen(4600, '127.0.0.1', () => console.log('Prévia em http://localhost:4600'));
