// Testes do SQL da central de pedidos, num Postgres local em memória (PGlite).
// Não acessa o Supabase. Rodar: node scripts/test-pedidos-sql.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
const ler = p => readFileSync(new URL(`../supabase/migrations/${p}`, import.meta.url), 'utf8');
const db = new PGlite();
const id = n => `${String(n).padStart(8, '0')}-0000-0000-0000-000000000000`;
const token = n => String(n).padStart(32, '0');
await db.exec(`
  CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
  CREATE SCHEMA auth;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('teste.uid', true), '')::uuid $$;
  GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
  CREATE TABLE hr_employees (id uuid PRIMARY KEY, nome text);
  CREATE TABLE usuarios (auth_user_id uuid, employee_id uuid, email text, role text, ativo boolean);
  CREATE TABLE companies (id uuid PRIMARY KEY, nome_fantasia text, created_at timestamptz);
  CREATE TABLE products (id uuid PRIMARY KEY, sku text, ean text, name text NOT NULL, image text, category text, subcategory text,
    composicao text, caracteristicas text, price numeric DEFAULT 0, brand text);
  CREATE TABLE product_company_stock (product_id uuid, company_id uuid, price numeric(12,2) DEFAULT 0, cost_price numeric(12,2) DEFAULT 0,
    count int DEFAULT 0, price_received_date date, cost_received_date date, updated_at timestamptz, UNIQUE (product_id, company_id));
`);
for (const f of ['20260617_estoque', '20260703_estoque_planta', '20261128_estoque_por_loja', '20261229_cardapio_publico', '20261230_cardapio_cadastro',
  '20261231_cardapio_subcategoria', '20270101_pedidos', '20270101_pedidos', '20270102_cardapio_fotos', '20270103_pedidos_reserva', '20270103_pedidos_reserva', '20270104_cardapio_promocional', '20270104_cardapio_promocional']) await db.exec(ler(f + '.sql'));

const LOJA = id(1), OUTRA = id(2);
const [ADMIN, GERENTE, CAIXA, INATIVO, SEMREG] = [901, 902, 903, 904, 905].map(id);
await db.exec(`
  INSERT INTO companies VALUES ('${OUTRA}','Padrão','2025-01-01'), ('${LOJA}','Catálogo','2026-01-01');
  INSERT INTO hr_employees VALUES ('${id(71)}','Carla Caixa');
  INSERT INTO usuarios VALUES ('${ADMIN}',NULL,'adm@x','admin',true), ('${GERENTE}',NULL,'ger@x','gerente',true),
    ('${CAIXA}','${id(71)}','cx@x','caixa',true), ('${INATIVO}',NULL,'in@x','admin',false);
  INSERT INTO storage_boxes (id, code, company_id) VALUES ('${id(11)}','01','${LOJA}');
  INSERT INTO products (id, sku, ean, name) VALUES ('${id(51)}','S1','789','Copo'), ('${id(52)}','','','Prato'), ('${id(53)}','S3',NULL,'Oculto');
  INSERT INTO box_contents (box_id, product_id, quantity) SELECT '${id(11)}', id, 8 FROM products;
  INSERT INTO cardapio_produtos (company_id, product_id, publicar) SELECT '${LOJA}', id, sku <> 'S3' FROM products;
  INSERT INTO product_company_stock (product_id, company_id, price) SELECT id, '${LOJA}', 7.90 FROM products;`);

