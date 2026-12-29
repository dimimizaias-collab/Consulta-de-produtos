-- ============================================================
-- Cardápio digital: lista pública dos produtos guardados em caixas de UMA loja.
-- Execute no SQL Editor do Supabase ANTES do Redeploy. Não altera dados.
--
-- Devolve só codigo, nome, detalhe, categoria, preco, foto e disponivel.
-- disponivel = menor valor entre (soma das caixas - margem) e o teto; quem ficar em
-- zero ou menos não aparece. A quantidade real nunca sai do banco.
-- Só o servidor (service_role) chama: ver app/api/publico/cardapio/route.ts.
-- ============================================================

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
      p.name AS nome,
      nullif(btrim(p.composicao), '') AS detalhe,
      coalesce(nullif(btrim(p.category), ''), 'Geral') AS categoria,
      -- A empresa mais antiga é a padrão: o preço dela é products.price (primaryCompanyId no app).
      (CASE WHEN p_company = (SELECT id FROM companies ORDER BY created_at LIMIT 1)
            THEN p.price ELSE s.price END)::numeric(12,2) AS preco,
      CASE WHEN btrim(p.image) ~* '^https://[^/[:space:]]+[^[:space:]]*$' THEN btrim(p.image) END AS foto,
      saldo.disponivel
    FROM saldo
    JOIN products p ON p.id = saldo.product_id
    LEFT JOIN product_company_stock s ON s.product_id = p.id AND s.company_id = p_company
    WHERE saldo.disponivel > 0
  )
  SELECT coalesce(jsonb_agg(to_jsonb(itens) ORDER BY categoria, nome, codigo), '[]'::jsonb)
  FROM itens
  WHERE preco > 0;
$$;

REVOKE ALL ON FUNCTION cardapio_publico(UUID, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION cardapio_publico(UUID, INTEGER, INTEGER) TO service_role;

NOTIFY pgrst, 'reload schema';

-- PARA DESFAZER: DROP FUNCTION IF EXISTS cardapio_publico(UUID, INTEGER, INTEGER);
