-- ============================================================
-- Estoque: histórico de entradas e retiradas de produtos nas caixas.
-- Execute este script no SQL Editor do Supabase ANTES do Redeploy.
--
-- Toda alteração de conteúdo de caixa passa pela função box_move(), que
-- atualiza box_contents e grava o registro em storage_box_movements na mesma transação.
-- ============================================================

CREATE TABLE IF NOT EXISTS storage_box_movements (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  box_id          UUID        NOT NULL REFERENCES storage_boxes(id) ON DELETE CASCADE,
  product_id      UUID        REFERENCES products(id) ON DELETE SET NULL,
  -- Cópia do produto no momento do registro (o histórico sobrevive a produto apagado/renomeado).
  product_name    TEXT,
  product_ean     TEXT,
  type            TEXT        NOT NULL CHECK (type IN ('entrada', 'retirada')),
  quantity        INTEGER     NOT NULL CHECK (quantity > 0),
  quantity_after  INTEGER     NOT NULL,
  note            TEXT,
  user_id         UUID,
  user_name       TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS storage_box_movements_box_idx ON storage_box_movements(box_id, created_at DESC);
CREATE INDEX IF NOT EXISTS storage_box_movements_product_idx ON storage_box_movements(product_id);

-- Leitura do histórico pelo app (o projeto liga RLS em tabelas novas automaticamente).
ALTER TABLE storage_box_movements ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "storage_box_movements_authenticated" ON storage_box_movements;
CREATE POLICY "storage_box_movements_authenticated" ON storage_box_movements
  FOR ALL USING (auth.role() = 'authenticated') WITH CHECK (auth.role() = 'authenticated');
GRANT SELECT, INSERT ON storage_box_movements TO authenticated;

CREATE OR REPLACE FUNCTION box_move(
  p_box_id     UUID,
  p_product_id UUID,
  p_type       TEXT,
  p_quantity   INTEGER,
  p_note       TEXT DEFAULT NULL,
  p_user_id    UUID DEFAULT NULL,
  p_user_name  TEXT DEFAULT NULL
) RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_current INTEGER;
  v_after   INTEGER;
  v_name    TEXT;
  v_ean     TEXT;
BEGIN
  IF p_type NOT IN ('entrada', 'retirada') THEN
    RAISE EXCEPTION 'Tipo de movimentação inválido: %', p_type;
  END IF;
  IF p_quantity IS NULL OR p_quantity <= 0 THEN
    RAISE EXCEPTION 'Quantidade deve ser maior que zero.';
  END IF;

  SELECT quantity INTO v_current
    FROM box_contents
   WHERE box_id = p_box_id AND product_id = p_product_id
   FOR UPDATE;
  v_current := COALESCE(v_current, 0);

  IF p_type = 'entrada' THEN
    v_after := v_current + p_quantity;
  ELSE
    IF p_quantity > v_current THEN
      RAISE EXCEPTION 'SALDO_INSUFICIENTE: a caixa tem % unidade(s) deste produto.', v_current;
    END IF;
    v_after := v_current - p_quantity;
  END IF;

  IF v_after = 0 THEN
    DELETE FROM box_contents WHERE box_id = p_box_id AND product_id = p_product_id;
  ELSE
    INSERT INTO box_contents (box_id, product_id, quantity)
    VALUES (p_box_id, p_product_id, v_after)
    ON CONFLICT (box_id, product_id)
    DO UPDATE SET quantity = EXCLUDED.quantity, updated_at = NOW();
  END IF;

  SELECT name, ean INTO v_name, v_ean FROM products WHERE id = p_product_id;

  INSERT INTO storage_box_movements (box_id, product_id, product_name, product_ean, type, quantity, quantity_after, note, user_id, user_name)
  VALUES (p_box_id, p_product_id, v_name, v_ean, p_type, p_quantity, v_after, NULLIF(TRIM(p_note), ''), p_user_id, p_user_name);

  RETURN v_after;
END;
$$;

-- Roda com o dono da função (passa por RLS de box_contents/storage_box_movements),
-- mas só usuário logado pode chamar.
REVOKE ALL ON FUNCTION box_move(UUID, UUID, TEXT, INTEGER, TEXT, UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION box_move(UUID, UUID, TEXT, INTEGER, TEXT, UUID, TEXT) TO authenticated;

-- Recarrega o cache da API do Supabase para a função aparecer no supabase.rpc().
NOTIFY pgrst, 'reload schema';