async function como(papel, uid, sql, params = []) {
  await db.exec(`SET teste.uid = '${uid ?? ''}'; SET ROLE ${papel}`);
  try { return (await db.query(sql, params)).rows; } finally { await db.exec('RESET ROLE; RESET teste.uid'); }
}
let seq = 0;
const dados = x => ({ token: token(++seq), tipo: 'loja', nome: 'Ana', telefone: `119${String(seq).padStart(8, '0')}`, rua: null, bairro: null, complemento: null, observacao: null, itens: [{ codigo: 'S1', quantidade: 2, preco: 7.9 }], ...x });
const criar = async d => (await como('service_role', null, 'SELECT pedido_criar($1, 2, 10, 20, $2) r', [LOJA, JSON.stringify(d)]))[0].r;
const ver = async (t, loja = LOJA) => (await como('service_role', null, 'SELECT pedido_ver($1, $2) r', [loja, [t]]))[0].r;
const cancelar = async t => (await como('service_role', null, 'SELECT pedido_cancelar_cliente($1, $2) r', [LOJA, t]))[0].r;
const linha = async t => (await db.query('SELECT * FROM pedidos WHERE token = $1', [t])).rows[0];
const mudar = async (uid, t, de, para, motivo = null) => como('authenticated', uid, 'SELECT pedido_mudar_status($1, $2, $3, $4)', [(await linha(t)).id, de, para, motivo]);
let n = 0;
// Cada teste começa sem reservas dos anteriores.
const teste = async (nome, fn) => { await db.exec(`UPDATE pedidos SET status = 'concluido'`); await fn(); n++; console.log(`ok - ${nome}`); };

