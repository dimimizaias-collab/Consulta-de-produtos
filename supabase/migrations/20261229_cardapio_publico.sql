-- ============================================================
-- Cardápio digital: o que aparece ao cliente, por loja, e a lista pública.
-- Execute no SQL Editor do Supabase ANTES do Redeploy do cardápio (e depois da correção de
-- segurança). Não altera produtos, preços nem estoque.
--
-- cardapio_produtos guarda nome, categoria, características, especificações e "mostrar" só do catálogo. O cadastro
-- (products), usado por todas as lojas, não muda. Sem linha aqui = não aparece.
--
-- cardapio_publico devolve só codigo, nome, detalhe, categoria, preco, foto, disponivel,
-- caracteristicas e especificacoes.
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
  -- ["Vai ao micro-ondas", ...] e [{"nome": "Material", "valor": "Vidro"}, ...]
  caracteristicas JSONB  NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(caracteristicas) = 'array'),
  especificacoes  JSONB  NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(especificacoes) = 'array'),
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
      saldo.disponivel,
      (SELECT coalesce(jsonb_agg(btrim(c.v) ORDER BY c.n), '[]'::jsonb)
         FROM jsonb_array_elements_text(cp.caracteristicas) WITH ORDINALITY c(v, n) WHERE btrim(c.v) <> '') AS caracteristicas,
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

