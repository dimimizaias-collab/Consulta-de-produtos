// Testes das faltas da nota e do estoque segurado. Rodar: node scripts/test-note-shortage.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
const js = ts.transpile(readFileSync(new URL('../lib/noteShortage.ts', import.meta.url), 'utf8'), { module: 'ESNext', target: 'ES2022' });
const S = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));

const OWN = 'loja1', X = 'loja2';
const falta = (qty, extra = {}) => ({ type: 'falta', qty, missingAll: false, obs: '', ...extra });
const tudo = () => falta(0, { missingAll: true });
const item = (qty, discrepancy, dist = {}, extra = {}) => ({ uid: 'a', product_id: 'p', qty, discrepancy, distribuicaoByCompany: dist, ...extra });
// Simula aprovação + mudanças de falta; devolve o estoque por loja depois de cada passo.
function stock(it, companies, ...steps) {
  let held = {}; const count = {};
  for (const c of companies) {
    count[c] = S.plannedShare(it, c, OWN) - S.withheldShare(it, c, OWN);
    held = S.holdForCompany(held, [it], c, OWN);
  }
  const seen = [{ ...count }];
  for (const d of steps) {
    // Roda duas vezes: resalvar a nota não pode lançar de novo.
    for (let k = 0; k < 2; k++) {
      for (const [c, m] of Object.entries(S.planHeldStock([{ ...it, discrepancy: d }], held))) {
        count[c] += m.byProduct.p; held = S.mergeHeld(held, m.held);
      }
    }
    seen.push({ ...count });
  }
  return seen;
}
const t = (name, fn) => { fn(); console.log('ok', name); };

t('falta parcial: entram 7, depois mais 3 ao encontrar', () =>
  assert.deepEqual(stock(item(10, falta(3)), [OWN], null), [{ loja1: 7 }, { loja1: 10 }]));
t('confirmar a falta não mexe no estoque', () =>
  assert.deepEqual(stock(item(10, falta(3)), [OWN], falta(3, { disregarded: true })), [{ loja1: 7 }, { loja1: 7 }]));
t('não veio nada: 0, depois 10', () =>
  assert.deepEqual(stock(item(10, tudo()), [OWN], null), [{ loja1: 0 }, { loja1: 10 }]));
t('não veio nada → faltam só 4', () =>
  assert.deepEqual(stock(item(10, tudo()), [OWN], falta(4)), [{ loja1: 0 }, { loja1: 6 }]));
t('encontrado por engano e marcado de novo: volta', () =>
  assert.deepEqual(stock(item(10, falta(3)), [OWN], null, falta(3)), [{ loja1: 7 }, { loja1: 10 }, { loja1: 7 }]));
t('aumentar a falta depois da aprovação não retira o que não foi segurado', () =>
  assert.deepEqual(stock(item(10, falta(3)), [OWN], falta(8), null), [{ loja1: 7 }, { loja1: 7 }, { loja1: 10 }]));
t('falta marcada só depois da aprovação não mexe', () =>
  assert.deepEqual(stock(item(10, null), [OWN], falta(5), null), [{ loja1: 10 }, { loja1: 10 }, { loja1: 10 }]));
t('distribuição: não veio nada segura as duas lojas', () =>
  assert.deepEqual(stock(item(10, tudo(), { [X]: 4 }), [OWN, X], null), [{ loja1: 0, loja2: 0 }, { loja1: 6, loja2: 4 }]));
t('distribuição: falta parcial sai da loja dona', () =>
  assert.deepEqual(stock(item(10, falta(3), { [X]: 4 }), [OWN, X], null), [{ loja1: 3, loja2: 4 }, { loja1: 6, loja2: 4 }]));
t('nota antiga (nada anotado) não é mexida', () =>
  assert.deepEqual(S.planHeldStock([item(10, null)], {}), {}));
t('sem produto vinculado espera o vínculo', () => {
  const held = S.holdForCompany({}, [item(10, falta(3))], OWN, OWN);
  assert.deepEqual(S.planHeldStock([item(10, null, {}, { product_id: null })], held), {});
  assert.equal(S.planHeldStock([item(10, null)], held)[OWN].byProduct.p, 3);
});
t('mesmo produto em duas linhas soma', () => {
  const items = [item(5, falta(2)), item(5, falta(1), {}, { uid: 'b' })];
  const held = S.holdForCompany({}, items, OWN, OWN);
  assert.equal(S.planHeldStock(items.map(i => ({ ...i, discrepancy: null })), held)[OWN].byProduct.p, 3);
});
t('nota sem uid na aprovação que ganha uid depois', () => {
  const held = S.holdForCompany({}, [item(5, falta(2), {}, { uid: undefined })], OWN, OWN);
  assert.equal(S.planHeldStock([item(5, null)], held)[OWN].byProduct.p, 2);
});
t('falta limpa não volta pelo JSON antigo', () => {
  assert.equal(S.readDiscrepancy(S.CLEARED_DISCREPANCY, falta(3)), null);
  assert.deepEqual(S.readDiscrepancy(null, falta(3)), falta(3));
});
t('quem marcou é mantido ao confirmar', () => {
  const a = S.stampDiscrepancy(null, falta(3), 'Ana', 't1');
  const b = S.stampDiscrepancy(a, { ...a, disregarded: true }, 'Beto', 't2');
  assert.deepEqual([b.by, b.at, b.confirmedBy, b.confirmedAt], ['Ana', 't1', 'Beto', 't2']);
  assert.equal(S.countPendingShortages([{ discrepancy: a }, { discrepancy: b }, {}]), 1);
});

t('valor da nota: só muda com a falta confirmada ou a sobra somada', () => {
  const sobra = { ...falta(3), type: 'sobra' };
  const on = d => ({ ...d, disregarded: true });
  assert.deepEqual([null, falta(3), on(falta(3)), on(tudo()), on(falta(20)), sobra, on(sobra)].map(d => S.effectiveQty(10, d)), [10, 10, 7, 0, 0, 10, 13]);
});
