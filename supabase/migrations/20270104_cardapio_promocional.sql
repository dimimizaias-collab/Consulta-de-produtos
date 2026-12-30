-- ============================================================
-- Preço promocional no catálogo, por loja.
-- Execute no SQL Editor do Supabase (depois de 20270103_pedidos_reserva.sql). Vale na hora.
-- Pode ser executado mais de uma vez. Não altera preços, produtos nem pedidos.
--
-- Vazio = sem promoção. Só vale enquanto for menor que o preço de venda da loja; se o preço
-- normal cair até ele, o catálogo volta a mostrar só o preço normal.
-- O pedido usa o "preco" de cardapio_publico, então já cobra o promocional.
-- ============================================================

BEGIN;

ALTER TABLE cardapio_produtos ADD COLUMN IF NOT EXISTS preco_promocional NUMERIC(12,2) CHECK (preco_promocional > 0);

CREATE OR REPLACE FUNCTION cardapio_publico(
  p_company UUID,
  p_margem  INTEGER DEFAULT 2,
  p_teto    INTEGER DEFAULT 10
) RETURNS JSONB
LANGUAGE sql STABLE
SET search_path = public, pg_temp
AS $$
  WITH reservado AS (SELECT * FROM pedidos_reservado(p_company)), saldo AS (
    SELECT bc.product_id,
           least(sum(bc.quantity) - coalesce((SELECT r.qtd FROM reservado r WHERE r.product_id = bc.product_id), 0)
                 - greatest(p_margem, 0), p_teto)::int AS disponivel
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
      btrim(p.name) AS nome,
      nullif(nullif(btrim(p.brand), ''), 'Geral') AS marca,
      nullif(btrim(p.composicao), '') AS detalhe,
      coalesce(nullif(nullif(btrim(p.category), ''), 'Geral'), nullif(btrim(cp.categoria), ''), 'Geral') AS categoria,
      -- Vazia, "Geral" ou igual à categoria = sem subcategoria.
      CASE WHEN lower(btrim(p.subcategory)) NOT IN ('', 'geral', lower(btrim(coalesce(p.category, '')))) THEN btrim(p.subcategory) END AS subcategoria,
      -- A empresa mais antiga é a padrão: o preço dela é products.price (primaryCompanyId no app).
      (CASE WHEN p_company = (SELECT id FROM companies ORDER BY created_at LIMIT 1)
            THEN p.price ELSE s.price END)::numeric(12,2) AS preco,
      cp.preco_promocional AS promo,
      CASE WHEN btrim(p.image) ~* '^https://[^/[:space:]]+[^[:space:]]*$' THEN btrim(p.image) END AS foto,
      -- A principal primeiro, depois as extras; só links https, sem repetir.
      (SELECT coalesce(jsonb_agg(f.u ORDER BY f.n), '[]'::jsonb)
         FROM (SELECT btrim(x.v) AS u, min(x.n) AS n
                 FROM regexp_split_to_table(concat_ws(E'\n', p.image, p.fotos), '[\r\n]+') WITH ORDINALITY x(v, n)
                WHERE btrim(x.v) ~* '^https://[^/[:space:]]+[^[:space:]]*$' GROUP BY 1) f) AS fotos,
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
  -- Em promoção: "preco" é o que o cliente paga e "preco_de" é o normal, riscado no site.
  SELECT coalesce(jsonb_agg((to_jsonb(itens) - 'promo') || CASE WHEN promo < preco
           THEN jsonb_build_object('preco', promo, 'preco_de', preco)
           ELSE jsonb_build_object('preco_de', NULL) END ORDER BY categoria, nome, codigo), '[]'::jsonb)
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
           -- Vazia, "Geral" ou igual à categoria = sem subcategoria.
           CASE WHEN lower(btrim(p.subcategory)) NOT IN ('', 'geral', lower(btrim(coalesce(p.category, '')))) THEN btrim(p.subcategory) END AS subcategoria,
           (SELECT coalesce(jsonb_agg(btrim(c.v) ORDER BY c.n), '[]'::jsonb)
              FROM regexp_split_to_table(p.caracteristicas, '[\r\n]+') WITH ORDINALITY c(v, n) WHERE btrim(c.v) <> '') AS caracteristicas,
           coalesce(cp.especificacoes, '[]'::jsonb) AS especificacoes,
           CASE WHEN p_company = (SELECT id FROM companies ORDER BY created_at LIMIT 1)
                THEN p.price ELSE s.price END AS preco,
           cp.preco_promocional,
           coalesce(saldo.qtd, 0) AS quantidade,
           coalesce(r.qtd, 0) AS reservado
    FROM products p
    LEFT JOIN saldo ON saldo.product_id = p.id
    LEFT JOIN pedidos_reservado(p_company) r ON r.product_id = p.id
    LEFT JOIN cardapio_produtos cp ON cp.product_id = p.id AND cp.company_id = p_company
    LEFT JOIN product_company_stock s ON s.product_id = p.id AND s.company_id = p_company
    WHERE saldo.product_id IS NOT NULL OR cp.product_id IS NOT NULL
  )
  SELECT coalesce(jsonb_agg(to_jsonb(itens) ORDER BY lower(nome_cadastro), id), '[]'::jsonb) FROM itens;
$$;

-- Reafirma quem pode chamar (iguais aos de 20270103).
REVOKE ALL ON FUNCTION cardapio_publico(UUID, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION cardapio_publico(UUID, INTEGER, INTEGER) TO service_role;
REVOKE ALL ON FUNCTION cardapio_lista(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION cardapio_lista(UUID) TO authenticated;

COMMIT;

NOTIFY pgrst, 'reload schema';

-- Conferência: deve devolver funcoes = 2.
SELECT count(*) AS funcoes FROM pg_proc
WHERE pronamespace = 'public'::regnamespace AND proname IN ('cardapio_publico', 'cardapio_lista') AND prosrc LIKE '%preco_promocional%';
