// Testes da rota pública de pedidos. Rodar: node scripts/test-pedidos-rota.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
const url = js => 'data:text/javascript;base64,' + Buffer.from(js).toString('base64');
const js = f => ts.transpile(readFileSync(new URL(`../lib/${f}.ts`, import.meta.url), 'utf8'), { module: 'ESNext', target: 'ES2022' });
const { criarPedidos, lerPedido, lerTelefone } = await import(url(js('pedidosPublico').replace("'./cardapioPublico'", `'${url(js('cardapioPublico'))}'`)));
console.error = () => {};

const SITE = 'https://cardapio.exemplo.com', T = 'a'.repeat(32);
const bom = { acao: 'criar', token: T, tipo: 'casa', nome: ' Ana ', telefone: '+55 (11) 91234-5678', rua: 'Rua X, 1', bairro: 'Centro', complemento: '', observacao: 'a\nb', itens: [{ codigo: 'A', quantidade: 2, preco: 7.9 }] };
function montar(criar = async () => ({ pedido: { numero: 1 } })) {
  const m = { t: 1e6, criados: [], vistos: [] };
  const r = criarPedidos({ origemPermitida: SITE + '/', agora: () => m.t, banco: {
    criar: d => { m.criados.push(d); return criar(d); }, ver: async t => { m.vistos.push(t); return t; },
    cancelar: async t => ({ cancelado: t === T, pedido: { status: 'x' } }) } });
  m.post = (corpo, { origem = SITE, ip = '1.1.1.1' } = {}) => r({ metodo: 'POST', origem, xForwardedFor: ip, corpo: async () => (typeof corpo === 'string' ? corpo : JSON.stringify(corpo)) });
  m.options = origem => r({ metodo: 'OPTIONS', origem, xForwardedFor: null });
  return m;
}
let n = 0;
const teste = async (nome, fn) => { await fn(); n++; console.log(`ok - ${nome}`); };

await teste('só o site do catálogo: outra origem não chega ao banco', async () => {
  const m = montar();
  for (const origem of [null, 'https://outro.com', SITE + '.evil.com']) {
    const r = await m.post(bom, { origem });
    assert.deepEqual([r.status, r.headers.get('access-control-allow-origin')], [403, null]);
  }
  assert.equal(m.criados.length, 0);
  const o = await m.options(SITE);
  assert.deepEqual([o.status, o.headers.get('access-control-allow-origin'), o.headers.get('access-control-allow-headers')], [204, SITE, 'Content-Type']);
});
await teste('limpa os dados e ignora campos extras', async () => {
  const m = montar();
  assert.equal((await m.post({ ...bom, status: 'concluido', total: 0.01, company_id: 'x' })).status, 200);
  assert.deepEqual(m.criados[0], { token: T, tipo: 'casa', nome: 'Ana', telefone: '11912345678', rua: 'Rua X, 1', bairro: 'Centro', complemento: null, observacao: 'a b', itens: [{ codigo: 'A', quantidade: 2, preco: 7.9 }] });
  const loja = lerPedido({ ...bom, tipo: 'loja' });
  assert.deepEqual([loja.rua, loja.bairro], [null, null]);
});
await teste('recusa dados ruins sem chamar o banco', async () => {
  const m = montar(), i = bom.itens[0];
  for (const x of [{ token: 'curto' }, { tipo: 'z' }, { nome: ' ' }, { telefone: '1234' }, { rua: '' }, { itens: [] }, { itens: [i, i] }, { itens: [null] },
    { itens: [{ ...i, quantidade: 0 }] }, { itens: [{ ...i, quantidade: 1.5 }] }, { itens: [{ ...i, preco: -1 }] }, { itens: Array(101).fill(i) }, { acao: 'outra' }])
    assert.equal((await m.post({ ...bom, ...x }, { ip: JSON.stringify(x).slice(0, 60) })).status, 400, JSON.stringify(x));
  assert.equal((await m.post('{')).status, 400);
  assert.equal((await m.post('null')).status, 400);
  assert.equal((await m.post('x'.repeat(30_001))).status, 413);
  assert.equal(m.criados.length, 0);
  assert.deepEqual(['11 2345-6789', '5511912345678', '551234567890', '0119', null].map(lerTelefone), ['1123456789', '11912345678', '1234567890', '', '']);
});
await teste('respostas do banco viram avisos claros, sem vazar erro interno', async () => {
  const com = async r => { const x = await montar(async () => r).post(bom); return [x.status, await x.json()]; };
  const [s, mudou] = await com({ erro: 'mudou', produtos: [1] });
  assert.deepEqual([s, mudou.erro, mudou.produtos, typeof mudou.atualizado_em], [409, 'mudou', [1], 'string']);
  assert.equal((await com({ erro: 'minimo' }))[0], 422);
  assert.equal((await com({ erro: 'limite' }))[0], 429);
  const r = await montar(async () => { throw new Error('segredo'); }).post(bom);
  assert.equal(r.status, 503); assert.ok(!(await r.text()).includes('segredo'));
});
await teste('limites por IP: 15 pedidos em 10 minutos, 60 acessos por minuto', async () => {
  const m = montar();
  for (let i = 0; i < 15; i++) assert.equal((await m.post(bom)).status, 200);
  assert.equal((await m.post(bom)).status, 429);
  assert.equal((await m.post(bom, { ip: '2.2.2.2' })).status, 200);
  m.t += 600_000; assert.equal((await m.post(bom)).status, 200);
  for (let i = 0; i < 60; i++) await m.post({ acao: 'ver', tokens: [T] }, { ip: '3' });
  assert.equal((await m.post({ acao: 'ver', tokens: [T] }, { ip: '3' })).status, 429);
});
await teste('ver só com códigos válidos, no máximo 20; cancelar avisa quando não dá mais', async () => {
  const m = montar();
  assert.deepEqual(await (await m.post({ acao: 'ver', tokens: ['x', 7] })).json(), { pedidos: [] });
  await m.post({ acao: 'ver', tokens: Array(30).fill(T) });
  assert.equal(m.vistos[0].length, 20);
  assert.equal((await m.post({ acao: 'cancelar', token: T })).status, 200);
  assert.equal((await m.post({ acao: 'cancelar', token: 'b'.repeat(32) })).status, 409);
});
console.log(`\n${n} testes ok`);
