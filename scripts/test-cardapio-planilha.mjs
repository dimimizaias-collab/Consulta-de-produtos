// Testes da leitura da planilha do cardápio, com um .xlsx de verdade em memória.
// Rodar: node scripts/test-cardapio-planilha.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import * as XLSX from 'xlsx';
const js = ts.transpile(readFileSync(new URL('../lib/cardapioPlanilha.ts', import.meta.url), 'utf8'), { module: 'ESNext', target: 'ES2022' });
const { lerPlanilhaCardapio, lerPreco } = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));

const id = n => `0000000${n}-0000-4000-8000-000000000000`;
const xlsx = linhas => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(linhas), 'Produtos');
  const lido = XLSX.read(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }), { type: 'array' });
  return lerPlanilhaCardapio(XLSX.utils.sheet_to_json(lido.Sheets.Produtos, { header: 1, raw: true, defval: null, blankrows: true }));
};
const CAB = ['id', 'Nome', 'Categoria', 'Preço final', 'Publicar?'];

{ // caminho normal, com linha de título, linha vazia e colunas extras do cadastro
  const r = xlsx([['Revisão'], ['ID', 'Nome', 'Nome no cardápio', 'Preço geral', 'Preço Final', 'CATEGORIA', 'Publicar?'],
    [id(1), 'COPO 300', ' Copo  300 ml ', 1, 9.9, 'Copos', 'Sim'], [null], [id(2).toUpperCase(), 'x', 'Prato', 1, null, null, 'não'],
    [id(3), 'x', 'Jarra', 1, 0, 'Copos', null]]);
  assert.deepEqual(r.erros, []);
  assert.equal(r.colunas.nome, 'Nome no cardápio');
  assert.deepEqual(r.itens, [
    { linha: 3, id: id(1), nome: 'Copo 300 ml', categoria: 'Copos', publicar: true, preco: 9.9 },
    { linha: 5, id: id(2), nome: 'Prato', categoria: null, publicar: false, preco: null },
    { linha: 6, id: id(3), nome: 'Jarra', categoria: 'Copos', publicar: false, preco: null }]);
}
{ // erros, com o número da linha do Excel
  const r = xlsx([CAB, ['abc', 'A', '', 1, 'sim'], [id(1), '', '', 1, 'sim'], [id(1), 'B', '', 1, 'talvez'],
    [id(2), 'C', '', 'dez', 'não'], [id(3), 'D', '', null, 'sim'], [id(4), 'E', '', -1, 'não'], [null, 'F', '', 1, 'sim']]);
  assert.deepEqual(r.erros.map(e => [e.linha, e.mensagem.split(':')[0]]), [[2, 'id inválido'], [3, 'sem nome'],
    [4, 'id repetido (também na linha 3)'], [4, '"Publicar?" deve ser sim ou não'], [5, 'preço inválido'],
    [6, 'publicar = sim, mas sem preço'], [7, 'preço inválido'], [8, 'sem id']]);
}
assert.match(xlsx([CAB.slice(0, 3).concat('Publicar?')]).erros[0].mensagem, /Preço final/);
assert.match(xlsx([['a', 'b']]).erros[0].mensagem, /títulos/);
assert.match(xlsx([[...CAB, 'nome'], [id(1)]]).erros[0].mensagem, /mais de uma vez/);
assert.match(xlsx([CAB]).erros[0].mensagem, /nenhum produto/);
assert.deepEqual(['9,90', 'R$ 1.234,50', '9.9', 3 * 1.1, '', 0, '1.234', '9,999', 9.999, 'abc', 1e6, true].map(lerPreco),
  [9.9, 1234.5, 9.9, 3.3, null, 0, undefined, undefined, undefined, undefined, undefined, undefined]);
console.log('planilha ok');
