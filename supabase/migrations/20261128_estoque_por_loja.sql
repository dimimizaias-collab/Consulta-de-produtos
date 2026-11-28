-- ============================================================
-- Estoque por loja: prateleiras, caixas e blocos da planta passam a ter empresa.
-- Execute este script no SQL Editor do Supabase ANTES do Redeploy.
--
-- Registros antigos ficam com company_id NULL ("Sem loja") e só aparecem para o
-- admin em "Todas as empresas", que atribui a loja de cada prateleira/caixa pelo app.
-- ============================================================

ALTER TABLE shelves       ADD COLUMN IF NOT EXISTS company_id UUID REFERENCES companies(id) ON DELETE SET NULL;
ALTER TABLE storage_boxes ADD COLUMN IF NOT EXISTS company_id UUID REFERENCES companies(id) ON DELETE SET NULL;
ALTER TABLE floor_blocks  ADD COLUMN IF NOT EXISTS company_id UUID REFERENCES companies(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS shelves_company_idx       ON shelves(company_id);
CREATE INDEX IF NOT EXISTS storage_boxes_company_idx ON storage_boxes(company_id);
CREATE INDEX IF NOT EXISTS floor_blocks_company_idx  ON floor_blocks(company_id);

-- Código da caixa passa a ser único por loja (cada loja pode ter a sua CX-001).
ALTER TABLE storage_boxes DROP CONSTRAINT IF EXISTS storage_boxes_code_key;
CREATE UNIQUE INDEX IF NOT EXISTS storage_boxes_company_code_key
  ON storage_boxes (COALESCE(company_id, '00000000-0000-0000-0000-000000000000'::uuid), code);

-- Caixa em prateleira herda sempre a loja da prateleira.
CREATE OR REPLACE FUNCTION storage_boxes_sync_company() RETURNS trigger AS $$
BEGIN
  IF NEW.shelf_id IS NOT NULL THEN
    SELECT company_id INTO NEW.company_id FROM shelves WHERE id = NEW.shelf_id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS storage_boxes_sync_company_trg ON storage_boxes;
CREATE TRIGGER storage_boxes_sync_company_trg
  BEFORE INSERT OR UPDATE OF shelf_id, company_id ON storage_boxes
  FOR EACH ROW EXECUTE FUNCTION storage_boxes_sync_company();

-- Prateleira trocou de loja → caixas e bloco da planta vão junto.
CREATE OR REPLACE FUNCTION shelves_cascade_company() RETURNS trigger AS $$
BEGIN
  IF NEW.company_id IS DISTINCT FROM OLD.company_id THEN
    UPDATE storage_boxes SET company_id = NEW.company_id WHERE shelf_id = NEW.id;
    UPDATE floor_blocks  SET company_id = NEW.company_id WHERE shelf_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS shelves_cascade_company_trg ON shelves;
CREATE TRIGGER shelves_cascade_company_trg
  AFTER UPDATE OF company_id ON shelves
  FOR EACH ROW EXECUTE FUNCTION shelves_cascade_company();
