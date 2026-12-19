-- ============================================================
-- Notificações por usuário + Realtime (pedidos de impressão)
-- Execute este script no SQL Editor do Supabase.
--
-- 1) notifications ganha destinatário e remetente:
--    recipient_id  → hr_employees.id de quem deve ver o aviso (NULL = aviso geral, como
--                    o "Nota aprovada" de antes, que todo mundo vê)
--    sender_id / sender_name → quem gerou o aviso (ex.: quem pediu a impressão)
--    request_id    → pedido de impressão (tabela requests) a que o aviso se refere
-- 2) notifications e requests entram na publicação do Realtime: o aviso chega na hora para
--    o destinatário e a página Requisições se atualiza sozinha em todos os computadores.
-- Não apaga nem altera dados existentes.
-- ============================================================

ALTER TABLE notifications
  ADD COLUMN IF NOT EXISTS recipient_id UUID,
  ADD COLUMN IF NOT EXISTS sender_id    UUID,
  ADD COLUMN IF NOT EXISTS sender_name  TEXT,
  ADD COLUMN IF NOT EXISTS request_id   UUID;

CREATE INDEX IF NOT EXISTS idx_notifications_recipient
  ON notifications(recipient_id, created_at DESC);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'notifications'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE notifications;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'requests'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE requests;
  END IF;
END $$;

-- Conferir: deve listar notifications e requests.
SELECT schemaname, tablename FROM pg_publication_tables
WHERE pubname = 'supabase_realtime' AND tablename IN ('notifications', 'requests');
