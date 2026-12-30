// Testes do SQL do cardápio, num Postgres local em memória (PGlite).
// Não acessa o Supabase. Rodar: node scripts/test-cardapio-sql.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const ler = p => readFileSync(new URL(`../supabase/${p}`, import.meta.url), 'utf8');
const db = new PGlite();
const id = n => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;

// Base parecida com a do Supabase: papéis, EXECUTE dado direto ao anon e schema storage.
await db.exec(`
  CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
  CREATE SCHEMA auth;
  CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT current_user::text $$;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('teste.uid', true), '')::uuid $$;
  GRANT USAGE ON SCHEMA auth TO anon, authenticated;
  CREATE TABLE hr_employees (id uuid PRIMARY KEY, nome text);
  CREATE TABLE usuarios (auth_user_id uuid, role text, ativo boolean, employee_id uuid, email text);
  CREATE SCHEMA storage;
  GRANT USAGE ON SCHEMA storage TO anon, authenticated;
  CREATE TABLE storage.buckets (id text PRIMARY KEY, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  CREATE TABLE storage.objects (id serial, bucket_id text, name text);
  ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
  GRANT ALL ON storage.objects TO anon, authenticated;
  GRANT USAGE ON SEQUENCE storage.objects_id_seq TO anon, authenticated;
  CREATE TABLE companies (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), nome_fantasia text, address text, created_at timestamptz);
  CREATE TABLE products (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), sku text, ean text, name text NOT NULL,
    image text, category text, composicao text, price numeric DEFAULT 0, brand text, subcategory text);
  CREATE TABLE product_company_stock (product_id uuid REFERENCES products(id), company_id uuid REFERENCES companies(id),
    price numeric(12,2) NOT NULL DEFAULT 0, cost_price numeric(12,2) NOT NULL DEFAULT 0, count int NOT NULL DEFAULT 0,
    price_received_date date, cost_received_date date, updated_at timestamptz DEFAULT now(), UNIQUE (product_id, company_id));
`);
await db.exec(ler('migrations/20260617_estoque.sql'));
await db.exec(ler('migrations/20260703_estoque_planta.sql'));
await db.exec(ler('migrations/20261128_estoque_por_loja.sql'));
await db.exec(ler('migrations/20261128_estoque_scan_code.sql'));
await db.exec(ler('migrations/20261202_estoque_movimentacoes.sql'));
await db.exec(ler('migrations/20261229_cardapio_publico.sql'));
// O que já existia antes de o cardápio passar a usar o cadastro (20261230).
await db.exec(`
  INSERT INTO companies VALUES ('${id(8)}','Antiga','','2026-02-01'), ('${id(9)}','Com importação','','2026-02-02');
  INSERT INTO products (id, sku, name) VALUES ('${id(81)}','A1','IGUAL'), ('${id(82)}','A2','CADASTRO');
  INSERT INTO cardapio_produtos (company_id, product_id, nome, caracteristicas, updated_at) VALUES
    ('${id(8)}','${id(81)}','IGUAL','["Velha"]','2026-01-01'), ('${id(9)}','${id(81)}','IGUAL','[" Azul ","","Lisa"]','2026-02-01'),
    ('${id(8)}','${id(82)}','Nome bonito','[]','2026-01-01');
  INSERT INTO cardapio_importacoes (company_id, total, itens) VALUES ('${id(9)}', 1, '[]');
`);
await db.exec(ler('migrations/20261230_cardapio_cadastro.sql'));
const migrado = async () => [
  (await db.query('SELECT caracteristicas c FROM products WHERE id = ANY($1) ORDER BY id', [[id(81), id(82)]])).rows.map(r => r.c),
  (await db.query('SELECT nome FROM cardapio_produtos ORDER BY company_id, product_id')).rows.map(r => r.nome)];
const primeira = await migrado();
await db.exec(ler('migrations/20261230_cardapio_cadastro.sql'));
assert.deepEqual([primeira, await migrado()], Array(2).fill([['Azul\nLisa', null], [null, 'Nome bonito', 'IGUAL']]));
await db.exec(`DELETE FROM companies WHERE id IN ('${id(8)}','${id(9)}'); DELETE FROM products`);
console.log('ok - migração: copia características, nome acompanha o cadastro, rodar de novo não muda nada');

