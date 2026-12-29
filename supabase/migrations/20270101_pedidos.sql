-- ============================================================
-- Central de pedidos do catálogo.
-- Execute no SQL Editor do Supabase ANTES do Redeploy (depois de 20261231_cardapio_subcategoria.sql).
-- Pode ser executado mais de uma vez. Só cria coisas novas: não altera produtos, preços,
-- estoque nem caixas. O que está no ar continua funcionando.
--
-- O pedido guarda uma cópia dos itens (nome e preço do momento). Não reserva nem baixa estoque.
-- Cliente: só pelo servidor (app/api/publico/pedidos), com o código secreto do pedido.
-- Funcionários: leem a tabela; o status só muda por pedido_mudar_status.
-- ============================================================

BEGIN;

CREATE TABLE IF NOT EXISTS pedidos (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  numero      BIGINT      GENERATED ALWAYS AS IDENTITY UNIQUE,
  company_id  UUID        NOT NULL REFERENCES companies(id),
  -- Código secreto do link de acompanhamento, criado no aparelho do cliente.
  token       TEXT        NOT NULL UNIQUE CHECK (token ~ '^[0-9a-f]{32}$'),
  status      TEXT        NOT NULL DEFAULT 'novo'
              CHECK (status IN ('novo', 'confirmado', 'separacao', 'pronto', 'entrega', 'concluido', 'cancelado')),
  tipo        TEXT        NOT NULL CHECK (tipo IN ('loja', 'casa')),
  nome        TEXT        NOT NULL CHECK (btrim(nome) <> ''),
  telefone    TEXT,
  rua         TEXT,
  bairro      TEXT,
  complemento TEXT,
  observacao  TEXT,
  -- [{codigo, product_id, ean, nome, preco, quantidade}]
  itens       JSONB       NOT NULL CHECK (jsonb_typeof(itens) = 'array' AND jsonb_array_length(itens) > 0),
  total       NUMERIC(12,2) NOT NULL CHECK (total > 0),
  motivo      TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- Quando telefone, endereço e observação foram apagados (6 meses depois do pedido).
  dados_apagados_em TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS pedidos_loja_idx ON pedidos(company_id, created_at DESC);
CREATE INDEX IF NOT EXISTS pedidos_novos_idx ON pedidos(company_id) WHERE status = 'novo';
CREATE INDEX IF NOT EXISTS pedidos_apagar_idx ON pedidos(created_at) WHERE dados_apagados_em IS NULL;

CREATE TABLE IF NOT EXISTS pedido_eventos (
  id         BIGINT      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  pedido_id  UUID        NOT NULL REFERENCES pedidos(id) ON DELETE CASCADE,
  status     TEXT        NOT NULL,
  -- Nome do funcionário, ou 'Cliente'.
  por        TEXT        NOT NULL,
  usuario    UUID,
  motivo     TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS pedido_eventos_pedido_idx ON pedido_eventos(pedido_id, id);

-- Papel de quem está logado: NULL = sem acesso (sem login ou inativo). Conta sem registro em
-- usuarios conta como admin, igual ao app (lib/current-role.ts).
CREATE OR REPLACE FUNCTION pedidos_papel() RETURNS TEXT
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN auth.uid() IS NULL THEN NULL
    WHEN NOT EXISTS (SELECT 1 FROM usuarios WHERE auth_user_id = auth.uid()) THEN 'admin'
    ELSE (SELECT role FROM usuarios WHERE auth_user_id = auth.uid() AND ativo IS TRUE LIMIT 1) END;
$$;
REVOKE ALL ON FUNCTION pedidos_papel() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION pedidos_papel() TO authenticated, service_role;

ALTER TABLE pedidos ENABLE ROW LEVEL SECURITY;
ALTER TABLE pedido_eventos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON pedidos, pedido_eventos FROM PUBLIC, anon, authenticated;
-- Tudo menos o token, que é do cliente.
GRANT SELECT (id, numero, company_id, status, tipo, nome, telefone, rua, bairro, complemento, observacao,
              itens, total, motivo, created_at, updated_at, dados_apagados_em) ON pedidos TO authenticated;
GRANT SELECT ON pedido_eventos TO authenticated;
GRANT SELECT, INSERT, UPDATE ON pedidos, pedido_eventos TO service_role;

DROP POLICY IF EXISTS "pedidos_select" ON pedidos;
DROP POLICY IF EXISTS "pedido_eventos_select" ON pedido_eventos;
CREATE POLICY "pedidos_select" ON pedidos FOR SELECT TO authenticated USING ((SELECT pedidos_papel()) IS NOT NULL);
CREATE POLICY "pedido_eventos_select" ON pedido_eventos FOR SELECT TO authenticated USING ((SELECT pedidos_papel()) IS NOT NULL);

-- ── Cliente (só o servidor chama) ──

-- O que o link mostra. Sem nome, telefone, endereço nem quem atendeu.
CREATE OR REPLACE FUNCTION pedido_ver(p_company UUID, p_tokens TEXT[]) RETURNS JSONB
LANGUAGE sql STABLE
SET search_path = public, pg_temp
AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'token', p.token, 'numero', p.numero, 'status', p.status, 'tipo', p.tipo, 'total', p.total,
    'motivo', p.motivo, 'criado_em', p.created_at,
    'itens', (SELECT jsonb_agg(jsonb_build_object('nome', i.v->'nome', 'preco', i.v->'preco', 'quantidade', i.v->'quantidade') ORDER BY i.n)
                FROM jsonb_array_elements(p.itens) WITH ORDINALITY i(v, n)),
    'historico', (SELECT coalesce(jsonb_agg(jsonb_build_object('status', e.status, 'em', e.created_at) ORDER BY e.id), '[]'::jsonb)
                FROM pedido_eventos e WHERE e.pedido_id = p.id)
  ) ORDER BY p.numero DESC), '[]'::jsonb)
  FROM pedidos p WHERE p.company_id = p_company AND p.token = ANY(p_tokens);
