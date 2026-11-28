-- ============================================================
-- Número de leitura das caixas (EAN-8, só dígitos) — vai no código de barras da
-- etiqueta, igual aos produtos. Faixa interna "2xxxxxxC" (prefixo 2 é de uso
-- interno no padrão GS1, não colide com EAN de produto de mercado).
-- Execute no SQL Editor do Supabase ANTES do Redeploy
-- (depois de 20261128_estoque_por_loja.sql).
-- ============================================================

CREATE OR REPLACE FUNCTION ean8_with_check(base7 TEXT) RETURNS TEXT AS $$
DECLARE
  s INT := 0;
  i INT;
BEGIN
  FOR i IN 1..7 LOOP
    s := s + substr(base7, i, 1)::INT * CASE WHEN i % 2 = 1 THEN 3 ELSE 1 END;
  END LOOP;
  RETURN base7 || ((10 - s % 10) % 10)::TEXT;
END;
$$ LANGUAGE plpgsql IMMUTABLE;

CREATE SEQUENCE IF NOT EXISTS storage_box_scan_seq;

ALTER TABLE storage_boxes ADD COLUMN IF NOT EXISTS scan_code TEXT;

-- Caixas que já existem recebem número na ordem em que foram criadas.
DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN SELECT id FROM storage_boxes WHERE scan_code IS NULL ORDER BY created_at, code LOOP
    UPDATE storage_boxes
      SET scan_code = ean8_with_check('2' || lpad(nextval('storage_box_scan_seq')::TEXT, 6, '0'))
      WHERE id = r.id;
  END LOOP;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS storage_boxes_scan_code_key ON storage_boxes(scan_code);

-- Caixa nova ganha o próximo número automaticamente.
CREATE OR REPLACE FUNCTION storage_boxes_set_scan_code() RETURNS trigger AS $$
BEGIN
  IF NEW.scan_code IS NULL THEN
    NEW.scan_code := ean8_with_check('2' || lpad(nextval('storage_box_scan_seq')::TEXT, 6, '0'));
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS storage_boxes_set_scan_code_trg ON storage_boxes;
CREATE TRIGGER storage_boxes_set_scan_code_trg
  BEFORE INSERT ON storage_boxes
  FOR EACH ROW EXECUTE FUNCTION storage_boxes_set_scan_code();