await teste('cria com preço do banco, guarda cópia dos itens e não mexe no estoque', async () => {
  const caixas = async () => (await db.query('SELECT * FROM box_contents ORDER BY id')).rows;
  const antes = await caixas(), d = dados({ itens: [{ codigo: 'S1', quantidade: 2, preco: 7.9 }, { codigo: 'P-00000052', quantidade: 1, preco: 7.9 }] });
  const { pedido } = await criar(d);
  assert.deepEqual(pedido.itens, [{ nome: 'Copo', preco: 7.9, quantidade: 2 }, { nome: 'Prato', preco: 7.9, quantidade: 1 }]);
  assert.deepEqual([pedido.total, pedido.status, pedido.historico.length], [23.7, 'novo', 1]);
  assert.deepEqual((await linha(d.token)).itens.map(i => [i.product_id, i.ean]), [[id(51), '789'], [id(52), null]]);
  await db.exec(`UPDATE products SET name = 'Copo novo' WHERE id = '${id(51)}'; UPDATE product_company_stock SET price = 9 WHERE product_id = '${id(51)}'`);
  assert.deepEqual((await ver(d.token))[0].itens[0], { nome: 'Copo', preco: 7.9, quantidade: 2 });
  await db.exec(`UPDATE products SET name = 'Copo' WHERE id = '${id(51)}'; UPDATE product_company_stock SET price = 7.9 WHERE product_id = '${id(51)}'`);
  assert.deepEqual(await caixas(), antes);
});
await teste('em promoção cobra o promocional e recusa o preço normal', async () => {
  const promo = v => db.query('UPDATE cardapio_produtos SET preco_promocional = $1 WHERE product_id = $2', [v, id(51)]);
  await promo(5.5);
  assert.equal((await criar(dados())).erro, 'mudou');
  const { pedido } = await criar(dados({ itens: [{ codigo: 'S1', quantidade: 2, preco: 5.5 }] }));
  assert.deepEqual([pedido.total, pedido.itens[0].preco], [11, 5.5]);
  await promo(null);
});
await teste('repetir o envio não duplica', async () => {
  const d = dados(), a = await criar(d), b = await criar(d);
  assert.equal(a.pedido.numero, b.pedido.numero);
  assert.equal(b.pedido.historico.length, 1);
});
await teste('preço adulterado, quantidade a mais, produto oculto ou inexistente: não salva e devolve a lista atual', async () => {
  for (const i of [{ preco: 0.01 }, { quantidade: 7 }, { codigo: 'S3' }, { codigo: 'nada' }]) {
    const d = dados({ itens: [{ codigo: 'P-00000052', quantidade: 1, preco: 7.9 }, { codigo: 'S1', quantidade: 1, preco: 7.9, ...i }] });
    const r = await criar(d);
    assert.deepEqual([r.erro, r.produtos.length, await linha(d.token)], ['mudou', 2, undefined]);
  }
});
await teste('pedido aberto reserva: o segundo cliente só leva o que sobrou', async () => {
  const saldo = async q => db.query('UPDATE box_contents SET quantity = $1 WHERE product_id = $2', [q, id(51)]);
  const disp = async () => (await como('service_role', null, 'SELECT cardapio_publico($1, 2, 10) r', [LOJA]))[0].r.find(p => p.codigo === 'S1')?.disponivel;
  const quer = quantidade => dados({ itens: [{ codigo: 'S1', quantidade, preco: 7.9 }] });
  await saldo(15);
  assert.equal(await disp(), 10);
  const a = quer(10);
  assert.ok((await criar(a)).pedido);
  assert.equal(await disp(), 3); // 15 - 10 - margem 2
  const r = await criar(quer(10));
  assert.deepEqual([r.erro, r.produtos.find(p => p.codigo === 'S1').disponivel], ['mudou', 3]);
  assert.ok((await criar(a)).pedido, 'repetir o envio do mesmo pedido continua valendo');
  const b = quer(3);
  assert.ok((await criar(b)).pedido);
  assert.equal(await disp(), undefined);
  const tela = async () => (await como('authenticated', CAIXA, 'SELECT cardapio_lista($1) r', [LOJA]))[0].r.find(p => p.id === id(51));
  assert.deepEqual([(await tela()).quantidade, (await tela()).reservado], [15, 13]);
  for (const s of ['confirmado', 'separacao', 'pronto']) { await mudar(CAIXA, a.token, (await linha(a.token)).status, s); assert.equal(await disp(), undefined); }
  await cancelar(b.token);
  assert.equal(await disp(), 3);
  await saldo(5); await mudar(CAIXA, a.token, 'pronto', 'concluido'); // baixa de 10 nas caixas
  assert.equal(await disp(), 3);
  await saldo(8);
  await assert.rejects(como('anon', null, `SELECT * FROM pedidos_reservado('${LOJA}')`), /permission denied/);
});
await teste('mínimo só para entrega', async () => {
  const casa = { tipo: 'casa', rua: 'R', bairro: 'B' };
  assert.equal((await criar(dados(casa))).erro, 'minimo');
  assert.ok((await criar(dados({ ...casa, itens: [{ codigo: 'S1', quantidade: 3, preco: 7.9 }] }))).pedido);
});
await teste('o link não mostra dados pessoais nem pedido de outra loja', async () => {
  const d = dados({ nome: 'Fulana', observacao: 'portão azul' });
  await criar(d);
  const [p] = await ver(d.token);
  assert.deepEqual(Object.keys(p).sort(), ['criado_em', 'historico', 'itens', 'motivo', 'numero', 'status', 'tipo', 'token', 'total']);
  assert.doesNotMatch(JSON.stringify(p), /Fulana|portão|product_id|S1/);
  assert.deepEqual([await ver(token(9999)), await ver(d.token, OUTRA)], [[], []]);
});
await teste('funcionário muda o status e fica registrado quem foi', async () => {
  const d = dados(); await criar(d);
  await mudar(CAIXA, d.token, 'novo', 'confirmado');
  await assert.rejects(mudar(ADMIN, d.token, 'novo', 'separacao'), /outra pessoa/);
  await mudar(GERENTE, d.token, 'confirmado', 'pronto');
  await mudar(SEMREG, d.token, 'pronto', 'concluido');
  const { rows } = await db.query('SELECT status, por FROM pedido_eventos WHERE pedido_id = $1 ORDER BY id', [(await linha(d.token)).id]);
  assert.deepEqual(rows.map(r => [r.status, r.por]), [['novo', 'Cliente'], ['confirmado', 'Carla Caixa'], ['pronto', 'ger@x'], ['concluido', 'Administrador']]);
  await assert.rejects(mudar(CAIXA, d.token, 'concluido', 'confirmado'), /reabrir/);
  await mudar(GERENTE, d.token, 'concluido', 'confirmado');
  for (const [para, erro] of [['entrega', /tipo de pedido/], ['novo', /inválido/], ['xyz', /inválido/]]) await assert.rejects(mudar(ADMIN, d.token, 'confirmado', para), erro);
});
await teste('cancelar: só admin e gerente, com motivo; cliente só enquanto novo', async () => {
  const a = dados(), b = dados(); await criar(a); await criar(b);
  await assert.rejects(mudar(CAIXA, a.token, 'novo', 'cancelado', 'x'), /administrador ou gerente/);
  await assert.rejects(mudar(GERENTE, a.token, 'novo', 'cancelado', ' '), /motivo/);
  await mudar(CAIXA, a.token, 'novo', 'confirmado');
  const nao = await cancelar(a.token);
  assert.deepEqual([nao.cancelado, nao.pedido.status], [false, 'confirmado']);
  await mudar(GERENTE, a.token, 'confirmado', 'cancelado', 'Sem estoque');
  assert.equal((await ver(a.token))[0].motivo, 'Sem estoque');
  assert.equal((await cancelar(b.token)).cancelado, true);
  assert.equal((await linha(b.token)).status, 'cancelado');
});
await teste('acesso: anon e inativo nada; funcionário lê, não grava direto nem vê o código do cliente', async () => {
  const d = dados(); await criar(d);
  for (const sql of ['SELECT id FROM pedidos', 'SELECT * FROM pedido_eventos', `SELECT pedido_ver('${LOJA}', '{}')`, `SELECT pedido_mudar_status('${LOJA}','novo','confirmado')`])
    await assert.rejects(como('anon', null, sql), /permission denied/);
  assert.ok((await como('authenticated', CAIXA, 'SELECT id, telefone FROM pedidos')).length > 0);
  assert.equal((await como('authenticated', INATIVO, 'SELECT id FROM pedidos')).length, 0);
  assert.equal((await como('authenticated', INATIVO, 'SELECT id FROM pedido_eventos')).length, 0);
  await assert.rejects(mudar(INATIVO, d.token, 'novo', 'confirmado'), /Sem permissão/);
  for (const sql of ['SELECT token FROM pedidos', `UPDATE pedidos SET status = 'concluido'`, `SELECT pedido_ver('${LOJA}', '{}')`,
    `SELECT pedido_criar('${LOJA}', 2, 10, 20, '{}')`, `SELECT pedido_cancelar_cliente('${LOJA}', 'x')`])
    await assert.rejects(como('authenticated', ADMIN, sql), /permission denied/);
});
await teste('freio: 5 pedidos novos por telefone, 100 por hora na loja', async () => {
  await db.exec('UPDATE box_contents SET quantity = 9999');
  const telefone = '11999999999';
  for (let i = 0; i < 5; i++) assert.ok((await criar(dados({ telefone }))).pedido);
  assert.equal((await criar(dados({ telefone }))).erro, 'limite');
  const { rows: [{ c }] } = await db.query('SELECT count(*)::int c FROM pedidos');
  for (let i = c; i < 100; i++) assert.ok((await criar(dados())).pedido);
  assert.equal((await criar(dados())).erro, 'limite');
  await db.exec(`UPDATE pedidos SET created_at = created_at - INTERVAL '2 hours'`);
});
await teste('depois de 6 meses apaga os dados pessoais e mantém o pedido', async () => {
  const d = dados({ observacao: 'obs' }); await criar(d);
  await db.query(`UPDATE pedidos SET created_at = now() - INTERVAL '7 months' WHERE token = $1`, [d.token]);
  const recente = dados(); await criar(recente);
  const p = await linha(d.token);
  assert.deepEqual([p.telefone, p.rua, p.observacao, p.nome, Number(p.total), !!p.dados_apagados_em], [null, null, null, 'Ana', 15.8, true]);
  assert.equal((await linha(recente.token)).telefone, recente.telefone);
});
console.log(`\n${n} testes ok`);
await db.close();
