// Rodar: node cardapio/pedido.test.mjs
import assert from 'node:assert/strict';
import * as P from './site/pedido.js';
const bruto = (codigo, preco, disponivel = 5, x = {}) => ({ codigo, nome: ` ${codigo}  nome `, preco, disponivel, categoria: 'Copos', foto: null, ...x });
const lista = P.lerProdutos({ produtos: [bruto('A', 7.9), bruto('B', 0.1, 10), bruto('C', 14.35, 3, { foto: 'javascript:x', especificacoes: [{ nome: 'Cor' }, { nome: 'Cor', valor: 'Azul' }] }),
  bruto('D', 0), bruto('E', 5, 0), null, { codigo: 'F' }] });
assert.deepEqual(lista.map(p => p.codigo), ['A', 'B', 'C']);
assert.equal(lista[0].nome, 'A Nome');
assert.equal(lista[2].fotos.length, 0);
assert.deepEqual([P.lerProdutos({ produtos: [bruto('G', 1, 5, { marca: ' Rainha ', detalhe: 'Vidro' })] })[0]].map(p => [p.marca, p.composicao]), [['Rainha', 'Vidro']]);
assert.equal(lista[0].marca, '');
assert.deepEqual(lista[2].especificacoes, [{ nome: 'Cor', valor: 'Azul' }]);
assert.throws(() => P.lerProdutos({ erro: 'x' }));
assert.deepEqual(['PANELA DE PRESSÃO 4,5L', '  óleo  de coco 500ML', 'POTE C/TAMPA', 'GUARDA-CHUVA', "COPO D'ÁGUA", 'LÂMPADA led 9W (BRANCA)'].map(P.titulo),
  ['Panela De Pressão 4,5L', 'Óleo De Coco 500ML', 'Pote C/Tampa', 'Guarda-chuva', "Copo D'água", 'Lâmpada LED 9W (Branca)']);
assert.deepEqual([{ foto: 'https://a/1' }, { foto: 'https://a/1', fotos: ['https://a/1', 'https://a/2', 'https://a/2', 'http://a/3', null] }, { fotos: [] }]
  .map(x => P.lerProdutos({ produtos: [bruto('F', 1, 5, x)] })[0].fotos), [['https://a/1'], ['https://a/1', 'https://a/2'], []]);
assert.equal(lista[0].subcategoria, '');
// Promoção: o carrinho soma o preço promocional; "de" só aparece se for maior.
const promo = P.lerProdutos({ produtos: [bruto('P', 9.9, 5, { preco_de: 12 }), bruto('Q', 9.9, 5, { preco_de: 9.9 }), bruto('R', 9.9, 5, { preco_de: null })] });
assert.deepEqual(promo.map(p => [p.preco, p.precoDe]), [[990, 1200], [990, 0], [990, 0]]);
assert.equal(P.somar(P.itensDoCarrinho({ P: 2 }, promo)), 1980);
const subs = P.lerProdutos({ produtos: [bruto('H', 1), bruto('I', 1, 5, { subcategoria: 'Vidro' }), bruto('J', 1, 5, { subcategoria: ' Água ' }), bruto('K', 1, 5, { subcategoria: 'Vidro' })] });
assert.deepEqual(P.agrupar(subs, 'subcategoria', '').map(([s, l]) => [s, l.map(p => p.codigo)]), [['Água', ['J']], ['Vidro', ['I', 'K']], ['', ['H']]]);

assert.deepEqual(P.conferirCarrinho({ A: 9, B: 2, Z: 1, C: 0, 'x': 'abc' }, lista), { carrinho: { A: 5, B: 2 }, removidos: 1, reduzidos: 1 });
assert.deepEqual(P.conferirCarrinho(null, lista).carrinho, {});
const itens = P.itensDoCarrinho({ A: 2, B: 3 }, lista);
assert.equal(P.somar(itens), 1610); // 0,1 x 3 sem erro de arredondamento
assert.equal(P.reais(123450), 'R$ 1.234,50');

const casa = { nome: 'Ana', telefone: '(11) 91234-5678', entrega: 'casa', rua: 'Rua X, 10', bairro: 'Centro' };
assert.deepEqual(P.validar(casa, 2000, 2000), {});
assert.deepEqual(P.validar(casa, 1999, 2000), { minimo: 'Faltam R$ 0,01 para o pedido mínimo de entrega.' });
assert.deepEqual(P.validar({ nome: 'Ana', telefone: '11 2345-6789', entrega: 'loja' }, 100, 2000), {});
assert.deepEqual(Object.keys(P.validar({ nome: ' ' }, 100, 2000)), ['nome', 'telefone', 'entrega']);
assert.deepEqual(Object.keys(P.validar({ nome: 'A', telefone: '5511912345678', entrega: 'casa' }, 9999, 2000)), ['rua', 'bairro']);

const m = P.mensagem(itens, { ...casa, complemento: 'Ap 1', observacao: 'Sem\nsacola' }, 'Av. Y, 1');
assert.equal(m, '*Pedido pelo cardápio*\nNome: Ana\nTelefone: 11912345678\n\n2x A Nome (A): R$ 15,80\n3x B Nome (B): R$ 0,30\n\n*Total dos produtos: R$ 16,10*\n\n'
  + '*Receber em casa*\nEndereço: Rua X, 10, Centro\nComplemento: Ap 1\nEntrega paga por mim, valor a combinar.\n\nObservação: Sem sacola');
assert.match(P.mensagem(itens, { nome: 'Ana', entrega: 'loja', rua: 'antiga' }, 'Av. Y, 1'), /\*Retirar na loja\*\nAv\. Y, 1$/);
assert.equal(P.mensagemPedido({ numero: 7, tipo: 'loja', total: 15.8, itens: [{ nome: 'COPO', quantidade: 2 }] }, 'https://x/#pedido=a'),
  '*Pedido nº 7*\n2x Copo\n\nTotal dos produtos: R$ 15,80\nRetirar na loja\n\nAcompanhar: https://x/#pedido=a');
assert.deepEqual([P.passos('casa')[3], P.passos('loja')[3]], ['entrega', 'pronto']);
const hs = { abre: { 1: ['09:30', '18:00'], 5: ['09:30', '18:00'], 6: ['09:30', '17:00'] }, fechadoEm: ['2027-01-01'] };
const em = t => P.situacao(hs, new Date(`${t}:00-03:00`)); // 28/12/2026 é segunda; 01/01/2027, sexta
assert.deepEqual(['2026-12-28T09:29', '2026-12-28T09:30', '2026-12-28T17:59', '2026-12-28T18:00', '2027-01-01T10:00', '2027-01-02T17:00', '2026-12-27T23:30'].map(em),
  ['Fechado, abre hoje às 09:30', 'Aberto até 18:00', 'Aberto até 18:00', 'Fechado, abre sábado às 09:30', 'Fechado, abre amanhã às 09:30', 'Fechado, abre segunda às 09:30', 'Fechado, abre amanhã às 09:30']);
const url = new URL(P.linkWhatsapp('5511', 'a & b\n#ç'));
assert.equal(url.pathname, '/5511'); assert.equal(url.searchParams.get('text'), 'a & b\n#ç');
console.log('pedido ok');