for (let i = 0; i < 2; i++) for (const m of ['20261231_cardapio_subcategoria', '20270101_pedidos', '20270102_cardapio_fotos', '20270103_pedidos_reserva', '20270104_cardapio_promocional']) await db.exec(ler(`migrations/${m}.sql`));

const LOJA = id(1), OUTRA = id(2);
await db.query(`INSERT INTO companies VALUES ($1,'Padrão','',  '2025-01-01'), ($2,'Outra','', '2026-01-01')`, [LOJA, OUTRA]);
await db.exec(`INSERT INTO storage_boxes (id, code, company_id) VALUES
  ('${id(11)}','01','${LOJA}'), ('${id(12)}','02','${LOJA}'), ('${id(21)}','01','${OUTRA}'), ('${id(31)}','99',NULL)`);

let seq = 100;
async function produto(campos, caixas, precoOutra) {
  const p = { id: `${(++seq).toString(16).padStart(8, '0')}-0000-0000-0000-000000000000`, sku: `S${seq}`, name: `Prod ${seq}`, image: null, category: 'Cozinha', composicao: null, price: 5, brand: 'MARCA-X', ...campos };
  await db.query(`INSERT INTO products (id,sku,name,image,category,composicao,price,brand) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [p.id, p.sku, p.name, p.image, p.category, p.composicao, p.price, p.brand]);
  if (campos.publicar !== null) for (const loja of [LOJA, OUTRA])
    await db.query(`INSERT INTO cardapio_produtos VALUES ($1,$2,$3,$4,$5)`, [loja, p.id, p.name, p.category, campos.publicar ?? true]);
  for (const [caixa, qtd] of Object.entries(caixas))
    await db.query(`INSERT INTO box_contents (box_id,product_id,quantity) VALUES ($1,$2,$3)`, [id(caixa), p.id, qtd]);
  if (precoOutra !== undefined)
    await db.query(`INSERT INTO product_company_stock (product_id, company_id, price, cost_price, count) VALUES ($1,$2,$3,1.23,40)`, [p.id, OUTRA, precoOutra]);
  return p;
}
const cardapio = async (loja = LOJA, ...cfg) =>
  (await db.query(`SELECT cardapio_publico(${['$1', '$2', '$3'].slice(0, 1 + cfg.length).join(',')}) AS r`, [loja, ...cfg])).rows[0].r;
const achar = (lista, p) => lista.find(i => i.nome === p.name);
const falha = async sql => { try { await db.exec(sql); return null; } catch (e) { return e.message; } };
const como = async (papel, sql) => {
  await db.exec(`SET ROLE ${papel}`);
  try { return await falha(sql); } finally { await db.exec('RESET ROLE'); }
};
let n = 0;
const teste = async (nome, fn) => { await fn(); n++; console.log(`ok - ${nome}`); };

await teste('produto em várias caixas: soma tudo e aparece uma vez', async () => {
  const p = await produto({}, { 11: 3, 12: 4 });
  const lista = await cardapio();
  assert.equal(lista.filter(i => i.nome === p.name).length, 1);
  assert.equal(achar(lista, p).disponivel, 5);
});
await teste('caixa de outra loja ou sem loja não conta', async () => {
  const so = await produto({}, { 21: 50, 31: 50 }, 7);
  const misto = await produto({}, { 11: 5, 21: 50, 31: 50 }, 7);
  const lista = await cardapio();
  assert.equal(achar(lista, so), undefined);
  assert.equal(achar(lista, misto).disponivel, 3);
});
await teste('produto sem preço fica fora; preço vem da loja certa', async () => {
  const zero = await produto({ price: 0 }, { 11: 9 });
  const nulo = await produto({ price: null }, { 11: 9 });
  const dois = await produto({ price: 5 }, { 11: 9, 21: 9 }, 8.5);
  const semNaOutra = await produto({ price: 5 }, { 21: 9 });
  const [a, b] = [await cardapio(), await cardapio(OUTRA)];
  assert.equal(achar(a, zero), undefined);
  assert.equal(achar(a, nulo), undefined);
  assert.equal(achar(a, dois).preco, 5);
  assert.equal(achar(b, dois).preco, 8.5);
  assert.equal(achar(b, semNaOutra), undefined);
});
await teste('preço promocional: por loja, só quando menor que o normal', async () => {
  const p = await produto({ price: 12 }, { 11: 9, 21: 9 }, 10);
  const mudar = (v, loja = LOJA) => db.query('UPDATE cardapio_produtos SET preco_promocional = $1 WHERE product_id = $2 AND company_id = $3', [v, p.id, loja]);
  const ver = async loja => { const i = achar(await cardapio(loja), p); return [i.preco, i.preco_de]; };
  assert.deepEqual(await ver(), [12, null]);
  await mudar(9.9);
  assert.deepEqual([await ver(), await ver(OUTRA)], [[9.9, 12], [10, null]]);
  const naTela = (await db.query('SELECT cardapio_lista($1) r', [LOJA])).rows[0].r.find(i => i.id === p.id);
  assert.deepEqual([naTela.preco, naTela.preco_promocional], [12, 9.9]);
  for (const v of [12, 15]) { await mudar(v); assert.deepEqual(await ver(), [12, null]); }
  await assert.rejects(mudar(0), /check/);
  await mudar(null);
  assert.deepEqual(await ver(), [12, null]);
});
await teste('SKU repetido ou vazio vira código próprio e único', async () => {
  const a = await produto({ sku: 'DUP' }, { 11: 9 });
  const b = await produto({ sku: ' DUP ' }, { 11: 9 });
  const v = await produto({ sku: '' }, { 11: 9 });
  const nulo = await produto({ sku: null }, { 11: 9 });
  const ok = await produto({ sku: 'UNICO' }, { 11: 9 });
  const lista = await cardapio();
  for (const p of [a, b, v, nulo]) assert.equal(achar(lista, p).codigo, `P-${p.id.slice(0, 8)}`);
  assert.equal(achar(lista, ok).codigo, 'UNICO');
  assert.equal(new Set(lista.map(i => i.codigo)).size, lista.length);
});
await teste('margem de segurança e teto', async () => {
  const p = {};
  for (const q of [1, 2, 3, 12, 13, 500]) p[q] = await produto({}, { 11: q });
  const lista = await cardapio();
  const disp = q => achar(lista, p[q])?.disponivel;
  assert.deepEqual([1, 2, 3, 12, 13, 500].map(disp), [undefined, undefined, 1, 10, 10, 10]);
  const outra = await cardapio(LOJA, 0, 4);
  assert.deepEqual([1, 3, 500].map(q => achar(outra, p[q])?.disponivel), [1, 3, 4]);
});
await teste('só os campos previstos, foto só https e categoria padrão', async () => {
  const https = await produto({ image: ' https://x.test/a.png ', composicao: 'Vidro' }, { 11: 9 });
  const http = await produto({ image: 'http://x.test/a.png', category: null }, { 11: 9 });
  const local = await produto({ image: '/icons/a.png' }, { 11: 9 });
  const lista = await cardapio();
  for (const i of lista) assert.deepEqual(Object.keys(i).sort(), ['caracteristicas', 'categoria', 'codigo', 'detalhe', 'disponivel', 'especificacoes', 'foto', 'fotos', 'marca', 'nome', 'preco', 'preco_de', 'subcategoria']);
  assert.equal(achar(lista, https).foto, 'https://x.test/a.png');
  assert.equal(achar(lista, https).detalhe, 'Vidro');
  assert.equal(achar(lista, http).foto, null);
  assert.equal(achar(lista, http).categoria, 'Geral');
  assert.equal(achar(lista, local).foto, null);
  assert.equal(achar(lista, https).marca, 'MARCA-X');
});
await teste('mais de 1000 produtos e loja inexistente', async () => {
  await db.exec(`BEGIN;
    INSERT INTO products (sku, name, price) SELECT 'M' || g, 'Massa ' || g, 1 FROM generate_series(1, 1500) g;
    INSERT INTO box_contents (box_id, product_id, quantity) SELECT '${id(11)}', id, 9 FROM products WHERE name LIKE 'Massa %';
    INSERT INTO cardapio_produtos SELECT '${LOJA}', id, name, NULL, true FROM products WHERE name LIKE 'Massa %';`);
  assert.ok((await cardapio()).length > 1500);
  await db.exec('ROLLBACK');
  assert.deepEqual(await cardapio(id(999)), []);
});
await teste('cardapio_publico só para service_role', async () => {
  const sql = `SELECT cardapio_publico('${LOJA}')`;
  assert.match(await como('anon', sql), /permission denied/);
  assert.match(await como('authenticated', sql), /permission denied/);
  assert.equal(await como('service_role', sql), null);
});
await teste('diagnósticos rodam em transação somente leitura', async () => {
  for (const f of ['2_lojas', '3_cadastro_resumo', '4_cadastro_lista']) {
    await db.exec('BEGIN READ ONLY');
    const { rows } = await db.query(ler(`diagnosticos/${f}.sql`));
    await db.exec('ROLLBACK');
    assert.ok(rows.length > 0, f);
    if (f === '2_lojas') assert.equal(rows.length, 3);
    if (f === '3_cadastro_resumo') {
      const l = rows.find(r => r.loja === 'Padrão');
      assert.deepEqual([l.sem_preco, l.sem_sku, l.sku_repetido, l.foto_sem_https].map(Number), [2, 2, 2, 2]);
    }
  }
});
await teste('possíveis duplicados: EAN primeiro, depois nome, sem gravar nada', async () => {
  await db.exec(`ALTER TABLE products ADD location text;
    CREATE TABLE product_ean_codes (product_id uuid REFERENCES products(id), ean text);`);
  const sql = ler('diagnosticos/5_possiveis_duplicados.sql').replace('6c3c13bf-c99c-47fe-8da0-e94c855dc0c7', OUTRA);
  const comEan = async (p, ean) => { await db.query('UPDATE products SET ean = $2 WHERE id = $1', [p.id, ean]); return p; };
  const a = await comEan(await produto({ name: 'Copo A', price: 0 }, { 21: 4 }), '0789100');
  await db.query(`UPDATE products SET location = 'Não atribuído', brand = 'Geral', category = 'Geral' WHERE id = $1`, [a.id]);
  const aDup = await comEan(await produto({ name: 'Outro nome' }, {}, 7.5), '789100');
  await produto({ name: 'COPO  a' }, {});
  const extra = await comEan(await produto({ name: 'Jarra' }, { 21: 1 }), '555');
  const extraDup = await produto({ name: 'Jarra grande' }, {});
  await db.query('INSERT INTO product_ean_codes VALUES ($1, $2)', [extraDup.id, '555']);
  const b = await comEan(await produto({ name: ' Pão de  Açúcar' }, { 21: 2 }), '111');
  const b1 = await comEan(await produto({ name: 'PAO DE ACUCAR' }, { 11: 9 }), '222');
  const b2 = await comEan(await produto({ name: 'pãodeaçucar' }, { 21: 6 }), 'SEM GTIN');
  const c = await produto({ name: 'Sozinho' }, { 21: 3 });
  const fora = await produto({ name: 'Só na outra loja' }, { 11: 3 });

  await db.exec('BEGIN READ ONLY');
  const { rows } = await db.query(sql);
  await db.exec('ROLLBACK');
  const de = p => rows.filter(r => r.id === p.id);
  assert.deepEqual(de(a).map(r => [r.dup_id, r.achado_por, Number(r.candidatos), r.criado_pela_caixa, Number(r.dup_preco_loja), Number(r.quantidade_total)]),
    [[aDup.id, 'EAN igual', 1, 'provável', 7.5, 4]]);
  assert.deepEqual(de(extra).map(r => [r.dup_id, r.achado_por]), [[extraDup.id, 'EAN igual']]);
  const rb = Object.fromEntries(de(b).map(r => [r.dup_id, r]));
  assert.deepEqual(Object.keys(rb).sort(), [b1.id, b2.id].sort());
  assert.match(rb[b1.id].achado_por, /EAN diferente/);
  assert.equal(rb[b2.id].achado_por, 'nome igual');
  assert.equal(rb[b1.id].alerta, 'MAIS DE UM');
  assert.equal(rb[b1.id].dup_quantidade_em_caixas, null);
  assert.equal(Number(rb[b2.id].dup_quantidade_em_caixas), 6);
  assert.deepEqual(de(c).map(r => [r.dup_id, r.achado_por, Number(r.candidatos)]), [[null, 'nenhum candidato', 0]]);
  assert.equal(de(fora).length, 0);
});
// ── Tabela do cardápio, importação e desfazer ──
const ADMIN = id(901), CAIXA = id(902), INATIVO = id(903);
await db.query(`INSERT INTO usuarios VALUES ($1,'admin',true), ($2,'caixa',true), ($3,'admin',false)`, [ADMIN, CAIXA, INATIVO]);
/** Roda como usuário logado; devolve o valor da primeira coluna ou lança o erro do banco. */
async function logado(uid, sql, params = []) {
  await db.exec(`SET teste.uid = '${uid}'; SET ROLE authenticated`);
  try { return Object.values((await db.query(sql, params)).rows[0] ?? {})[0]; } finally { await db.exec('RESET ROLE; RESET teste.uid'); }
}
const importar = (itens, assinatura = null, { loja = OUTRA, uid = ADMIN } = {}) =>
  logado(uid, 'SELECT cardapio_importar($1, $2, $3, $4)', [loja, JSON.stringify(itens), 'teste.xlsx', assinatura]);
const desfazer = (imp, confirmar = true) => logado(ADMIN, 'SELECT cardapio_desfazer_importacao($1, $2)', [imp, confirmar]);
const linha = (p, campos) => ({ linha: 2, id: p.id, nome: p.name, categoria: 'Nova', publicar: true, preco: 9.9, ...campos });
/** Tudo o que a importação poderia tocar, para comparar antes e depois. */
const foto = async (...ps) => {
  const ids = ps.map(p => p.id);
  const q = async sql => (await db.query(sql, [ids])).rows;
  return {
    produtos: await q('SELECT id, name, category, price FROM products WHERE id = ANY($1) ORDER BY id'),
    estoque: await q('SELECT product_id, company_id, price, cost_price, count FROM product_company_stock WHERE product_id = ANY($1) ORDER BY 1, 2'),
    cardapio: await q('SELECT product_id, company_id, nome, categoria, publicar FROM cardapio_produtos WHERE product_id = ANY($1) ORDER BY 1, 2'),
    caixas: await q('SELECT box_id, product_id, quantity FROM box_contents WHERE product_id = ANY($1) ORDER BY 1, 2'),
  };
};

await teste('só aparece com publicar = sim; nome é sempre o do cadastro', async () => {
  const nao = await produto({ publicar: false }, { 11: 9 });
  const sem = await produto({ publicar: null }, { 11: 9 });
  const sim = await produto({ name: 'NOME DO CADASTRO' }, { 11: 9 });
  await db.query(`UPDATE cardapio_produtos SET nome = 'Nome bonito', categoria = NULL WHERE product_id = $1 AND company_id = $2`, [sim.id, LOJA]);
  const lista = await cardapio();
  assert.equal(achar(lista, nao), undefined);
  assert.equal(achar(lista, sem), undefined);
  assert.equal(achar(lista, sim).codigo, sim.sku);
  await db.query('UPDATE cardapio_produtos SET nome = NULL WHERE product_id = $1', [sim.id]);
  assert.equal(achar(await cardapio(), sim).codigo, sim.sku);
  await db.query(`INSERT INTO cardapio_produtos (company_id, product_id, nome) VALUES ($1, $2, 'x')`, [LOJA, sem.id]);
  assert.equal((await db.query('SELECT publicar FROM cardapio_produtos WHERE product_id = $1', [sem.id])).rows[0].publicar, false);
});
await teste('categoria e marca do cadastro; a da planilha só cobre produto sem categoria', async () => {
  const com = await produto({ category: 'Copos' }, { 11: 9 });
  const geral = await produto({ category: 'Geral', brand: 'Geral' }, { 11: 9 });
  const sem = await produto({ category: ' ', brand: null }, { 11: 9 });
  await db.query(`UPDATE cardapio_produtos SET categoria = 'Planilha' WHERE product_id = ANY($1)`, [[com.id, geral.id]]);
  await db.query('UPDATE cardapio_produtos SET categoria = NULL WHERE product_id = $1', [sem.id]);
  const lista = await cardapio(), ver = p => [achar(lista, p).categoria, achar(lista, p).marca];
  assert.deepEqual([com, geral, sem].map(ver), [['Copos', 'MARCA-X'], ['Planilha', null], ['Geral', null]]);
  const tela = (await db.query('SELECT cardapio_lista($1) l', [LOJA])).rows[0].l;
  assert.deepEqual([com, geral, sem].map(p => { const i = tela.find(x => x.id === p.id); return [i.categoria, i.marca]; }),
    [['Copos', 'MARCA-X'], ['Planilha', null], [null, null]]);
});
await teste('fotos: principal primeiro, só https, sem repetir', async () => {
  const casos = [[null, null, []], ['https://a/1', null, ['https://a/1']], ['https://a/1', ' https://a/2 \r\n\nhttp://a/3\nhttps://a/1\nhttps://a/4', ['https://a/1', 'https://a/2', 'https://a/4']], ['', 'https://a/5', ['https://a/5']]];
  const ps = [];
  for (const [image, fotos] of casos) {
    const p = await produto({}, { 11: 9 });
    await db.query('UPDATE products SET image = $2, fotos = $3 WHERE id = $1', [p.id, image, fotos]);
    ps.push(p);
  }
  const lista = await cardapio();
  assert.deepEqual(ps.map(p => achar(lista, p).fotos), casos.map(c => c[2]));
});

await teste('subcategoria do cadastro; vazia, "Geral" ou igual à categoria não conta', async () => {
  const casos = [['Copos', ' Vidro ', 'Vidro'], ['Copos', 'Geral', null], ['Copos', ' ', null], ['Copos', null, null], ['Copos', 'COPOS', null], [null, 'Vidro', 'Vidro']];
  const ps = [];
  for (const [category, sub] of casos) {
    const p = await produto({ category }, { 11: 9 });
    await db.query('UPDATE products SET subcategory = $2 WHERE id = $1', [p.id, sub]);
    ps.push(p);
  }
  const lista = await cardapio(), tela = (await db.query('SELECT cardapio_lista($1) l', [LOJA])).rows[0].l;
  assert.deepEqual(ps.map(p => achar(lista, p).subcategoria), casos.map(c => c[2]));
  assert.deepEqual(ps.map(p => tela.find(i => i.id === p.id).subcategoria), casos.map(c => c[2]));
});
await teste('características do cadastro; especificações só da loja, sem vazios nem chaves extras', async () => {
  const p = await produto({}, { 11: 9, 21: 9 }, 5);
  await db.query(`UPDATE cardapio_produtos SET especificacoes = '[{"nome":"Material","valor":"Vidro","interno":"x"},{"nome":"Cor","valor":" "},7]' WHERE product_id = $1 AND company_id = $2`, [p.id, LOJA]);
  await db.query('UPDATE products SET caracteristicas = $2 WHERE id = $1', [p.id, ' Azul \r\n\n Lisa']);
  const i = achar(await cardapio(), p);
  assert.deepEqual([i.caracteristicas, i.especificacoes], [['Azul', 'Lisa'], [{ nome: 'Material', valor: 'Vidro' }]]);
  assert.deepEqual((await cardapio(OUTRA)).find(x => x.codigo === p.sku).especificacoes, []);
  await assert.rejects(db.query(`UPDATE cardapio_produtos SET especificacoes = '{}' WHERE product_id = $1`, [p.id]), /check/);
});
await teste('desfazer importação não apaga item detalhado depois', async () => {
  const p = await produto({ publicar: null }, { 21: 9 }, 5);
  const itens = [linha(p)];
  const { importacao } = await importar(itens, (await importar(itens)).assinatura);
  await db.query(`UPDATE cardapio_produtos SET caracteristicas = '["Azul"]' WHERE product_id = $1`, [p.id]);
  assert.deepEqual((await desfazer(importacao)).mantidos.map(m => m.motivo), ['dados do cardápio alterados depois']);
  assert.deepEqual((await foto(p)).cardapio.length, 1);
});
await teste('acesso: anon nada; só admin ativo (ou sem registro) altera', async () => {
  const p = await produto({}, { 21: 9 }, 5);
  for (const sql of ['SELECT * FROM cardapio_produtos', 'SELECT * FROM cardapio_importacoes', `SELECT cardapio_lista('${LOJA}')`,
    `SELECT cardapio_importar('${LOJA}', '[]')`, `SELECT cardapio_desfazer_importacao('${LOJA}', true)`])
    assert.match(await como('anon', sql), /permission denied/);
  const marcar = uid => logado(uid, 'UPDATE cardapio_produtos SET publicar = true WHERE product_id = $1 AND company_id = $2 RETURNING nome', [p.id, OUTRA]);
  assert.equal(await marcar(ADMIN), p.name);
  assert.equal(await marcar(id(999)), p.name);
  assert.equal(await marcar(CAIXA), undefined);
  assert.equal(await marcar(INATIVO), undefined);
  for (const uid of [CAIXA, INATIVO]) await assert.rejects(importar([linha(p)], null, { uid }), /administradores/);
  await assert.rejects(logado(ADMIN, 'DELETE FROM cardapio_importacoes'), /permission denied/);
  const l = await logado(CAIXA, 'SELECT cardapio_lista($1)', [OUTRA]);
  assert.deepEqual([l.find(i => i.id === p.id).preco, l.find(i => i.id === p.id).quantidade], [5, 9]);
});
await teste('importação: prévia não grava; confirmar muda só o previsto; desfazer volta tudo', async () => {
  const com = await produto({ price: 3 }, { 21: 9 }, 7.5);
  const semRegistro = await produto({ price: 3, publicar: null }, { 21: 9 });
  const naoPublica = await produto({ price: 3, publicar: null }, { 21: 9 }, 4);
  const todos = [com, semRegistro, naoPublica];
  const antes = await foto(...todos);
  const itens = [linha(com, { linha: 2, nome: ' Copo ', preco: 8 }), linha(semRegistro, { linha: 3 }), linha(naoPublica, { linha: 4, publicar: false, preco: null })];
  const previa = await importar(itens);
  assert.deepEqual(await foto(...todos), antes);
  assert.equal(previa.padrao, false);
  assert.deepEqual(previa.itens.map(i => [i.antes.preco, i.depois.preco]), [[7.5, 8], [null, 9.9], [4, 4]]);

  const { importacao, total } = await importar(itens, previa.assinatura);
  assert.equal(total, 3);
  const depois = await foto(...todos);
  assert.deepEqual(depois.produtos, antes.produtos, 'cadastro geral não muda');
  assert.deepEqual(depois.caixas, antes.caixas);
  assert.deepEqual(depois.cardapio.filter(c => c.company_id === LOJA), antes.cardapio.filter(c => c.company_id === LOJA));
  const e = p => depois.estoque.filter(x => x.product_id === p.id).map(x => [x.company_id, Number(x.price), Number(x.cost_price), x.count]);
  assert.deepEqual(e(com), [[OUTRA, 8, 1.23, 40]]);
  assert.deepEqual(e(semRegistro), [[OUTRA, 9.9, 0, 0]]);
  assert.deepEqual(e(naoPublica), [[OUTRA, 4, 1.23, 40]]);
  const publico = await cardapio(OUTRA);
  assert.deepEqual(publico.filter(i => [com.sku, semRegistro.sku, naoPublica.sku].includes(i.codigo)).map(i => [i.nome, i.categoria, i.preco]),
    [[com.name, 'Cozinha', 8], [semRegistro.name, 'Cozinha', 9.9]]);

  const de_novo = await importar(itens);
  assert.ok(de_novo.itens.every(i => !i.mudou));
  assert.equal((await importar(itens, de_novo.assinatura)).total, 0);

  assert.deepEqual(await desfazer(importacao, false), { cardapio: 3, precos: 2, mantidos: [] });
  assert.deepEqual(await foto(...todos), depois);
  await desfazer(importacao);
  assert.deepEqual(await foto(...todos), antes);
  await assert.rejects(desfazer(importacao), /já foi desfeita/);
});
await teste('importação recusa a planilha inteira se houver erro', async () => {
  const p = await produto({}, { 21: 9 }, 5), q = await produto({}, { 21: 9 }, 5);
  const antes = await foto(p, q);
  const erro = async (...itens) => (await importar(itens)).erros.map(e => e.mensagem);
  assert.deepEqual(await erro(linha(p), linha({ id: id(12345), name: 'x' })), ['id desconhecido']);
  assert.deepEqual(await erro(linha({ id: 'abc', name: 'x' })), ['id desconhecido']);
  for (const preco of [0, -1, 100000, 1.999]) assert.deepEqual(await erro(linha(p, { preco })), ['preço inválido']);
  assert.deepEqual(await erro(linha(p, { preco: null })), ['publicar = sim, mas sem preço']);
  assert.deepEqual(await erro(linha(p, { nome: ' ' })), ['sem nome']);
  assert.deepEqual(await erro(linha(p), linha(p)), ['id repetido na planilha', 'id repetido na planilha']);
  await assert.rejects(importar([linha(p), linha(q, { preco: -1 })], 'x'), /nada foi gravado/);
  assert.deepEqual(await foto(p, q), antes);
});
await teste('se algo mudou depois da prévia, não grava; desfazer preserva edição posterior', async () => {
  const p = await produto({}, { 21: 9 }, 5), q = await produto({ publicar: null }, { 21: 9 });
  const itens = [linha(p), linha(q, { linha: 3 })];
  const velha = await importar(itens);
  await db.query('UPDATE product_company_stock SET price = 6 WHERE product_id = $1', [p.id]);
  await assert.rejects(importar(itens, velha.assinatura), /mudaram depois da prévia/);
  const { importacao } = await importar(itens, (await importar(itens)).assinatura);
  const segunda = await importar([linha(p, { nome: 'Outro' })], (await importar([linha(p, { nome: 'Outro' })])).assinatura);
  await assert.rejects(desfazer(importacao), /mais recente/);
  await desfazer(segunda.importacao);
  // Depois da importação: preço de p editado à mão, e q recebeu estoque por uma nota.
  await db.query('UPDATE product_company_stock SET price = 11 WHERE product_id = $1', [p.id]);
  await db.query('UPDATE product_company_stock SET count = 12, cost_price = 2 WHERE product_id = $1', [q.id]);
  const r = await desfazer(importacao);
  assert.deepEqual(r.mantidos.map(m => [m.id, m.motivo]), [[p.id, 'preço alterado depois']]);
  const f = await foto(p, q);
  assert.deepEqual(f.estoque.map(x => [Number(x.price), Number(x.cost_price), x.count]), [[11, 1.23, 40], [0, 2, 12]]);
});
await teste('loja padrão: o preço geral acompanha e o desfazer restaura os dois', async () => {
  const p = await produto({ price: 3 }, { 11: 9, 21: 9 }, 7);
  const antes = await foto(p);
  const op = { loja: LOJA }, itens = [linha(p, { preco: 4 })];
  const previa = await importar(itens, null, op);
  assert.equal(previa.padrao, true);
  assert.deepEqual([previa.itens[0].antes.preco, previa.itens[0].depois.preco], [3, 4]);
  const { importacao } = await importar(itens, previa.assinatura, op);
  const f = await foto(p);
  assert.equal(Number(f.produtos[0].price), 4);
  assert.deepEqual(f.estoque.map(x => [x.company_id, Number(x.price)]), [[LOJA, 4], [OUTRA, 7]]);
  await desfazer(importacao);
  assert.deepEqual(await foto(p), antes);
});
console.log(`\n${n} testes ok`);
await db.close();
