-- ============================================================
-- Edição simultânea da nota por vários administradores
--
-- QUANDO RODAR: só DEPOIS de publicar a versão nova do app e de todos os computadores terem
-- recarregado a página. A partir daqui, uma versão antiga do app não consegue mais gravar os
-- itens da nota (mostra erro pedindo para atualizar), porque ela apagaria a edição dos outros.
--
-- Execute este script no SQL Editor do Supabase. Pode rodar mais de uma vez.
-- Para desfazer: veja o bloco no final.
-- ============================================================

BEGIN;

-- rev: sobe a cada gravação. O app só grava se a rev do banco ainda for a que ele leu; se outro
-- salvou antes, ele junta as mudanças e tenta de novo.
ALTER TABLE review_notes
  ADD COLUMN IF NOT EXISTS rev BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS rev_by_name TEXT;

-- Código fixo (uid) em cada item, para não depender da posição da linha. Mantém os existentes.
CREATE OR REPLACE FUNCTION review_note_items_with_uid(p_items JSONB)
RETURNS JSONB LANGUAGE sql VOLATILE SET search_path = public, pg_temp AS $$
  SELECT CASE WHEN jsonb_typeof(p_items) <> 'array' THEN p_items ELSE COALESCE((
    SELECT jsonb_agg(
      CASE
        WHEN jsonb_typeof(e.item) <> 'object' OR COALESCE(e.item->>'uid', '') <> '' THEN e.item
        ELSE e.item || jsonb_build_object('uid', gen_random_uuid()::text)
      END ORDER BY e.pos)
    FROM jsonb_array_elements(p_items) WITH ORDINALITY AS e(item, pos)
  ), '[]'::jsonb) END;
$$;

DROP TRIGGER IF EXISTS trg_review_notes_collab ON review_notes;

-- Notas que já existem.
UPDATE review_notes SET items = review_note_items_with_uid(items)
WHERE jsonb_typeof(items) = 'array'
  AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(items) AS e(item)
    WHERE jsonb_typeof(e.item) = 'object' AND COALESCE(e.item->>'uid', '') = ''
  );

CREATE OR REPLACE FUNCTION review_notes_collab_guard()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.items := review_note_items_with_uid(NEW.items);
    RETURN NEW;
  END IF;

  IF NEW.items IS DISTINCT FROM OLD.items THEN
    IF NEW.rev <> OLD.rev + 1 THEN
      RAISE EXCEPTION 'O app foi atualizado. Recarregue a página (Ctrl+F5) para continuar editando esta nota.';
    END IF;
    NEW.items := review_note_items_with_uid(NEW.items);
  ELSIF NEW.rev = OLD.rev AND (
    NEW.status, NEW.approved, NEW.company_id, NEW.supplier_id, NEW.supplier_name, NEW.note_number,
    NEW.received_date, NEW.order_date, NEW.file_name, NEW.distribution_status, NEW.original_nfe_xml
  ) IS DISTINCT FROM (
    OLD.status, OLD.approved, OLD.company_id, OLD.supplier_id, OLD.supplier_name, OLD.note_number,
    OLD.received_date, OLD.order_date, OLD.file_name, OLD.distribution_status, OLD.original_nfe_xml
  ) THEN
    NEW.rev := OLD.rev + 1; -- mudança feita fora da tela da nota (ex.: aprovar pela lista)
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER trg_review_notes_collab
  BEFORE INSERT OR UPDATE ON review_notes
  FOR EACH ROW EXECUTE FUNCTION review_notes_collab_guard();

-- Travas de edição do modo antigo que tenham ficado abertas.
UPDATE review_notes SET locked_by_id = NULL, locked_by_name = NULL, locked_at = NULL WHERE locked_at IS NOT NULL;

COMMIT;

-- PARA DESFAZER (volta ao modo "um por vez"):
--   DROP TRIGGER IF EXISTS trg_review_notes_collab ON review_notes;
--   ALTER TABLE review_notes DROP COLUMN IF EXISTS rev, DROP COLUMN IF EXISTS rev_by_name;
--   DROP FUNCTION IF EXISTS review_notes_collab_guard();
--   DROP FUNCTION IF EXISTS review_note_items_with_uid(JSONB);
-- e todos recarregam a página.
