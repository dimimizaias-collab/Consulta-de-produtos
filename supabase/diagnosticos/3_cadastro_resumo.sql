-- SOMENTE LEITURA. Por loja: quantos produtos em caixas estão sem preço, foto, SKU ou categoria.
WITH itens AS (
  SELECT DISTINCT b.company_id, p.id, p.sku, p.image, p.category,
    CASE WHEN b.company_id = (SELECT id FROM companies ORDER BY created_at LIMIT 1)
         THEN p.price ELSE s.price END AS preco,
    EXISTS (SELECT 1 FROM products d WHERE btrim(d.sku) = btrim(p.sku) AND btrim(p.sku) <> '' AND d.id <> p.id) AS sku_repetido
  FROM box_contents bc
  JOIN storage_boxes b ON b.id = bc.box_id
  JOIN products p ON p.id = bc.product_id
  LEFT JOIN product_company_stock s ON s.product_id = p.id AND s.company_id = b.company_id
  WHERE bc.quantity > 0
)
SELECT coalesce(c.nome_fantasia, '(Sem loja)') AS loja,
       count(*) AS produtos_em_caixas,
       count(*) FILTER (WHERE coalesce(preco, 0) <= 0) AS sem_preco,
       count(*) FILTER (WHERE btrim(coalesce(image, '')) = '') AS sem_foto,
       count(*) FILTER (WHERE btrim(coalesce(image, '')) <> '' AND btrim(image) !~* '^https://[^/[:space:]]+[^[:space:]]*$') AS foto_sem_https,
       count(*) FILTER (WHERE btrim(coalesce(sku, '')) = '') AS sem_sku,
       count(*) FILTER (WHERE sku_repetido) AS sku_repetido,
       count(*) FILTER (WHERE lower(btrim(coalesce(category, ''))) IN ('', 'geral')) AS sem_categoria
FROM itens LEFT JOIN companies c ON c.id = itens.company_id
GROUP BY c.id, c.nome_fantasia
ORDER BY 1;
