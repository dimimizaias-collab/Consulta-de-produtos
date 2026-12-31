-- ============================================================
-- Separação dos pedidos: baixa de cada item na caixa de onde ele saiu.
-- Execute no SQL Editor do Supabase ANTES do Redeploy (depois de 20270104_cardapio_promocional.sql).
-- Pode ser executado mais de uma vez. Não altera pedidos, produtos nem caixas que já existem.
--
-- Dar baixa tira as unidades da caixa (box_move, com registro no histórico da caixa) e solta a
-- reserva delas no catálogo, para não descontar duas vezes. Desfazer devolve para a mesma caixa.
-- Sem caixa (p_box NULL) = pego na loja: marca como separado e não mexe em nenhuma caixa.
-- ============================================================

BEGIN;

CREATE TABLE IF NOT EXISTS pedido_separacoes (
  id         BIGINT      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  pedido_id  UUID        NOT NULL REFERENCES pedidos(id) ON DELETE CASCADE,
  -- Qual item do pedido (itens[].codigo).
  codigo     TEXT        NOT NULL,
  product_id UUID,
  box_id     UUID        REFERENCES storage_boxes(id) ON DELETE SET NULL,
  -- Cópia do código: continua legível se a caixa for apagada. NULL = separado sem caixa.
  box_code   TEXT,
  quantidade INTEGER     NOT NULL CHECK (quantidade > 0),
  por        TEXT        NOT NULL,
  usuario    UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS pedido_separacoes_pedido_idx ON pedido_separacoes(pedido_id, id);

ALTER TABLE pedido_separacoes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON pedido_separacoes FROM PUBLIC, anon, authenticated;
GRANT SELECT ON pedido_separacoes TO authenticated, service_role;
DROP POLICY IF EXISTS "pedido_separacoes_select" ON pedido_separacoes;
CREATE POLICY "pedido_separacoes_select" ON pedido_separacoes FOR SELECT TO authenticated USING ((SELECT pedidos_papel()) IS NOT NULL);

-- Nome de quem está logado, como em pedido_mudar_status.
CREATE OR REPLACE FUNCTION pedidos_nome() RETURNS TEXT
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT coalesce((SELECT coalesce(nullif(btrim(e.nome), ''), u.email)
    FROM usuarios u LEFT JOIN hr_employees e ON e.id = u.employee_id WHERE u.auth_user_id = auth.uid() LIMIT 1), 'Administrador');
$$;
REVOKE ALL ON FUNCTION pedidos_nome() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION pedidos_nome() TO authenticated;

CREATE OR REPLACE FUNCTION pedido_separar(p_id UUID, p_codigo TEXT, p_box UUID, p_quantidade INTEGER) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_pedido  pedidos%ROWTYPE;
  v_item    JSONB;
  v_produto UUID;
  v_falta   INTEGER;
  v_caixa   TEXT;
  v_por     TEXT := pedidos_nome();
BEGIN
  IF pedidos_papel() IS NULL THEN RAISE EXCEPTION 'Sem permissão para separar pedidos.'; END IF;

  -- A trava no pedido impede duas pessoas de separarem o mesmo item a mais.
  SELECT * INTO v_pedido FROM pedidos WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pedido não encontrado.'; END IF;
  IF v_pedido.status = 'novo' THEN RAISE EXCEPTION 'Confirme o pedido antes de separar.'; END IF;
  IF v_pedido.status IN ('concluido', 'cancelado') THEN RAISE EXCEPTION 'Este pedido já foi encerrado.'; END IF;

  SELECT i.v INTO v_item FROM jsonb_array_elements(v_pedido.itens) i(v) WHERE i.v->>'codigo' = p_codigo LIMIT 1;
  IF v_item IS NULL THEN RAISE EXCEPTION 'Este item não está no pedido.'; END IF;
  v_produto := (v_item->>'product_id')::uuid;
  v_falta := (v_item->>'quantidade')::int
    - coalesce((SELECT sum(quantidade) FROM pedido_separacoes WHERE pedido_id = p_id AND codigo = p_codigo), 0);
  IF v_falta <= 0 THEN RAISE EXCEPTION 'Este item já foi separado.'; END IF;
  IF p_quantidade IS NULL OR p_quantidade < 1 OR p_quantidade > v_falta THEN
    RAISE EXCEPTION 'Quantidade inválida: falta separar % un. deste item.', v_falta;
  END IF;

  IF p_box IS NOT NULL THEN
    SELECT code INTO v_caixa FROM storage_boxes WHERE id = p_box AND company_id = v_pedido.company_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Esta caixa não existe mais nesta loja.'; END IF;
    PERFORM box_move(p_box, v_produto, 'retirada', p_quantidade, 'Pedido nº ' || v_pedido.numero, auth.uid(), v_por);
  END IF;

  INSERT INTO pedido_separacoes (pedido_id, codigo, product_id, box_id, box_code, quantidade, por, usuario)
  VALUES (p_id, p_codigo, v_produto, p_box, v_caixa, p_quantidade, v_por, auth.uid());

  -- A primeira baixa já começa a separação.
  IF v_pedido.status = 'confirmado' THEN
    UPDATE pedidos SET status = 'separacao', updated_at = now() WHERE id = p_id;
    INSERT INTO pedido_eventos (pedido_id, status, por, usuario) VALUES (p_id, 'separacao', v_por, auth.uid());
  END IF;
END;
$$;

-- Também vale para pedido cancelado: é assim que os itens voltam para as caixas.
CREATE OR REPLACE FUNCTION pedido_desfazer_separacao(p_separacao BIGINT) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_pedido pedidos%ROWTYPE;
  v_sep    pedido_separacoes%ROWTYPE;
BEGIN
  IF pedidos_papel() IS NULL THEN RAISE EXCEPTION 'Sem permissão para separar pedidos.'; END IF;

  SELECT * INTO v_pedido FROM pedidos
  WHERE id = (SELECT pedido_id FROM pedido_separacoes WHERE id = p_separacao) FOR UPDATE;
  IF v_pedido.status = 'concluido' THEN RAISE EXCEPTION 'Este pedido já foi concluído. Reabra o pedido para desfazer.'; END IF;

  DELETE FROM pedido_separacoes WHERE id = p_separacao RETURNING * INTO v_sep;
  IF NOT FOUND THEN RAISE EXCEPTION 'Esta baixa já foi desfeita por outra pessoa.'; END IF;
  -- Caixa apagada depois da baixa: só desmarca, não há para onde devolver.
  IF v_sep.box_id IS NOT NULL THEN
    PERFORM box_move(v_sep.box_id, v_sep.product_id, 'entrada', v_sep.quantidade,
                     'Devolvido do pedido nº ' || v_pedido.numero, auth.uid(), pedidos_nome());
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION pedido_separar(UUID, TEXT, UUID, INTEGER) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION pedido_desfazer_separacao(BIGINT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION pedido_separar(UUID, TEXT, UUID, INTEGER) TO authenticated;
GRANT EXECUTE ON FUNCTION pedido_desfazer_separacao(BIGINT) TO authenticated;

-- Igual à de 20270103, menos o que já foi separado (essas unidades já saíram da caixa).
CREATE OR REPLACE FUNCTION pedidos_reservado(p_company UUID) RETURNS TABLE (product_id UUID, qtd INTEGER)
LANGUAGE sql STABLE
SET search_path = public, pg_temp
AS $$
  WITH abertos AS (
    SELECT p.id, p.itens FROM pedidos p WHERE p.company_id = p_company AND p.status NOT IN ('concluido', 'cancelado')
  )
  SELECT m.produto, sum(m.q)::int FROM (
    SELECT (i.v->>'product_id')::uuid AS produto, (i.v->>'quantidade')::int AS q
    FROM abertos a CROSS JOIN LATERAL jsonb_array_elements(a.itens) i(v)
    UNION ALL
    SELECT s.product_id, -s.quantidade FROM pedido_separacoes s JOIN abertos a ON a.id = s.pedido_id
  ) m
  WHERE m.produto IS NOT NULL
  GROUP BY 1 HAVING sum(m.q) > 0;
$$;
REVOKE ALL ON FUNCTION pedidos_reservado(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION pedidos_reservado(UUID) TO authenticated, service_role;

COMMIT;

NOTIFY pgrst, 'reload schema';

-- Conferência: deve devolver tabela = 1 e funcoes = 4.
SELECT (SELECT count(*) FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relname = 'pedido_separacoes' AND relrowsecurity) AS tabela,
       (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace
          AND (proname IN ('pedidos_nome', 'pedido_separar', 'pedido_desfazer_separacao')
               OR proname = 'pedidos_reservado' AND prosrc LIKE '%pedido_separacoes%')) AS funcoes;
