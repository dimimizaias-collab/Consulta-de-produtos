-- SOMENTE LEITURA. Produtos nas caixas da SUPREMO DO R$1,99 e o possível cadastro duplicado de cada um.
-- Uma linha por candidato; produto sem candidato aparece uma vez, com as colunas dup_ vazias.
WITH loja AS (
  SELECT '6c3c13bf-c99c-47fe-8da0-e94c855dc0c7'::uuid AS id
), base AS MATERIALIZED (
  SELECT p.id, p.name, p.ean, p.sku, p.composicao, p.category, p.price AS preco_geral,
         -- A loja mais antiga é a padrão e usa o preço geral; as outras têm preço próprio.
         CASE WHEN (SELECT id FROM loja) = (SELECT id FROM companies ORDER BY created_at LIMIT 1)
              THEN p.price ELSE s.price END AS preco_loja,
         -- Minúsculas, sem acentos e sem nenhum espaço.
         regexp_replace(normalize(lower(p.name), NFD), '[\u0300-\u036f[:space:]\u00a0]', '', 'g') AS nome_chave,
         p.location = 'Não atribuído' AND p.brand = 'Geral' AND p.category = 'Geral' AS padrao_da_caixa
  FROM products p
  LEFT JOIN product_company_stock s ON s.product_id = p.id AND s.company_id = (SELECT id FROM loja)
), saldo AS MATERIALIZED (
  SELECT bc.product_id, sum(bc.quantity) AS qtd, count(*) AS caixas
  FROM box_contents bc
  JOIN storage_boxes b ON b.id = bc.box_id
  WHERE b.company_id = (SELECT id FROM loja) AND bc.quantity > 0
  GROUP BY bc.product_id
), eans AS MATERIALIZED (
  -- EAN principal e adicionais, só dígitos e sem zeros à esquerda.
  SELECT DISTINCT product_id, chave
  FROM (
    SELECT id AS product_id, ltrim(regexp_replace(ean, '\D', '', 'g'), '0') AS chave FROM products
    UNION ALL
    SELECT product_id, ltrim(regexp_replace(ean, '\D', '', 'g'), '0') FROM product_ean_codes
  ) e
  WHERE chave <> ''
), por_ean AS MATERIALIZED (
  SELECT DISTINCT a.product_id, b.product_id AS dup_id
  FROM saldo
  JOIN eans a ON a.product_id = saldo.product_id
  JOIN eans b ON b.chave = a.chave AND b.product_id <> a.product_id
), pares AS (
  SELECT product_id, dup_id, 'EAN igual' AS achado_por FROM por_ean
  UNION ALL
  -- Nome só entra quando nenhum EAN bateu.
  SELECT x.id, y.id,
         CASE WHEN EXISTS (SELECT 1 FROM eans WHERE product_id = x.id)
               AND EXISTS (SELECT 1 FROM eans WHERE product_id = y.id)
              THEN 'nome igual, EAN diferente (conferir)' ELSE 'nome igual' END
  FROM saldo
  JOIN base x ON x.id = saldo.product_id
  JOIN base y ON y.nome_chave = x.nome_chave AND y.id <> x.id
  WHERE x.nome_chave <> ''
    AND NOT EXISTS (SELECT 1 FROM por_ean e WHERE e.product_id = x.id)
)
SELECT p.id, p.name AS nome, p.ean, p.sku, p.composicao, p.category AS categoria,
       p.preco_geral, p.preco_loja, saldo.qtd AS quantidade_total, saldo.caixas,
       CASE WHEN p.padrao_da_caixa THEN 'provável' ELSE 'não' END AS criado_pela_caixa,
       coalesce(pares.achado_por, 'nenhum candidato') AS achado_por,
       count(d.id) OVER (PARTITION BY p.id) AS candidatos,
       CASE WHEN count(d.id) OVER (PARTITION BY p.id) > 1 THEN 'MAIS DE UM' END AS alerta,
       d.id AS dup_id, d.name AS dup_nome, d.ean AS dup_ean, d.sku AS dup_sku, d.category AS dup_categoria,
       d.preco_geral AS dup_preco_geral, d.preco_loja AS dup_preco_loja,
       sd.qtd AS dup_quantidade_em_caixas
FROM saldo
JOIN base p ON p.id = saldo.product_id
LEFT JOIN pares ON pares.product_id = p.id
LEFT JOIN base d ON d.id = pares.dup_id
LEFT JOIN saldo sd ON sd.product_id = d.id
ORDER BY (d.id IS NULL), p.name, p.id, d.name, d.id;
