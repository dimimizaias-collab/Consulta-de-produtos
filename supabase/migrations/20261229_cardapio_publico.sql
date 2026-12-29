-- ============================================================
-- Cardápio digital: o que aparece ao cliente, por loja, e a lista pública.
-- Execute no SQL Editor do Supabase ANTES do Redeploy do cardápio (e depois da correção de
-- segurança). Não altera produtos, preços nem estoque.
--
-- cardapio_produtos guarda nome, categoria e "mostrar no cardápio" só do cardápio. O cadastro
-- (products), usado por todas as lojas, não muda. Sem linha aqui = não aparece.
--
-- cardapio_publico devolve só codigo, nome, detalhe, categoria, preco, foto e disponivel.
-- disponivel = menor valor entre (soma das caixas - margem) e o teto; quem ficar em
-- zero ou menos não aparece. A quantidade real nunca sai do banco.
-- Só o servidor (service_role) chama: ver app/api/publico/cardapio/route.ts.
-- ============================================================

BEGIN;

CREATE TABLE IF NOT EXISTS cardapio_produtos (
  company_id UUID        NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  product_id UUID        NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  nome       TEXT        NOT NULL CHECK (btrim(nome) <> ''),
  categoria  TEXT,
  publicar   BOOLEAN     NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (company_id, product_id)
);
CREATE INDEX IF NOT EXISTS cardapio_produtos_product_idx ON cardapio_produtos(product_id);

-- Quem altera o cardápio: admin ativo. Conta sem registro em usuarios conta como admin,
-- igual ao app (lib/current-role.ts).
CREATE OR REPLACE FUNCTION cardapio_pode_editar() RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT auth.uid() IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM usuarios
    WHERE auth_user_id = auth.uid() AND (role <> 'admin' OR ativo IS NOT TRUE)
  );
$$;
REVOKE ALL ON FUNCTION cardapio_pode_editar() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION cardapio_pode_editar() TO authenticated, service_role;

ALTER TABLE cardapio_produtos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON cardapio_produtos FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON cardapio_produtos TO authenticated;
GRANT SELECT ON cardapio_produtos TO service_role;

DROP POLICY IF EXISTS "cardapio_produtos_select" ON cardapio_produtos;
DROP POLICY IF EXISTS "cardapio_produtos_insert" ON cardapio_produtos;
DROP POLICY IF EXISTS "cardapio_produtos_update" ON cardapio_produtos;
CREATE POLICY "cardapio_produtos_select" ON cardapio_produtos
  FOR SELECT TO authenticated USING (true);
CREATE POLICY "cardapio_produtos_insert" ON cardapio_produtos
  FOR INSERT TO authenticated WITH CHECK (cardapio_pode_editar());
CREATE POLICY "cardapio_produtos_update" ON cardapio_produtos
  FOR UPDATE TO authenticated USING (cardapio_pode_editar()) WITH CHECK (cardapio_pode_editar());

CREATE OR REPLACE FUNCTION cardapio_publico(
  p_company UUID,
  p_margem  INTEGER DEFAULT 2,
  p_teto    INTEGER DEFAULT 10
) RETURNS JSONB
LANGUAGE sql STABLE
SET search_path = public, pg_temp
AS $$
  WITH saldo AS (
    SELECT bc.product_id,
           least(sum(bc.quantity) - greatest(p_margem, 0), p_teto)::int AS disponivel
    FROM box_contents bc
    JOIN storage_boxes b ON b.id = bc.box_id
    WHERE b.company_id = p_company AND bc.quantity > 0
    GROUP BY bc.product_id
  ), itens AS (
    SELECT
      -- SKU vazio ou repetido não identifica o produto: usa um código derivado do id.
      CASE WHEN btrim(coalesce(p.sku, '')) <> ''
            AND NOT EXISTS (SELECT 1 FROM products d WHERE btrim(d.sku) = btrim(p.sku) AND d.id <> p.id)
           THEN btrim(p.sku)
           ELSE 'P-' || left(p.id::text, 8) END AS codigo,
      btrim(cp.nome) AS nome,
      nullif(btrim(p.composicao), '') AS detalhe,
      coalesce(nullif(btrim(cp.categoria), ''), 'Geral') AS categoria,
      -- A empresa mais antiga é a padrão: o preço dela é products.price (primaryCompanyId no app).
      (CASE WHEN p_company = (SELECT id FROM companies ORDER BY created_at LIMIT 1)
            THEN p.price ELSE s.price END)::numeric(12,2) AS preco,
      CASE WHEN btrim(p.image) ~* '^https://[^/[:space:]]+[^[:space:]]*$' THEN btrim(p.image) END AS foto,
      saldo.disponivel
    FROM saldo
    JOIN products p ON p.id = saldo.product_id
    JOIN cardapio_produtos cp ON cp.product_id = p.id AND cp.company_id = p_company AND cp.publicar
    LEFT JOIN product_company_stock s ON s.product_id = p.id AND s.company_id = p_company
    WHERE saldo.disponivel > 0
  )
  SELECT coalesce(jsonb_agg(to_jsonb(itens) ORDER BY categoria, nome, codigo), '[]'::jsonb)
  FROM itens
  WHERE preco > 0;
$$;

REVOKE ALL ON FUNCTION cardapio_publico(UUID, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION cardapio_publico(UUID, INTEGER, INTEGER) TO service_role;

-- Lista da tela Estoque › Cardápio: o que está nas caixas da loja ou já foi configurado.
CREATE OR REPLACE FUNCTION cardapio_lista(p_company UUID) RETURNS JSONB
LANGUAGE sql STABLE
SET search_path = public, pg_temp
AS $$
  WITH saldo AS (
    SELECT bc.product_id, sum(bc.quantity)::int AS qtd
    FROM box_contents bc
    JOIN storage_boxes b ON b.id = bc.box_id
    WHERE b.company_id = p_company AND bc.quantity > 0
    GROUP BY bc.product_id
  ), itens AS (
    SELECT p.id, p.name AS nome_cadastro, p.sku, p.ean,
           cp.nome, cp.categoria, coalesce(cp.publicar, false) AS publicar,
           CASE WHEN p_company = (SELECT id FROM companies ORDER BY created_at LIMIT 1)
                THEN p.price ELSE s.price END AS preco,
           coalesce(saldo.qtd, 0) AS quantidade
    FROM products p
    LEFT JOIN saldo ON saldo.product_id = p.id
    LEFT JOIN cardapio_produtos cp ON cp.product_id = p.id AND cp.company_id = p_company
    LEFT JOIN product_company_stock s ON s.product_id = p.id AND s.company_id = p_company
    WHERE saldo.product_id IS NOT NULL OR cp.product_id IS NOT NULL
  )
  SELECT coalesce(jsonb_agg(to_jsonb(itens) ORDER BY lower(coalesce(nome, nome_cadastro)), id), '[]'::jsonb) FROM itens;
$$;
REVOKE ALL ON FUNCTION cardapio_lista(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION cardapio_lista(UUID) TO authenticated;

COMMIT;

NOTIFY pgrst, 'reload schema';

-- PARA DESFAZER (apaga também o que foi configurado no cardápio):
--   DROP FUNCTION IF EXISTS cardapio_publico(UUID, INTEGER, INTEGER);
--   DROP FUNCTION IF EXISTS cardapio_lista(UUID);
--   DROP TABLE IF EXISTS cardapio_produtos;
--   DROP FUNCTION IF EXISTS cardapio_pode_editar();
