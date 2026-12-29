// Testes do cache, limite de acessos e CORS da rota do cardápio. Rodar: node scripts/test-cardapio-rota.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
const js = ts.transpile(readFileSync(new URL('../lib/cardapioPublico.ts', import.meta.url), 'utf8'), { module: 'ESNext', target: 'ES2022' });
const { criarCardapio, inteiroEnv, ipDoCliente } = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));
console.error = () => {}; // as falhas simuladas do banco são esperadas

const SITE = 'https://cardapio.exemplo.com', MIN = 60_000;
function montar(origemPermitida = SITE) {
  const m = { t: 1_000_000, chamadas: 0, falhar: false };
  const responder = criarCardapio({
    origemPermitida, agora: () => m.t,
    buscar: async () => { m.chamadas++; if (m.falhar) throw new Error('segredo do banco'); return [{ codigo: 'A' }]; },
  });
  m.pedir = (origem = SITE, xForwardedFor = '1.1.1.1') => responder({ origem, xForwardedFor });
  return m;
}
let n = 0;
const teste = async (nome, fn) => { await fn(); n++; console.log(`ok - ${nome}`); };

await teste('formato, cache de 3 minutos e pedidos simultâneos numa só busca', async () => {
  const m = montar();
  const rs = await Promise.all(Array.from({ length: 20 }, () => m.pedir()));
  assert.equal(m.chamadas, 1);
  assert.deepEqual(await rs[0].json(), { atualizado_em: new Date(m.t).toISOString(), produtos: [{ codigo: 'A' }] });
  assert.equal(rs[0].headers.get('cache-control'), 'public, max-age=180');
  m.t += 2 * MIN;
  assert.equal((await m.pedir()).headers.get('cache-control'), 'public, max-age=60');
  assert.equal(m.chamadas, 1);
  m.t += MIN; await m.pedir();
  assert.equal(m.chamadas, 2);
});
await teste('CORS só para o endereço configurado; Vary sempre', async () => {
  const m = montar(SITE + '/');
  assert.equal((await m.pedir()).headers.get('access-control-allow-origin'), SITE);
  for (const o of [null, 'https://outro.com', SITE + '.evil.com', 'null']) {
    const r = await m.pedir(o);
    assert.equal(r.headers.get('access-control-allow-origin'), null);
    assert.equal(r.headers.get('vary'), 'Origin');
  }
  assert.equal((await montar('').pedir('')).headers.get('access-control-allow-origin'), null);
});
await teste('120 por minuto por IP; x-forwarded-for inventado não escapa', async () => {
  const m = montar();
  for (let i = 0; i < 120; i++) assert.equal((await m.pedir(SITE, `9.9.9.${i}, 1.1.1.1`)).status, 200);
  const r = await m.pedir(SITE, '8.8.8.8, 1.1.1.1');
  assert.equal(r.status, 429);
  assert.equal(r.headers.get('vary'), 'Origin');
  assert.equal(r.headers.get('access-control-allow-origin'), SITE);
  assert.equal((await m.pedir(SITE, '2.2.2.2')).status, 200);
  m.t += MIN;
  assert.equal((await m.pedir()).status, 200);
  assert.equal(ipDoCliente(null), 'sem-ip');
});
await teste('banco fora: última lista por até 30 minutos, depois 503, e volta sozinho', async () => {
  const m = montar();
  await m.pedir();
  const inicio = m.t;
  m.falhar = true;
  m.t = inicio + 30 * MIN;
  const velha = await m.pedir();
  assert.equal(velha.status, 200);
  assert.equal(velha.headers.get('cache-control'), 'no-store');
  assert.equal((await velha.json()).atualizado_em, new Date(inicio).toISOString());
  const antes = m.chamadas; await m.pedir();
  assert.equal(m.chamadas, antes, 'não insiste no banco logo após a falha');
  m.t = inicio + 30 * MIN + 1;
  const r = await m.pedir();
  assert.equal(r.status, 503);
  assert.ok(!(await r.text()).includes('segredo'));
  m.falhar = false; m.t += 10_000;
  assert.equal((await m.pedir()).status, 200);
});
await teste('sem nenhuma lista e banco fora: 503', async () => {
  const m = montar(); m.falhar = true;
  assert.equal((await m.pedir()).status, 503);
});
await teste('configuração por variável de ambiente', async () => {
  assert.deepEqual([undefined, '', '0', '5', '-1', 'abc', '2.5'].map(v => inteiroEnv(v, 2, 0)), [2, 2, 0, 5, 2, 2, 2]);
  assert.equal(inteiroEnv('0', 10, 1), 10);
});
console.log(`\n${n} testes ok`);
