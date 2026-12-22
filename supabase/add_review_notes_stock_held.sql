-- ============================================================
-- Faltas da nota: estoque segurado até o item ser encontrado
--
-- Execute este script no SQL Editor do Supabase. Pode rodar mais de uma vez.
-- Sem ele o app continua lançando a quantidade cheia nas faltas parciais, como antes.
--
-- stock_held: o que deixou de entrar no estoque na aprovação, por item e por loja
--   { "<uid do item>": { "<company_id>": { "w": segurado na aprovação, "h": ainda segurado } } }
-- NULL = nota aprovada antes deste controle (o app não recalcula o estoque dela).
-- ============================================================
ALTER TABLE review_notes ADD COLUMN IF NOT EXISTS stock_held JSONB;

-- Faz a API do Supabase enxergar a coluna nova na hora.
NOTIFY pgrst, 'reload schema';
