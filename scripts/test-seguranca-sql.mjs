// Testa a correção do papel anon (e o SQL para desfazer) num Postgres local em memória (PGlite).
// Não acessa o Supabase. Rodar: node scripts/test-seguranca-sql.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const ler = p => readFileSync(new URL(`../supabase/${p}`, import.meta.url), 'utf8');
const db = new PGlite();
const id = n => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;

// Base parecida com a do Supabase: o anon recebe permissões diretas em tabelas e funções.
await db.exec(`
  CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
  CREATE SCHEMA auth;
  CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT current_user::text $$;
  CREATE SCHEMA storage;
  GRANT USAGE ON SCHEMA auth, storage TO anon, authenticated;
  CREATE TABLE storage.buckets (id text PRIMARY KEY, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  CREATE TABLE storage.objects (id serial, bucket_id text, name text);
  ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
  GRANT ALL ON storage.objects TO anon, authenticated;
  GRANT USAGE ON SEQUENCE storage.objects_id_seq TO anon, authenticated;
  CREATE TABLE companies (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), nome_fantasia text, created_at timestamptz);
  CREATE TABLE products (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), sku text, ean text, name text NOT NULL, price numeric);
  CREATE TABLE usuarios (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email text);
  CREATE TABLE finance_transactions (id serial, parcelamento_id uuid, numero_parcela int);
  CREATE TABLE sem_rls (x int);
`);
await db.exec(ler('review_notes.sql'));
await db.exec(`ALTER TABLE review_notes ADD status text, ADD approved boolean, ADD company_id uuid, ADD supplier_id uuid,
  ADD supplier_name text, ADD note_number text, ADD received_date date, ADD order_date date, ADD distribution_status text,
  ADD original_nfe_xml text, ADD locked_by_id uuid, ADD locked_by_name text, ADD locked_at timestamptz`);
for (const f of ['migrations/20260617_estoque.sql', 'migrations/20260703_estoque_planta.sql', 'migrations/20261128_estoque_por_loja.sql',
  'migrations/20261128_estoque_scan_code.sql', 'migrations/20261202_estoque_movimentacoes.sql',
  'add_review_notes_collab.sql', 'add_codigo_movimentacao.sql', 'enforce_rls_authenticated.sql', 'storage_finance_images.sql']) {
  await db.exec(ler(f)).catch(e => { throw new Error(`${f}: ${e.message}`); });
}
// Situações possíveis em produção: tabela sem RLS, política aberta e bucket com política para anon.
await db.exec(`
  ALTER TABLE sem_rls DISABLE ROW LEVEL SECURITY;
  CREATE POLICY "aberta" ON products FOR ALL USING (true) WITH CHECK (true);
  CREATE POLICY "fotos envio" ON storage.objects FOR INSERT TO anon, authenticated WITH CHECK (bucket_id = 'hr-employees-images');
  INSERT INTO companies VALUES ('${id(1)}', 'Loja', now());
  INSERT INTO storage_boxes (id, code, company_id) VALUES ('${id(11)}', '01', '${id(1)}');
  INSERT INTO products (id, name, price) VALUES ('${id(21)}', 'Copo', 5);
  INSERT INTO box_contents (box_id, product_id, quantity) VALUES ('${id(11)}', '${id(21)}', 50);
  INSERT INTO usuarios (email) VALUES ('a@teste.local');
  INSERT INTO storage.objects (bucket_id, name) VALUES ('finance-images', 'conta.png');
`);

/** Roda como o papel; devolve as linhas ou a mensagem de erro. */
async function como(papel, sql) {
  await db.exec(`SET ROLE ${papel}`);
  try { return (await db.query(sql)).rows; } catch (e) { return e.message; } finally { await db.exec('RESET ROLE'); }
}
const passou = r => assert.ok(Array.isArray(r), String(r));
const negado = r => assert.match(String(r), /permission denied|row-level security/);
let n = 0;
const teste = async (nome, fn) => { await fn(); n++; console.log(`ok - ${nome}`); };

