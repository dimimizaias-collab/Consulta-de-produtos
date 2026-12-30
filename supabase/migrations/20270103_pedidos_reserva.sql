-- ============================================================
-- Pedido em aberto reserva as unidades no catálogo.
-- Execute no SQL Editor do Supabase (depois de 20270102_cardapio_fotos.sql). Vale na hora.
-- Pode ser executado mais de uma vez. Só troca funções: não altera pedidos, produtos nem caixas.
--
-- Disponível = saldo das caixas - unidades em pedidos abertos - margem, até o teto.
-- Reservam: novo, confirmado, separacao, pronto e entrega. Concluído e cancelado soltam a reserva.
-- O saldo das caixas continua sendo baixado pela loja: dê a baixa junto com o "concluído".
-- ============================================================

BEGIN;

-- Unidades de cada produto em pedidos abertos da loja.
CREATE OR REPLACE FUNCTION pedidos_reservado(p_company UUID) RETURNS TABLE (product_id UUID, qtd INTEGER)
LANGUAGE sql STABLE
SET search_path = public, pg_temp
AS $$
  SELECT (i.v->>'product_id')::uuid, sum((i.v->>'quantidade')::int)::int
  FROM pedidos p CROSS JOIN LATERAL jsonb_array_elements(p.itens) i(v)
  WHERE p.company_id = p_company AND p.status NOT IN ('concluido', 'cancelado') AND i.v->>'product_id' IS NOT NULL
  GROUP BY 1;
