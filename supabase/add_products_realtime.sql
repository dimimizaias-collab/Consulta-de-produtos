-- ============================================================
-- Realtime do cadastro de produtos
-- Execute este script no SQL Editor do Supabase.
--
-- Publica as mudanças da tabela products para que um computador veja, sem refresh,
-- o que outro alterou (ex.: preço de venda enviado pela nota no Cadastro Rápido).
-- Não altera dados nem políticas: o Realtime entrega só as linhas que o usuário
-- já pode ler pela política de SELECT existente em products.
-- ============================================================

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'products'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE products;
  END IF;
END $$;

-- Conferir: deve listar a tabela products.
SELECT schemaname, tablename FROM pg_publication_tables
WHERE pubname = 'supabase_realtime' AND tablename = 'products';
