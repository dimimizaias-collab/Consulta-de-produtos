-- SOMENTE LEITURA. O que o papel anon (sem login) alcança. Não mostra dados das tabelas.
WITH tab AS (
  SELECT c.oid, c.relname, c.relkind, c.relrowsecurity AS rls, c.reloptions,
         concat_ws(',',
           CASE WHEN has_table_privilege('anon', c.oid, 'SELECT') THEN 'SELECT' END,
           CASE WHEN has_table_privilege('anon', c.oid, 'INSERT') THEN 'INSERT' END,
           CASE WHEN has_table_privilege('anon', c.oid, 'UPDATE') THEN 'UPDATE' END,
           CASE WHEN has_table_privilege('anon', c.oid, 'DELETE') THEN 'DELETE' END) AS grants_anon
  FROM pg_class c
  WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r','p','v','m')
), pol AS (
  SELECT schemaname, tablename,
         string_agg(format('%s [%s] para %s: using=%s check=%s', policyname, cmd,
                           array_to_string(roles, '/'), coalesce(qual, '-'), coalesce(with_check, '-')),
                    ' || ' ORDER BY policyname) AS politicas
  FROM pg_policies WHERE schemaname IN ('public', 'storage') GROUP BY 1, 2
)
SELECT '1 funcao' AS secao, p.oid::regprocedure::text AS item,
       format('anon executa=%s | security definer=%s | trigger=%s | permissoes=%s',
              has_function_privilege('anon', p.oid, 'EXECUTE'), p.prosecdef,
              p.prorettype = 'trigger'::regtype, coalesce(p.proacl::text, 'padrao (PUBLIC executa)')) AS detalhe
FROM pg_proc p
WHERE p.pronamespace = 'public'::regnamespace
  AND NOT EXISTS (SELECT 1 FROM pg_depend d
                  WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
UNION ALL
SELECT CASE WHEN relkind IN ('v','m') THEN '2 view' ELSE '3 tabela' END, relname,
       format('RLS=%s | grants anon=%s | opcoes=%s | politicas: %s', rls,
              coalesce(nullif(grants_anon, ''), 'nenhum'), coalesce(reloptions::text, '-'),
              coalesce(pol.politicas, 'nenhuma'))
FROM tab LEFT JOIN pol ON pol.schemaname = 'public' AND pol.tablename = tab.relname
UNION ALL
SELECT '4 storage', schemaname || '.' || tablename, politicas FROM pol WHERE schemaname = 'storage'
UNION ALL
SELECT '5 bucket', id, format('publico=%s', public) FROM storage.buckets
ORDER BY 1, 2;
