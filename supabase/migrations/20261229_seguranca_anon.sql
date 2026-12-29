-- ============================================================
-- Fecha o acesso de quem não fez login (papel anon). Muda só permissões, não altera dados.
-- Antes: backup e supabase/diagnosticos/1_seguranca_anon.sql (guarde o resultado).
-- Para desfazer: supabase/diagnosticos/desfazer_seguranca_anon.sql
-- ============================================================
BEGIN;

-- 1. Funções: tira a execução de PUBLIC e do anon. Tirar só de PUBLIC não basta, porque o
--    Supabase também dá permissão direta ao anon. Quem já executava como usuário logado ou
--    service_role continua (inclusive nas funções chamadas dentro de triggers).
DO $$
DECLARE
  f RECORD;
  v_auth BOOLEAN;
  v_service BOOLEAN;
BEGIN
  FOR f IN
    SELECT p.oid, p.oid::regprocedure AS assinatura
    FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.prokind = 'f'
      AND NOT EXISTS (SELECT 1 FROM pg_depend d
                      WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
  LOOP
    v_auth    := has_function_privilege('authenticated', f.oid, 'EXECUTE');
    v_service := has_function_privilege('service_role', f.oid, 'EXECUTE');
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f.assinatura);
    IF v_auth    THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f.assinatura); END IF;
    IF v_service THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f.assinatura); END IF;
  END LOOP;
END $$;

-- 2. Tabelas: o anon perde leitura e escrita, mesmo onde a política for aberta ou o RLS estiver
--    desligado. O app só lê tabelas depois do login (papel authenticated), que não muda.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon;

-- 3. Imagens (finance-images e demais buckets): políticas que valiam sem login passam a exigir
--    login para listar, enviar, trocar e apagar. A condição de cada política não muda.
--    Bucket público continua abrindo a imagem pelo link, então as telas não mudam.
DO $$
DECLARE
  p RECORD;
BEGIN
  FOR p IN
    SELECT policyname FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects'
      AND roles && ARRAY['public', 'anon']::name[]
  LOOP
    EXECUTE format('ALTER POLICY %I ON storage.objects TO authenticated', p.policyname);
  END LOOP;
END $$;

COMMIT;