let nota = 0;
const mover = tipo => `SELECT box_move('${id(11)}', '${id(21)}', '${tipo}', 1)`;
const enviar = b => `INSERT INTO storage.objects (bucket_id, name) VALUES ('${b}', 'x.png') RETURNING id`;
const listar = `SELECT name FROM storage.objects WHERE bucket_id = 'finance-images'`;

async function telasFuncionam() {
  passou(await como('authenticated', mover('entrada')));
  passou(await como('authenticated', mover('retirada')));
  passou(await como('authenticated', `INSERT INTO storage_boxes (code, company_id) VALUES ('N${++nota}', '${id(1)}') RETURNING scan_code`));
  passou(await como('authenticated', `INSERT INTO review_notes (id, timestamp_label, file_name, items) VALUES ('n${nota}', '', '', '[{"a":1}]') RETURNING items`));
  passou(await como('authenticated', `UPDATE review_notes SET items = '[{"a":2}]', rev = rev + 1 WHERE id = 'n${nota}' RETURNING rev`));
  passou(await como('authenticated', `INSERT INTO finance_transactions (parcelamento_id, numero_parcela) VALUES (gen_random_uuid(), 2) RETURNING codigo`));
  assert.equal((await como('authenticated', 'SELECT * FROM usuarios')).length, 1);
  passou(await como('authenticated', enviar('finance-images')));
  assert.ok((await como('authenticated', listar)).length > 0);
}
async function anonFechado() {
  negado(await como('anon', mover('retirada')));
  for (const t of ['products', 'usuarios', 'box_contents', 'review_notes', 'sem_rls']) negado(await como('anon', `SELECT * FROM ${t}`));
  negado(await como('anon', `UPDATE products SET price = 1`));
  negado(await como('anon', `INSERT INTO sem_rls VALUES (1)`));
  assert.deepEqual(await como('anon', listar), []);
  negado(await como('anon', enviar('finance-images')));
  negado(await como('anon', enviar('hr-employees-images')));
  assert.deepEqual(await como('anon', `DELETE FROM storage.objects WHERE bucket_id = 'finance-images' RETURNING id`), []);
}

await teste('antes: o anon alcança função, tabelas abertas e o bucket (é a falha)', async () => {
  passou(await como('anon', mover('retirada')));
  assert.equal((await como('anon', 'SELECT * FROM products')).length, 1);
  assert.equal((await como('anon', listar)).length, 1);
  passou(await como('anon', enviar('finance-images')));
  await telasFuncionam();
});
await teste('diagnóstico roda em transação somente leitura', async () => {
  await db.exec('BEGIN READ ONLY');
  const { rows } = await db.query(ler('diagnosticos/1_seguranca_anon.sql'));
  await db.exec('ROLLBACK');
  assert.ok(rows.some(r => r.item.startsWith('box_move') && r.detalhe.includes('anon executa=t')));
});
await teste('depois: anon fechado; caixas, notas, financeiro e imagens seguem para quem fez login', async () => {
  await db.exec(ler('migrations/20261229_seguranca_anon.sql'));
  await anonFechado();
  await telasFuncionam();
  passou(await como('authenticated', `INSERT INTO storage.objects (bucket_id, name) VALUES ('hr-employees-images', 'x.png')`));
});
await teste('pode rodar duas vezes', async () => {
  await db.exec(ler('migrations/20261229_seguranca_anon.sql'));
  await anonFechado();
  await telasFuncionam();
});
await teste('desfazer recupera quem fez login e não reabre para o anon', async () => {
  await db.exec(`REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM authenticated;
    DROP POLICY "finance_images_select" ON storage.objects; DROP POLICY "finance_images_insert" ON storage.objects`);
  negado(await como('authenticated', mover('entrada')));
  await db.exec(ler('diagnosticos/desfazer_seguranca_anon.sql'));
  await telasFuncionam();
  await anonFechado();
});
console.log(`\n${n} testes ok`);
await db.close();
