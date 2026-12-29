-- ============================================================
-- DESFAZER 20261229_seguranca_anon.sql. Devolve o acesso a quem FEZ LOGIN, se alguma tela
-- parar. Não reabre nada para quem está sem login: nenhuma tela do app precisa disso.
-- Rode só se houver problema. Não altera dados.
-- ============================================================
BEGIN;

-- 1. Funções que o app chama e as usadas dentro dos triggers (cardapio_publico fica de fora).
DO $$
DECLARE
  f RECORD;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure AS assinatura
    FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.prokind = 'f'
      AND p.proname IN (
        'box_move', 'get_next_category_sku', 'get_next_manufacturer_code',
        'get_next_distribution_manifest_number', 'get_next_distribution_manifest_number_for_supplier',
        'get_next_distribution_manifest_nfe_number',
        'ean8_with_check', 'review_note_items_with_uid', 'finance_codigo_letra')
  LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', f.assinatura);
  END LOOP;
END $$;

-- 2. Imagens do financeiro: recria só o que as telas usam (enviar e ler), com login.
DROP POLICY IF EXISTS "finance_images_select" ON storage.objects;
DROP POLICY IF EXISTS "finance_images_insert" ON storage.objects;
CREATE POLICY "finance_images_select" ON storage.objects
  FOR SELECT TO authenticated USING (bucket_id = 'finance-images');
CREATE POLICY "finance_images_insert" ON storage.objects
  FOR INSERT TO authenticated WITH CHECK (bucket_id = 'finance-images');

COMMIT;