$$;

-- Confere preço e disponibilidade na hora e salva. Repetir com o mesmo token devolve o mesmo pedido.
-- Devolve {pedido} ou {erro: 'mudou' (com a lista atual) | 'minimo' | 'limite'}.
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

-- O cliente só cancela enquanto a loja não confirmou.
CREATE OR REPLACE FUNCTION pedido_cancelar_cliente(p_company UUID, p_token TEXT) RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE v_id UUID;
BEGIN
  UPDATE pedidos SET status = 'cancelado', motivo = 'Cancelado pelo cliente', updated_at = now()
  WHERE company_id = p_company AND token = p_token AND status = 'novo' RETURNING id INTO v_id;
  IF v_id IS NOT NULL THEN
    INSERT INTO pedido_eventos (pedido_id, status, por, motivo) VALUES (v_id, 'cancelado', 'Cliente', 'Cancelado pelo cliente');
  END IF;
  RETURN jsonb_build_object('cancelado', v_id IS NOT NULL, 'pedido', pedido_ver(p_company, ARRAY[p_token])->0);
END;
$$;

REVOKE ALL ON FUNCTION pedido_ver(UUID, TEXT[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION pedido_criar(UUID, INTEGER, INTEGER, NUMERIC, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION pedido_cancelar_cliente(UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION pedido_ver(UUID, TEXT[]) TO service_role;
GRANT EXECUTE ON FUNCTION pedido_criar(UUID, INTEGER, INTEGER, NUMERIC, JSONB) TO service_role;
GRANT EXECUTE ON FUNCTION pedido_cancelar_cliente(UUID, TEXT) TO service_role;

-- ── Funcionários ──

-- p_de = status que a pessoa estava vendo: se outra já mudou, recusa em vez de passar por cima.
CREATE OR REPLACE FUNCTION pedido_mudar_status(p_id UUID, p_de TEXT, p_para TEXT, p_motivo TEXT DEFAULT NULL) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_papel  TEXT := pedidos_papel();
  v_chefe  BOOLEAN := v_papel IN ('admin', 'gerente');
  v_motivo TEXT := nullif(btrim(p_motivo), '');
  v_por    TEXT;
  v_tipo   TEXT;
BEGIN
  IF v_papel IS NULL THEN RAISE EXCEPTION 'Sem permissão para alterar pedidos.'; END IF;
  IF p_para = 'cancelado' AND NOT v_chefe THEN RAISE EXCEPTION 'Só administrador ou gerente pode cancelar um pedido.'; END IF;
  IF p_de IN ('concluido', 'cancelado') AND NOT v_chefe THEN RAISE EXCEPTION 'Só administrador ou gerente pode reabrir um pedido.'; END IF;
  IF p_para = 'cancelado' AND v_motivo IS NULL THEN RAISE EXCEPTION 'Informe o motivo do cancelamento.'; END IF;
  IF p_para NOT IN ('confirmado', 'separacao', 'pronto', 'entrega', 'concluido', 'cancelado') OR p_para = p_de THEN
    RAISE EXCEPTION 'Status inválido.';
  END IF;

  SELECT tipo INTO v_tipo FROM pedidos WHERE id = p_id;
  IF (p_para = 'pronto' AND v_tipo = 'casa') OR (p_para = 'entrega' AND v_tipo = 'loja') THEN
    RAISE EXCEPTION 'Esse status não vale para este tipo de pedido.';
  END IF;

  UPDATE pedidos SET status = p_para, motivo = CASE WHEN p_para = 'cancelado' THEN left(v_motivo, 300) END, updated_at = now()
  WHERE id = p_id AND status = p_de;
  IF NOT FOUND THEN RAISE EXCEPTION 'Este pedido já foi alterado por outra pessoa. Veja o status atual.'; END IF;

  SELECT coalesce(nullif(btrim(e.nome), ''), u.email) INTO v_por
  FROM usuarios u LEFT JOIN hr_employees e ON e.id = u.employee_id WHERE u.auth_user_id = auth.uid();
  INSERT INTO pedido_eventos (pedido_id, status, por, usuario, motivo)
  VALUES (p_id, p_para, coalesce(v_por, 'Administrador'), auth.uid(), CASE WHEN p_para = 'cancelado' THEN left(v_motivo, 300) END);
END;
$$;
REVOKE ALL ON FUNCTION pedido_mudar_status(UUID, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION pedido_mudar_status(UUID, TEXT, TEXT, TEXT) TO authenticated;

COMMIT;

NOTIFY pgrst, 'reload schema';

-- Conferência: deve devolver tabelas = 2 e funcoes = 5.
SELECT (SELECT count(*) FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relname IN ('pedidos', 'pedido_eventos') AND relrowsecurity) AS tabelas,
       (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace
          AND proname IN ('pedidos_papel', 'pedido_ver', 'pedido_criar', 'pedido_cancelar_cliente', 'pedido_mudar_status')) AS funcoes;
