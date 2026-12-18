-- ============================================================
-- Estado por item da nota (edição por item + conferência + Realtime)
-- Execute este script no SQL Editor do Supabase.
--
-- Cada linha é um item de review_notes.items (chave: note_id + item_idx).
-- Os dados do produto (preço, custo, conversão, vínculo) continuam no JSON da nota;
-- esta tabela guarda só o que é de cada item em separado: lock de edição, envio para
-- conferência, falta/sobra, checks e flags de divergência.
-- ============================================================

CREATE TABLE IF NOT EXISTS review_note_items (
  note_id         TEXT        NOT NULL REFERENCES review_notes(id) ON DELETE CASCADE,  -- review_notes.id é TEXT
  item_idx        INTEGER     NOT NULL,
  -- 'edicao' = em edição pelo admin; 'conferencia' = enviado, aberto a níveis inferiores
  stage           TEXT        NOT NULL DEFAULT 'edicao' CHECK (stage IN ('edicao', 'conferencia')),
  -- Lock de edição por item (mesmo TTL/heartbeat do lock de nota)
  locked_by_id    UUID        REFERENCES hr_employees(id) ON DELETE SET NULL,
  locked_by_name  TEXT,
  locked_at       TIMESTAMPTZ,
  -- Envio para conferência
  sent_by_name    TEXT,
  sent_at         TIMESTAMPTZ,
  -- Conferência (níveis inferiores)
  discrepancy     JSONB,                                   -- { type: 'falta'|'sobra', qty, missingAll, obs }
  check_box       BOOLEAN     NOT NULL DEFAULT FALSE,      -- Conf. caixa
  check_shelf     BOOLEAN     NOT NULL DEFAULT FALSE,      -- Conf. prateleira / estoque físico
  observation     JSONB,                                   -- observação do item (já existente)
  -- Divergências de preço/conversão sinalizadas pela conferência e resolvidas pelo admin
  -- [{ tipo: 'preco'|'conversao', texto, por, em, resolvida, resolvida_por, resolvida_em }]
  flags           JSONB       NOT NULL DEFAULT '[]'::jsonb,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (note_id, item_idx)
);

CREATE INDEX IF NOT EXISTS idx_review_note_items_stage ON review_note_items(note_id, stage);

ALTER TABLE review_note_items ENABLE ROW LEVEL SECURITY;

-- Leitura para qualquer usuário autenticado (necessário para o Realtime entregar as linhas).
DROP POLICY IF EXISTS "review_note_items_select" ON review_note_items;
CREATE POLICY "review_note_items_select" ON review_note_items
  FOR SELECT USING (auth.role() = 'authenticated');

-- Escrita: autenticados. A restrição por papel (conferência só mexe em falta/sobra/checks/flags)
-- é aplicada no app e deve ser reforçada por trigger antes de liberar para os níveis inferiores.
DROP POLICY IF EXISTS "review_note_items_write" ON review_note_items;
CREATE POLICY "review_note_items_write" ON review_note_items
  FOR ALL USING (auth.role() = 'authenticated') WITH CHECK (auth.role() = 'authenticated');

-- Realtime: publica as mudanças da tabela. REPLICA IDENTITY FULL deixa o filtro por note_id
-- funcionar também em UPDATE e DELETE.
ALTER TABLE review_note_items REPLICA IDENTITY FULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'review_note_items'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE review_note_items;
  END IF;
END $$;
