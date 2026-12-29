-- ============================================================
-- Cardápio usando o cadastro do produto: marca, categoria, composição e características.
-- Execute no SQL Editor do Supabase ANTES do Redeploy do sistema (e depois de
-- 20261229_cardapio_publico.sql). Pode ser executado mais de uma vez. O sistema que está no ar
-- continua funcionando entre este script e o Redeploy.
--
-- O que muda nos dados:
--   products ganha a coluna caracteristicas (uma por linha), preenchida com o que já foi
--   digitado na página E-commerce. Preço, estoque e caixas não mudam.
--   cardapio_produtos.nome passa a ser opcional: vazio = usa o nome do cadastro.
-- ============================================================

BEGIN;

ALTER TABLE products ADD COLUMN IF NOT EXISTS caracteristicas TEXT;

-- Se mais de uma loja preencheu, vale a mais recente. Nunca troca o que já está no cadastro.
UPDATE products p SET caracteristicas = c.texto
FROM (
  SELECT DISTINCT ON (cp.product_id) cp.product_id,
         (SELECT string_agg(btrim(v), E'\n' ORDER BY n) FROM jsonb_array_elements_text(cp.caracteristicas) WITH ORDINALITY x(v, n) WHERE btrim(v) <> '') AS texto
  FROM cardapio_produtos cp WHERE cp.caracteristicas <> '[]' ORDER BY cp.product_id, cp.updated_at DESC
) c
WHERE p.id = c.product_id AND p.caracteristicas IS NULL AND c.texto IS NOT NULL;

ALTER TABLE cardapio_produtos ALTER COLUMN nome DROP NOT NULL;
-- Nome igual ao do cadastro passa a acompanhar o cadastro. Loja com importação ainda não
-- desfeita fica como está, para o "desfazer" reconhecer os itens dela.
UPDATE cardapio_produtos cp SET nome = NULL
FROM products p
WHERE p.id = cp.product_id AND btrim(cp.nome) = btrim(p.name)
  AND NOT EXISTS (SELECT 1 FROM cardapio_importacoes i WHERE i.company_id = cp.company_id AND i.desfeita_em IS NULL);

-- A categoria do cadastro vale primeiro. A da planilha importada só entra em produto que está
-- sem categoria ("Geral") no cadastro.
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
      btrim(coalesce(cp.nome, p.name)) AS nome,
      nullif(nullif(btrim(p.brand), ''), 'Geral') AS marca,
      nullif(btrim(p.composicao), '') AS detalhe,
      coalesce(nullif(nullif(btrim(p.category), ''), 'Geral'), nullif(btrim(cp.categoria), ''), 'Geral') AS categoria,
      -- A empresa mais antiga é a padrão: o preço dela é products.price (primaryCompanyId no app).
      (CASE WHEN p_company = (SELECT id FROM companies ORDER BY created_at LIMIT 1)
            THEN p.price ELSE s.price END)::numeric(12,2) AS preco,
      CASE WHEN btrim(p.image) ~* '^https://[^/[:space:]]+[^[:space:]]*$' THEN btrim(p.image) END AS foto,
      saldo.disponivel,
      (SELECT coalesce(jsonb_agg(btrim(c.v) ORDER BY c.n), '[]'::jsonb)
         FROM regexp_split_to_table(p.caracteristicas, '[\r\n]+') WITH ORDINALITY c(v, n) WHERE btrim(c.v) <> '') AS caracteristicas,
      (SELECT coalesce(jsonb_agg(jsonb_build_object('nome', btrim(e.v->>'nome'), 'valor', btrim(e.v->>'valor')) ORDER BY e.n), '[]'::jsonb)
         FROM jsonb_array_elements(cp.especificacoes) WITH ORDINALITY e(v, n)
        WHERE btrim(e.v->>'nome') <> '' AND btrim(e.v->>'valor') <> '') AS especificacoes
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

-- Lista da página E-commerce: o que está nas caixas da loja ou já foi configurado.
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
    SELECT p.id, p.name AS nome_cadastro, p.sku, p.ean, p.image AS foto,
           cp.nome, coalesce(cp.publicar, false) AS publicar,
           nullif(nullif(btrim(p.brand), ''), 'Geral') AS marca,
           coalesce(nullif(nullif(btrim(p.category), ''), 'Geral'), nullif(btrim(cp.categoria), '')) AS categoria,
           (SELECT coalesce(jsonb_agg(btrim(c.v) ORDER BY c.n), '[]'::jsonb)
              FROM regexp_split_to_table(p.caracteristicas, '[\r\n]+') WITH ORDINALITY c(v, n) WHERE btrim(c.v) <> '') AS caracteristicas,
           coalesce(cp.especificacoes, '[]'::jsonb) AS especificacoes,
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

-- Reafirma quem pode chamar (iguais aos de 20261229).
REVOKE ALL ON FUNCTION cardapio_publico(UUID, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION cardapio_publico(UUID, INTEGER, INTEGER) TO service_role;
REVOKE ALL ON FUNCTION cardapio_lista(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION cardapio_lista(UUID) TO authenticated;

COMMIT;

NOTIFY pgrst, 'reload schema';

-- Conferência: deve devolver coluna_nova = 1.
SELECT count(*) AS coluna_nova FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'products' AND column_name = 'caracteristicas';