$$;
REVOKE ALL ON FUNCTION pedidos_reservado(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION pedidos_reservado(UUID) TO authenticated, service_role;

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
           -- Vazia, "Geral" ou igual à categoria = sem subcategoria.
           CASE WHEN lower(btrim(p.subcategory)) NOT IN ('', 'geral', lower(btrim(coalesce(p.category, '')))) THEN btrim(p.subcategory) END AS subcategoria,
           (SELECT coalesce(jsonb_agg(btrim(c.v) ORDER BY c.n), '[]'::jsonb)
              FROM regexp_split_to_table(p.caracteristicas, '[\r\n]+') WITH ORDINALITY c(v, n) WHERE btrim(c.v) <> '') AS caracteristicas,
           coalesce(cp.especificacoes, '[]'::jsonb) AS especificacoes,
           CASE WHEN p_company = (SELECT id FROM companies ORDER BY created_at LIMIT 1)
                THEN p.price ELSE s.price END AS preco,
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

-- Reafirma quem pode chamar (iguais aos de 20270102).
REVOKE ALL ON FUNCTION cardapio_publico(UUID, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION cardapio_publico(UUID, INTEGER, INTEGER) TO service_role;
REVOKE ALL ON FUNCTION cardapio_lista(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION cardapio_lista(UUID) TO authenticated;

-- Igual à de 20270101, mais a trava no começo.
CREATE OR REPLACE FUNCTION pedido_criar(
  p_company UUID, p_margem INTEGER, p_teto INTEGER, p_minimo_entrega NUMERIC, p_dados JSONB
) RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_token TEXT := p_dados->>'token';
  v_lista JSONB;
  v_itens JSONB;
  v_total NUMERIC(12,2);
  v_id    UUID;
BEGIN
  -- Um pedido por vez na loja: dois clientes juntos não levam as mesmas unidades.
  PERFORM pg_advisory_xact_lock(hashtextextended('pedido_criar:' || p_company, 0));

  IF EXISTS (SELECT 1 FROM pedidos WHERE token = v_token) THEN
    RETURN jsonb_build_object('pedido', pedido_ver(p_company, ARRAY[v_token])->0);
  END IF;

  -- Limpeza: depois de 6 meses, apaga os dados pessoais e mantém o pedido.
  UPDATE pedidos SET telefone = NULL, rua = NULL, bairro = NULL, complemento = NULL, observacao = NULL, dados_apagados_em = now()
  WHERE dados_apagados_em IS NULL AND created_at < now() - INTERVAL '6 months';

  -- Freio contra pedidos falsos em massa.
  IF (SELECT count(*) FROM pedidos WHERE company_id = p_company AND created_at > now() - INTERVAL '1 hour') >= 100
     OR (SELECT count(*) FROM pedidos WHERE company_id = p_company AND status = 'novo' AND telefone = p_dados->>'telefone'
           AND created_at > now() - INTERVAL '1 day') >= 5 THEN
    RETURN jsonb_build_object('erro', 'limite');
  END IF;

  v_lista := cardapio_publico(p_company, p_margem, p_teto);
  SELECT jsonb_agg(jsonb_build_object('codigo', c.v->'codigo', 'product_id', pr.id, 'ean', nullif(btrim(pr.ean), ''),
                     'nome', c.v->'nome', 'preco', c.v->'preco', 'quantidade', (i.v->>'quantidade')::int) ORDER BY i.n),
         sum((c.v->>'preco')::numeric * (i.v->>'quantidade')::int)
    INTO v_itens, v_total
  FROM jsonb_array_elements(p_dados->'itens') WITH ORDINALITY i(v, n)
  JOIN jsonb_array_elements(v_lista) c(v) ON c.v->>'codigo' = i.v->>'codigo'
       AND (c.v->>'preco')::numeric = (i.v->>'preco')::numeric
       AND (i.v->>'quantidade')::int BETWEEN 1 AND (c.v->>'disponivel')::int
  -- O código é o SKU, ou P- e o começo do id (ver cardapio_publico).
  LEFT JOIN LATERAL (
    SELECT p.id, p.ean FROM products p
    WHERE btrim(p.sku) = i.v->>'codigo' OR 'P-' || left(p.id::text, 8) = i.v->>'codigo'
    ORDER BY (btrim(p.sku) = i.v->>'codigo') DESC NULLS LAST LIMIT 1
  ) pr ON true;

  IF v_itens IS NULL OR jsonb_array_length(v_itens) <> jsonb_array_length(p_dados->'itens') THEN
    RETURN jsonb_build_object('erro', 'mudou', 'produtos', v_lista);
  END IF;
  IF p_dados->>'tipo' = 'casa' AND v_total < p_minimo_entrega THEN
    RETURN jsonb_build_object('erro', 'minimo');
  END IF;

  INSERT INTO pedidos (company_id, token, tipo, nome, telefone, rua, bairro, complemento, observacao, itens, total)
  VALUES (p_company, v_token, p_dados->>'tipo', p_dados->>'nome', p_dados->>'telefone', p_dados->>'rua', p_dados->>'bairro',
          p_dados->>'complemento', p_dados->>'observacao', v_itens, v_total)
  ON CONFLICT (token) DO NOTHING
  RETURNING id INTO v_id;
  IF v_id IS NOT NULL THEN
    INSERT INTO pedido_eventos (pedido_id, status, por) VALUES (v_id, 'novo', 'Cliente');
  END IF;
  RETURN jsonb_build_object('pedido', pedido_ver(p_company, ARRAY[v_token])->0);
END;
$$;
REVOKE ALL ON FUNCTION pedido_criar(UUID, INTEGER, INTEGER, NUMERIC, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION pedido_criar(UUID, INTEGER, INTEGER, NUMERIC, JSONB) TO service_role;

COMMIT;

NOTIFY pgrst, 'reload schema';

-- Conferência: deve devolver funcoes = 4. pedidos_abertos é só informação: quantos já estão reservando.
SELECT (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND (proname = 'pedidos_reservado'
          OR proname IN ('cardapio_publico', 'cardapio_lista') AND prosrc LIKE '%pedidos_reservado%'
          OR proname = 'pedido_criar' AND prosrc LIKE '%pg_advisory_xact_lock%')) AS funcoes,
       (SELECT count(*) FROM pedidos WHERE status NOT IN ('concluido', 'cancelado')) AS pedidos_abertos;