REVOKE ALL ON FUNCTION cardapio_publico(UUID, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION cardapio_publico(UUID, INTEGER, INTEGER) TO service_role;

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
           cp.nome, cp.categoria, coalesce(cp.publicar, false) AS publicar,
           coalesce(cp.caracteristicas, '[]'::jsonb) AS caracteristicas, coalesce(cp.especificacoes, '[]'::jsonb) AS especificacoes,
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

-- ============================================================
-- Cardápio digital: importação da planilha revisada, com prévia, confirmação e desfazer.
-- Rodar este script não importa nada: a importação é feita na página E-commerce.
--
-- A importação grava em cardapio_produtos e só a coluna de preço da loja em
-- product_company_stock (custo, quantidade e outras lojas não mudam). Se a loja for a empresa
-- padrão (a mais antiga), products.price recebe o mesmo preço, porque é ele que o app usa.
-- ============================================================
BEGIN;

CREATE TABLE IF NOT EXISTS cardapio_importacoes (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  UUID        NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  arquivo     TEXT,
  user_id     UUID,
  total       INTEGER     NOT NULL,
  -- [{ id, nome_cadastro, antes: {...}, depois: {...} }] — os valores antigos, para desfazer.
  itens       JSONB       NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  desfeita_em TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS cardapio_importacoes_company_idx ON cardapio_importacoes(company_id, created_at DESC);

ALTER TABLE cardapio_importacoes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON cardapio_importacoes FROM PUBLIC, anon, authenticated;
GRANT SELECT ON cardapio_importacoes TO authenticated; -- gravação só pelas funções abaixo
DROP POLICY IF EXISTS "cardapio_importacoes_select" ON cardapio_importacoes;
CREATE POLICY "cardapio_importacoes_select" ON cardapio_importacoes
  FOR SELECT TO authenticated USING (cardapio_pode_editar());

-- Sem p_assinatura: só mostra a prévia, não grava. Com a assinatura da prévia: grava, desde que
-- nada tenha mudado desde então. Qualquer erro na planilha impede a importação inteira.
-- p_itens: [{ linha, id, nome, categoria, publicar, preco }]; preco nulo = não mexe no preço.
CREATE OR REPLACE FUNCTION cardapio_importar(
  p_company    UUID,
  p_itens      JSONB,
  p_arquivo    TEXT DEFAULT NULL,
  p_assinatura TEXT DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_loja   TEXT;
  v_padrao BOOLEAN;
  v_ids    UUID[];
  v_erros  JSONB;
  v_itens  JSONB;
  v_assinatura TEXT;
  v_importacao UUID;
BEGIN
  IF NOT cardapio_pode_editar() THEN
    RAISE EXCEPTION 'Somente administradores podem importar o cardápio.';
  END IF;
  SELECT nome_fantasia, id = (SELECT id FROM companies ORDER BY created_at LIMIT 1)
    INTO v_loja, v_padrao FROM companies WHERE id = p_company;
  IF v_loja IS NULL THEN RAISE EXCEPTION 'Loja não encontrada.'; END IF;
  IF jsonb_typeof(p_itens) IS DISTINCT FROM 'array' OR jsonb_array_length(p_itens) = 0 THEN
    RAISE EXCEPTION 'A planilha não tem produtos.';
  END IF;

  WITH i AS (
    SELECT linha, lower(btrim(coalesce(id, ''))) AS id, nome, publicar, preco,
           count(*) OVER (PARTITION BY lower(btrim(coalesce(id, '')))) AS vezes
    FROM jsonb_to_recordset(p_itens) AS x(linha INT, id TEXT, nome TEXT, publicar BOOLEAN, preco NUMERIC)
  ), e AS (
    SELECT i.linha, i.id, unnest(array_remove(ARRAY[
      CASE WHEN p.id IS NULL THEN 'id desconhecido' END,
      CASE WHEN vezes > 1 THEN 'id repetido na planilha' END,
      CASE WHEN btrim(coalesce(i.nome, '')) = '' THEN 'sem nome' END,
      CASE WHEN i.publicar IS NULL THEN 'sem a resposta de publicar' END,
      CASE WHEN i.publicar AND i.preco IS NULL THEN 'publicar = sim, mas sem preço' END,
      CASE WHEN i.preco <= 0 OR i.preco > 99999.99 OR i.preco <> round(i.preco, 2) THEN 'preço inválido' END
    ], NULL)) AS mensagem
    FROM i LEFT JOIN products p ON p.id::text = i.id
  )
  SELECT jsonb_agg(jsonb_build_object('linha', linha, 'id', id, 'mensagem', mensagem) ORDER BY linha)
    INTO v_erros FROM e;
  IF v_erros IS NOT NULL THEN
    IF p_assinatura IS NOT NULL THEN RAISE EXCEPTION 'A planilha tem erros; nada foi gravado.'; END IF;
    RETURN jsonb_build_object('loja', v_loja, 'padrao', v_padrao, 'erros', v_erros, 'itens', '[]'::jsonb);
  END IF;

  SELECT array_agg(lower(btrim(x.id))::uuid) INTO v_ids FROM jsonb_to_recordset(p_itens) AS x(id TEXT);
  IF p_assinatura IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('cardapio:' || p_company));
    PERFORM 1 FROM products WHERE id = ANY(v_ids) AND v_padrao ORDER BY id FOR UPDATE;
    PERFORM 1 FROM product_company_stock WHERE company_id = p_company AND product_id = ANY(v_ids) ORDER BY product_id FOR UPDATE;
    PERFORM 1 FROM cardapio_produtos WHERE company_id = p_company AND product_id = ANY(v_ids) ORDER BY product_id FOR UPDATE;
  END IF;

  SELECT jsonb_agg(jsonb_build_object('linha', linha, 'id', id, 'nome_cadastro', nome_cadastro, 'quantidade', quantidade,
                                      'antes', antes, 'depois', depois, 'mudou', antes <> depois) ORDER BY linha)
    INTO v_itens
  FROM (
    SELECT i.linha, p.id, p.name AS nome_cadastro,
      (SELECT coalesce(sum(bc.quantity), 0) FROM box_contents bc JOIN storage_boxes b ON b.id = bc.box_id
        WHERE b.company_id = p_company AND bc.product_id = p.id) AS quantidade,
      jsonb_build_object(
        'no_cardapio', cp.product_id IS NOT NULL, 'nome', cp.nome, 'categoria', cp.categoria,
        'publicar', coalesce(cp.publicar, false), 'tem_registro', s.product_id IS NOT NULL, 'preco_loja', s.price,
        'preco_geral', CASE WHEN v_padrao THEN p.price END,
        'preco', CASE WHEN v_padrao THEN p.price ELSE s.price END) AS antes,
      jsonb_build_object(
        'no_cardapio', true, 'nome', btrim(i.nome), 'categoria', nullif(btrim(i.categoria), ''),
        'publicar', i.publicar, 'tem_registro', s.product_id IS NOT NULL OR i.preco IS NOT NULL,
        'preco_loja', coalesce(i.preco, s.price),
        'preco_geral', CASE WHEN v_padrao THEN coalesce(i.preco, p.price) END,
        'preco', coalesce(i.preco, CASE WHEN v_padrao THEN p.price ELSE s.price END)) AS depois
    FROM jsonb_to_recordset(p_itens) AS i(linha INT, id TEXT, nome TEXT, categoria TEXT, publicar BOOLEAN, preco NUMERIC)
    JOIN products p ON p.id = lower(btrim(i.id))::uuid
    LEFT JOIN cardapio_produtos cp ON cp.product_id = p.id AND cp.company_id = p_company
    LEFT JOIN product_company_stock s ON s.product_id = p.id AND s.company_id = p_company
  ) t;

  -- A quantidade fica fora da assinatura: uma retirada de caixa não invalida a prévia.
  SELECT md5(p_company::text || string_agg(e->>'id' || (e->'antes')::text || (e->'depois')::text, '' ORDER BY e->>'id'))
    INTO v_assinatura FROM jsonb_array_elements(v_itens) e;

  IF p_assinatura IS NULL THEN
    RETURN jsonb_build_object('loja', v_loja, 'padrao', v_padrao, 'erros', '[]'::jsonb, 'itens', v_itens, 'assinatura', v_assinatura);
  END IF;
  IF p_assinatura <> v_assinatura THEN
    RAISE EXCEPTION 'Os dados mudaram depois da prévia; nada foi gravado. Gere a prévia de novo.';
  END IF;

  INSERT INTO cardapio_importacoes (company_id, arquivo, user_id, total, itens)
  SELECT p_company, p_arquivo, auth.uid(), count(*),
         jsonb_agg(jsonb_build_object('id', e->'id', 'nome_cadastro', e->'nome_cadastro', 'antes', e->'antes', 'depois', e->'depois'))
  FROM jsonb_array_elements(v_itens) e WHERE (e->>'mudou')::boolean
  HAVING count(*) > 0
  RETURNING id INTO v_importacao;
  IF v_importacao IS NULL THEN RETURN jsonb_build_object('importacao', NULL, 'total', 0); END IF;

  INSERT INTO cardapio_produtos (company_id, product_id, nome, categoria, publicar)
  SELECT p_company, (e->>'id')::uuid, e->'depois'->>'nome', e->'depois'->>'categoria', (e->'depois'->>'publicar')::boolean
  FROM jsonb_array_elements(v_itens) e WHERE (e->>'mudou')::boolean
  ON CONFLICT (company_id, product_id) DO UPDATE
    SET nome = EXCLUDED.nome, categoria = EXCLUDED.categoria, publicar = EXCLUDED.publicar, updated_at = NOW();

  -- Só preço. Sem registro na loja: cria com quantidade e custo zero (padrões da tabela).
  INSERT INTO product_company_stock (product_id, company_id, price)
  SELECT (e->>'id')::uuid, p_company, (e->'depois'->>'preco_loja')::numeric
  FROM jsonb_array_elements(v_itens) e
  WHERE e->'depois'->'preco_loja' <> e->'antes'->'preco_loja'
  ON CONFLICT (product_id, company_id) DO UPDATE SET price = EXCLUDED.price, updated_at = NOW();

  IF v_padrao THEN
    UPDATE products p SET price = (e->'depois'->>'preco_geral')::numeric
    FROM jsonb_array_elements(v_itens) e
    WHERE p.id = (e->>'id')::uuid AND e->'depois'->'preco_geral' <> e->'antes'->'preco_geral';
  END IF;

  RETURN jsonb_build_object('importacao', v_importacao, 'total', (SELECT total FROM cardapio_importacoes WHERE id = v_importacao));
END;
$$;

-- Desfaz a última importação da loja. O que alguém alterou depois dela é mantido e listado em
-- "mantidos". Com p_confirmar = false só conta, não grava.
CREATE OR REPLACE FUNCTION cardapio_desfazer_importacao(p_importacao UUID, p_confirmar BOOLEAN DEFAULT false)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  imp cardapio_importacoes%ROWTYPE;
  e JSONB; a JSONB; d JSONB;
  v_id UUID;
  cp cardapio_produtos%ROWTYPE;
  v_preco NUMERIC; v_geral NUMERIC;
  v_cardapio INT := 0; v_precos INT := 0;
  v_mantidos JSONB := '[]'::jsonb;
BEGIN
  IF NOT cardapio_pode_editar() THEN
    RAISE EXCEPTION 'Somente administradores podem desfazer a importação.';
  END IF;
  SELECT * INTO imp FROM cardapio_importacoes WHERE id = p_importacao;
  IF imp.id IS NULL THEN RAISE EXCEPTION 'Importação não encontrada.'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('cardapio:' || imp.company_id));
  SELECT * INTO imp FROM cardapio_importacoes WHERE id = p_importacao FOR UPDATE;
  IF imp.desfeita_em IS NOT NULL THEN RAISE EXCEPTION 'Esta importação já foi desfeita.'; END IF;
  IF EXISTS (SELECT 1 FROM cardapio_importacoes WHERE company_id = imp.company_id AND desfeita_em IS NULL AND created_at > imp.created_at) THEN
    RAISE EXCEPTION 'Desfaça primeiro a importação mais recente.';
  END IF;

  FOR e IN SELECT * FROM jsonb_array_elements(imp.itens) LOOP
    v_id := (e->>'id')::uuid; a := e->'antes'; d := e->'depois';

    -- Nome, categoria e publicar
    IF a->'no_cardapio' <> d->'no_cardapio' OR a->'nome' <> d->'nome' OR a->'categoria' <> d->'categoria' OR a->'publicar' <> d->'publicar' THEN
      SELECT * INTO cp FROM cardapio_produtos WHERE company_id = imp.company_id AND product_id = v_id FOR UPDATE;
      IF cp.product_id IS NOT NULL AND cp.nome = d->>'nome' AND cp.categoria IS NOT DISTINCT FROM d->>'categoria'
         AND cp.publicar = (d->>'publicar')::boolean
         -- Item criado pela importação e detalhado depois: apagar perderia o que foi digitado.
         AND ((a->>'no_cardapio')::boolean OR (cp.caracteristicas = '[]' AND cp.especificacoes = '[]')) THEN
        v_cardapio := v_cardapio + 1;
        IF p_confirmar AND (a->>'no_cardapio')::boolean THEN
          UPDATE cardapio_produtos SET nome = a->>'nome', categoria = a->>'categoria', publicar = (a->>'publicar')::boolean, updated_at = NOW()
          WHERE company_id = imp.company_id AND product_id = v_id;
        ELSIF p_confirmar THEN
          DELETE FROM cardapio_produtos WHERE company_id = imp.company_id AND product_id = v_id;
        END IF;
      ELSE
        v_mantidos := v_mantidos || jsonb_build_object('id', v_id, 'nome', e->'nome_cadastro', 'motivo', 'dados do cardápio alterados depois');
      END IF;
    END IF;

    -- Preço da loja (e o geral, se era a empresa padrão)
    IF a->'preco_loja' <> d->'preco_loja' OR a->'preco_geral' <> d->'preco_geral' THEN
      SELECT price INTO v_preco FROM product_company_stock WHERE company_id = imp.company_id AND product_id = v_id FOR UPDATE;
      SELECT price INTO v_geral FROM products WHERE id = v_id;
      IF v_preco = (d->>'preco_loja')::numeric AND (d->>'preco_geral' IS NULL OR v_geral = (d->>'preco_geral')::numeric) THEN
        v_precos := v_precos + 1;
        IF p_confirmar THEN
          IF (a->>'tem_registro')::boolean THEN
            UPDATE product_company_stock SET price = (a->>'preco_loja')::numeric, updated_at = NOW()
            WHERE company_id = imp.company_id AND product_id = v_id;
          ELSE
            -- O registro foi criado pela importação: sai se continua vazio; senão, só zera o preço.
            DELETE FROM product_company_stock
            WHERE company_id = imp.company_id AND product_id = v_id AND count = 0 AND cost_price = 0
              AND price_received_date IS NULL AND cost_received_date IS NULL;
            UPDATE product_company_stock SET price = 0, updated_at = NOW()
            WHERE company_id = imp.company_id AND product_id = v_id;
          END IF;
          IF a->'preco_geral' <> d->'preco_geral' THEN
            UPDATE products SET price = (a->>'preco_geral')::numeric WHERE id = v_id;
          END IF;
        END IF;
      ELSE
        v_mantidos := v_mantidos || jsonb_build_object('id', v_id, 'nome', e->'nome_cadastro', 'motivo', 'preço alterado depois');
      END IF;
    END IF;
  END LOOP;

  IF p_confirmar THEN UPDATE cardapio_importacoes SET desfeita_em = NOW() WHERE id = imp.id; END IF;
  RETURN jsonb_build_object('cardapio', v_cardapio, 'precos', v_precos, 'mantidos', v_mantidos);
END;
$$;

REVOKE ALL ON FUNCTION cardapio_importar(UUID, JSONB, TEXT, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION cardapio_desfazer_importacao(UUID, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION cardapio_importar(UUID, JSONB, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION cardapio_desfazer_importacao(UUID, BOOLEAN) TO authenticated;

COMMIT;

NOTIFY pgrst, 'reload schema';

-- PARA DESFAZER (apaga também o que foi configurado no catálogo e os valores antigos das importações):
--   DROP FUNCTION IF EXISTS cardapio_desfazer_importacao(UUID, BOOLEAN);
--   DROP FUNCTION IF EXISTS cardapio_importar(UUID, JSONB, TEXT, TEXT);
--   DROP TABLE IF EXISTS cardapio_importacoes;
--   DROP FUNCTION IF EXISTS cardapio_publico(UUID, INTEGER, INTEGER);
--   DROP FUNCTION IF EXISTS cardapio_lista(UUID);
--   DROP TABLE IF EXISTS cardapio_produtos;
--   DROP FUNCTION IF EXISTS cardapio_pode_editar();
