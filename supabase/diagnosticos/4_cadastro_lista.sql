-- SOMENTE LEITURA. Produtos em caixas que precisam de correção, com o que falta em cada um.
WITH itens AS (
  SELECT b.company_id, p.id, p.name, p.sku, p.ean, p.image, p.category, sum(bc.quantity) AS unidades,
    CASE WHEN b.company_id = (SELECT id FROM companies ORDER BY created_at LIMIT 1)
         THEN p.price ELSE s.price END AS preco,
    EXISTS (SELECT 1 FROM products d WHERE btrim(d.sku) = btrim(p.sku) AND btrim(p.sku) <> '' AND d.id <> p.id) AS sku_repetido
  FROM box_contents bc
  JOIN storage_boxes b ON b.id = bc.box_id
  JOIN products p ON p.id = bc.product_id
  LEFT JOIN product_company_stock s ON s.product_id = p.id AND s.company_id = b.company_id
  WHERE bc.quantity > 0
  GROUP BY b.company_id, p.id, s.price
), faltas AS (
  SELECT itens.*, concat_ws(', ',
    CASE WHEN coalesce(preco, 0) <= 0 THEN 'preço (fica fora do cardápio)' END,
    CASE WHEN btrim(coalesce(image, '')) = '' THEN 'foto'
         WHEN btrim(image) !~* '^https://[^/[:space:]]+[^[:space:]]*$' THEN 'foto sem https' END,
    CASE WHEN btrim(coalesce(sku, '')) = '' THEN 'SKU' WHEN sku_repetido THEN 'SKU repetido' END,
    CASE WHEN lower(btrim(coalesce(category, ''))) IN ('', 'geral') THEN 'categoria' END) AS corrigir
  FROM itens
)
SELECT coalesce(c.nome_fantasia, '(Sem loja)') AS loja, f.name AS produto, f.sku, f.ean, f.unidades, f.corrigir
FROM faltas f LEFT JOIN companies c ON c.id = f.company_id
WHERE f.corrigir <> ''
ORDER BY 1, (coalesce(f.preco, 0) <= 0) DESC, f.name;
