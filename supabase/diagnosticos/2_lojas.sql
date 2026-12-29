-- SOMENTE LEITURA. Lojas cadastradas e o que cada uma tem em caixas.
-- "padrao" = a mais antiga, cujo preço fica em products.price. A linha "(Sem loja)" são caixas não atribuídas.
SELECT c.id, coalesce(c.nome_fantasia, '(Sem loja)') AS loja, c.address AS endereco,
       coalesce(c.id = (SELECT id FROM companies ORDER BY created_at LIMIT 1), false) AS padrao,
       count(DISTINCT b.id) AS caixas,
       count(DISTINCT bc.product_id) AS produtos,
       coalesce(sum(bc.quantity), 0) AS unidades
FROM companies c
FULL JOIN storage_boxes b ON b.company_id = c.id
LEFT JOIN box_contents bc ON bc.box_id = b.id AND bc.quantity > 0
GROUP BY c.id, c.nome_fantasia, c.address, c.created_at
ORDER BY c.created_at NULLS LAST;
