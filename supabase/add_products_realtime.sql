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
  -- Estoque & Preço por loja: é o que a lista e o cadastro mostram quando o cabeçalho está
  -- numa loja que não é a empresa padrão.
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'product_company_stock'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE product_company_stock;
  END IF;
END $$;

-- Conferir: deve listar products e product_company_stock.
SELECT schemaname, tablename FROM pg_publication_tables
WHERE pubname = 'supabase_realtime' AND tablename IN ('products', 'product_company_stock');
