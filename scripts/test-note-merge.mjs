// Testes da edição simultânea da nota. Rodar: node scripts/test-note-merge.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
const js = ts.transpile(readFileSync(new URL('../lib/noteMerge.ts', import.meta.url), 'utf8'), { module: 'ESNext', target: 'ES2022' });
const { mergeNote, ensureItemUids, sameValue, sameDoc } = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));

const clone = v => structuredClone(v);
const base = () => ({
  header: { noteNumber: '1', status: 'registro' },
  items: ['a', 'b', 'c'].map((uid, i) => ({
    uid, original_description: uid, qty: 10, price: 120, unit: 'CX', multiplier: 1, distribuicaoByCompany: {}, pricingByCompany: {},
    ...(i === 0 ? { adj_columns_full: [{ id: 'd', name: 'Desc', items: ['1', '2', '3'] }] } : {}),
  })),
});
let n = 0;
const t = (name, fn) => { fn(); n++; console.log('ok', name); };
const run = (me, other, wins) => {
  const B = base(), L = base(), R = base();
  me(L); other(R);
  return mergeNote(B, L, R, B, wins);
};
const item = (m, uid) => m.doc.items.find(i => i.uid === uid);

t('itens diferentes: os dois ficam', () => {
  const m = run(l => { l.items[0].qty = 5; }, r => { r.items[1].price = 9; });
  assert.equal(item(m, 'a').qty, 5); assert.equal(item(m, 'b').price, 9);
});
t('campos diferentes do mesmo item: os dois ficam', () => {
  const m = run(l => { l.items[0].product_price = 5; }, r => { r.items[0].ean = '789'; });
  assert.equal(item(m, 'a').product_price, 5); assert.equal(item(m, 'a').ean, '789');
});
t('mesmo campo: vale quem salva por ultimo', () => {
  assert.equal(item(run(l => { l.items[0].qty = 5; }, r => { r.items[0].qty = 7; }), 'a').qty, 5);
});
t('exclusao do outro nao desloca minha edicao', () => {
  const m = run(l => { l.items[2].qty = 99; }, r => { r.items.splice(1, 1); r.items[0].adj_columns_full[0].items = ['1', '3']; });
  assert.deepEqual(m.doc.items.map(i => i.uid), ['a', 'c']); assert.equal(item(m, 'c').qty, 99);
  assert.deepEqual(m.doc.items[0].adj_columns_full[0].items, ['1', '3']);
});
t('minha exclusao vale mesmo com edicao do outro', () => {
  const m = run(l => { l.items.splice(1, 1); l.items[0].adj_columns_full[0].items = ['1', '3']; }, r => { r.items[1].qty = 1; });
  assert.deepEqual(m.doc.items.map(i => i.uid), ['a', 'c']);
});
t('excluir a 1a linha preserva descontos', () => {
  const m = run(l => { const f = l.items.shift(); l.items[0].adj_columns_full = [{ ...f.adj_columns_full[0], items: ['2', '3'] }]; },
    r => { r.items[0].adj_columns_full[0].items[2] = '8'; });
  assert.deepEqual(m.doc.items[0].adj_columns_full[0].items, ['2', '8']);
});
t('linhas novas dos dois entram', () => {
  const m = run(l => { l.items.push({ uid: 'x', qty: 1 }); }, r => { r.items.push({ uid: 'y', qty: 2 }); });
  assert.deepEqual(m.doc.items.map(i => i.uid).sort(), ['a', 'b', 'c', 'x', 'y']);
});
t('descontos em linhas diferentes da mesma coluna', () => {
  const m = run(l => { l.items[0].adj_columns_full[0].items[0] = '10'; }, r => { r.items[0].adj_columns_full[0].items[2] = '30'; });
  assert.deepEqual(m.doc.items[0].adj_columns_full[0].items, ['10', '2', '30']);
});
t('coluna criada por um, removida por outro', () => {
  const m = run(l => { l.items[0].adj_columns_full.push({ id: 'n', name: 'IPI', items: ['', '4', ''] }); }, r => { r.items[0].adj_columns_full = []; });
  assert.deepEqual(m.doc.items[0].adj_columns_full, [{ id: 'n', name: 'IPI', items: ['', '4', ''] }]);
});
t('conversao de um x preco do outro nao se misturam', () => {
  const m = run(l => { Object.assign(l.items[0], { qty: 120, price: 10, unit: 'UN', original_qty: 10, measureConverted: true }); }, r => { r.items[0].price = 130; });
  assert.deepEqual([item(m, 'a').qty, item(m, 'a').price], [120, 10]);
  const o = run(l => { l.items[0].price = 130; }, r => { Object.assign(r.items[0], { qty: 120, price: 10, unit: 'UN', original_qty: 10, measureConverted: true }); });
  assert.deepEqual([item(o, 'a').qty, item(o, 'a').price, item(o, 'a').unit], [10, 130, 'CX']);
});
t('distribuicao e preco por loja juntam loja a loja', () => {
  const m = run(l => { l.items[0].distribuicaoByCompany.s1 = 3; l.items[0].pricingByCompany.s1 = { precoVenda: 5 }; },
    r => { r.items[0].distribuicaoByCompany.s2 = 4; r.items[0].pricingByCompany.s1 = { ok: true }; });
  assert.deepEqual(item(m, 'a').distribuicaoByCompany, { s1: 3, s2: 4 });
  assert.deepEqual(item(m, 'a').pricingByCompany, { s1: { precoVenda: 5, ok: true } });
});
t('cabecalho por campo', () => {
  const m = run(l => { l.header.noteNumber = '2'; }, r => { r.header.status = 'revisao'; });
  assert.deepEqual(m.doc.header, { noteNumber: '2', status: 'revisao' });
});
t('conferencia: vale o que a tela ja recebeu', () => {
  const B = base(), L = base(), R = base();
  B.items[0].check_box = L.items[0].check_box = true; R.items[0].check_box = false;
  assert.equal(item(mergeNote(B, L, R, B, ['check_box']), 'a').check_box, true);
});
t('sem edicao minha: resultado = banco, nada pendente', () => {
  const R = base(); R.items[1].qty = 3;
  const m = mergeNote(base(), base(), R, base());
  assert.ok(sameDoc(m.doc, R)); assert.equal(m.pending.length, 0);
});
t('uid: completa os que faltam e separa copias', () => {
  let k = 0; const out = ensureItemUids([{ uid: 'a' }, { uid: 'a' }, {}], () => 'n' + ++k);
  assert.deepEqual(out.map(i => i.uid), ['a', 'n1', 'n2']);
  const ok = [{ uid: 'a' }]; assert.equal(ensureItemUids(ok), ok);
});
t('igualdade ignora ordem de chave e null/ausente', () => {
  assert.ok(sameValue({ a: 1, b: null }, { a: 1 })); assert.ok(sameValue({ a: 1, b: 2 }, { b: 2, a: 1 })); assert.ok(!sameValue('1', 1));
});
t('simulacao: 2 a 4 adms aleatorios convergem sem perder edicao', () => {
  let seed = 7; const rnd = m => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % m;
  for (let round = 0; round < 400; round++) {
    let db = { rev: 0, doc: base() }, val = 1000;
    const users = Array.from({ length: 2 + rnd(3) }, () => ({ rev: 0, remote: clone(db.doc), base: clone(db.doc), local: clone(db.doc) }));
    const expected = new Map(); // campo exclusivo por usuario -> ultimo valor
    const save = u => {
      const snap = clone(u.local); let cur = { rev: u.rev, doc: u.remote };
      for (;;) {
        const m = mergeNote(u.base, snap, cur.doc, u.remote);
        if (cur.rev !== db.rev) { cur = clone(db); continue; }
        if (!sameDoc(m.doc, db.doc)) db = { rev: db.rev + 1, doc: clone(m.doc) };
        break;
      }
      Object.assign(u, { rev: db.rev, remote: clone(db.doc), base: clone(db.doc), local: clone(db.doc) });
    };
    const pull = u => {
      const m = mergeNote(u.base, u.local, db.doc, u.remote);
      Object.assign(u, { rev: db.rev, remote: clone(db.doc), base: clone(db.doc), local: clone(m.doc) });
    };
    for (let s = 0; s < 40; s++) {
      const i = rnd(users.length), u = users[i];
      const op = rnd(5);
      if (op <= 2) { const it = u.local.items[rnd(3)]; it['f' + i] = ++val; expected.set(it.uid + i, val); }
      else if (op === 3) save(u); else pull(u);
    }
    users.forEach(save); users.forEach(pull);
    for (const u of users) assert.ok(sameDoc(u.local, db.doc));
    for (const [k, v] of expected) assert.equal(db.doc.items.find(x => x.uid === k[0])['f' + k[1]], v);
  }
});
console.log(n, 'testes ok');
