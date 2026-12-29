import { CONFIG } from './config.js';
import { agrupar, conferirCarrinho, itensDoCarrinho, lerProdutos, linkWhatsapp, mensagem, reais, semAcento, somar, validar } from './pedido.js';

const $ = id => document.getElementById(id);
/** Cria um elemento; textos vão sempre como texto, nunca como HTML. */
function el(tag, props = {}, ...filhos) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...filhos.filter(f => f !== null && f !== undefined && f !== ''));
  return e;
}

const CHAVE = 'cardapio-carrinho';
const ATUALIZAR_MS = 3 * 60_000;
let produtos = [];
let carrinho = {};
try { carrinho = JSON.parse(localStorage.getItem(CHAVE)) ?? {}; } catch {}
let categoria = '';
let subcategoria = null; // null = todas; '' = os sem subcategoria
let atualizadoEm = 0;
let tentouEnviar = false;
const form = $('dados');

// ── Carrinho ──
const seletores = new Set(); // controles de quantidade na tela, para atualizar sem redesenhar a lista

function mudar(codigo, quantidade) {
  if (quantidade > 0) carrinho[codigo] = quantidade; else delete carrinho[codigo];
  $('aviso').hidden = true;
  aoMudarCarrinho();
}
function aoMudarCarrinho() {
  try { localStorage.setItem(CHAVE, JSON.stringify(carrinho)); } catch {}
  for (const s of seletores) if (s.raiz.isConnected) s.desenhar(); else seletores.delete(s);
  const itens = itensDoCarrinho(carrinho, produtos);
  const n = itens.reduce((t, i) => t + i.quantidade, 0);
  $('abrir-pedido').hidden = n === 0;
  $('barra-itens').textContent = n === 1 ? '1 item' : `${n} itens`;
  $('barra-total').textContent = reais(somar(itens));
  if ($('pedido').open) n ? desenharPedido() : $('pedido').close();
}

function seletor(p) {
  const raiz = el('div', { className: 'quantidade' });
  const desenhar = () => {
    const q = carrinho[p.codigo] ?? 0;
    const foco = raiz.contains(document.activeElement) ? document.activeElement.dataset.acao : null;
    if (!q) {
      const b = el('button', { type: 'button', textContent: 'Adicionar', onclick: () => mudar(p.codigo, 1) });
      b.setAttribute('aria-label', `Adicionar ${p.nome}`);
      b.dataset.acao = 'mais';
      raiz.replaceChildren(b);
    } else {
      const botao = (acao, texto, rotulo, valor, disabled) => {
        const b = el('button', { type: 'button', textContent: texto, disabled, onclick: () => mudar(p.codigo, valor) });
        b.setAttribute('aria-label', rotulo);
        b.dataset.acao = acao;
        return b;
      };
      raiz.replaceChildren(el('div', { className: 'passo' },
        botao('menos', '−', `Tirar um: ${p.nome}`, q - 1, false),
        el('output', { textContent: q }),
        botao('mais', '+', `Mais um: ${p.nome}`, q + 1, q >= p.disponivel)));
    }
    if (foco) (raiz.querySelector(`[data-acao=${foco}]:not(:disabled)`) ?? raiz.querySelector('button')).focus();
  };
  seletores.add({ raiz, desenhar });
  desenhar();
  return raiz;
}

// ── Lista ──
function foto(p) {
  const caixa = el('span', { className: p.foto ? 'foto' : 'foto vazia' });
  if (p.foto) {
    const img = el('img', { alt: '', loading: 'lazy', decoding: 'async', src: p.foto });
    img.onerror = () => { img.remove(); caixa.classList.add('vazia'); };
    caixa.append(img);
  }
  caixa.append(el('span', { className: 'etiqueta', textContent: reais(p.preco) }));
  return caixa;
}
const tituloCategoria = c => (c === 'Geral' ? 'Outros produtos' : c);

function cartao(p) {
  return el('li', {},
    el('button', { type: 'button', className: 'ver', onclick: () => abrirProduto(p) }, foto(p), el('span', { className: 'nome', textContent: p.nome })),
    p.disponivel <= 3 ? el('span', { className: 'poucos', textContent: p.disponivel === 1 ? 'Só 1 disponível' : `Só ${p.disponivel} disponíveis` }) : null,
    seletor(p));
}

/** Botões de uma linha de filtro; opcoes = [[valor, texto]]. */
function desenharFiltro(nav, opcoes, atual, escolher) {
  nav.replaceChildren(...opcoes.map(([valor, texto]) => {
    const b = el('button', { type: 'button', textContent: texto, onclick: () => {
      escolher(valor);
      desenharLista();
      scrollTo({ top: Math.min(scrollY, document.querySelector('.topo').offsetHeight) });
      const novo = nav.querySelector('[aria-pressed=true]');
      novo?.focus({ preventScroll: true });
      novo?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    } });
    b.setAttribute('aria-pressed', String(valor === atual));
    return b;
  }));
}
const grade = lista => el('ul', { className: 'grade' }, ...lista.map(cartao));

function desenharLista() {
  const nomes = agrupar(produtos, 'categoria', 'Geral').map(([c]) => c);
  if (!nomes.includes(categoria)) categoria = '';
  const subs = categoria ? agrupar(produtos.filter(p => p.categoria === categoria), 'subcategoria', '').map(([s]) => s) : [];
  if (!subs.includes(subcategoria)) subcategoria = null;
  $('filtros').hidden = produtos.length === 0;
  $('categorias').hidden = nomes.length < 2;
  $('subcategorias').hidden = subs.length < 2;
  desenharFiltro($('categorias'), [['', 'Todos'], ...nomes.map(c => [c, tituloCategoria(c)])], categoria, c => { categoria = c; subcategoria = null; });
  desenharFiltro($('subcategorias'), [[null, 'Todas'], ...subs.map(s => [s, s || 'Outros'])], subcategoria, s => { subcategoria = s; });

  const q = semAcento($('busca').value).trim().split(/\s+/);
  const visiveis = produtos.filter(p => (!categoria || p.categoria === categoria) && (subcategoria === null || p.subcategoria === subcategoria)
    && q.every(t => semAcento(`${p.nome} ${p.categoria} ${p.subcategoria} ${p.codigo} ${p.marca} ${p.composicao}`).includes(t)));
  if (!visiveis.length) {
    $('lista').replaceChildren(el('p', { className: 'estado', textContent: produtos.length ? 'Nenhum produto encontrado. Tente outra palavra ou categoria.' : 'Ainda não há produtos no cardápio. Volte em breve.' }));
    return;
  }
  $('lista').replaceChildren(...agrupar(visiveis, 'categoria', 'Geral').map(([c, dela]) => {
    const grupos = agrupar(dela, 'subcategoria', '');
    // Categoria sem nenhuma subcategoria: só o título dela.
    const comTitulo = grupos.some(([s]) => s);
    return el('section', {}, el('h2', { textContent: tituloCategoria(c) }),
      ...grupos.flatMap(([s, lista]) => [comTitulo ? el('h3', { textContent: s || 'Outros' }) : null, grade(lista)]));
  }));
}

// ── Detalhes do produto ──
function botaoFechar(dialogo) {
  const b = el('button', { type: 'button', className: 'fechar', textContent: '×', onclick: () => dialogo.close() });
  b.setAttribute('aria-label', 'Fechar');
  return b;
}
function abrirProduto(p) {
  const ficha = [{ nome: 'Marca', valor: p.marca }, { nome: 'Composição', valor: p.composicao }, ...p.especificacoes].filter(e => e.valor);
  const d = $('produto');
  d.replaceChildren(
    el('div', { className: 'cabeca' }, el('h2', { id: 'produto-nome', textContent: p.nome, tabIndex: -1, autofocus: true }), botaoFechar(d)),
    el('div', { className: 'corpo' },
      foto(p),
      p.caracteristicas.length ? el('ul', {}, ...p.caracteristicas.map(c => el('li', { textContent: c }))) : null,
      ficha.length ? el('dl', {}, ...ficha.flatMap(e => [el('dt', { textContent: e.nome }), el('dd', { textContent: e.valor })])) : null,
      el('p', { textContent: `Código: ${p.codigo}` })),
    el('div', { className: 'pe' }, seletor(p)));
  d.showModal();
}

// ── Pedido ──
const lerDados = () => Object.fromEntries(new FormData(form));

function desenharPedido() {
  const itens = itensDoCarrinho(carrinho, produtos);
  const total = somar(itens);
  const lista = $('itens');
  // Só refaz as linhas quando os produtos mudam; a quantidade se atualiza sozinha.
  const chave = JSON.stringify(itens.map(i => i.produto));
  if (lista.dataset.chave !== chave) {
    lista.dataset.chave = chave;
    lista.replaceChildren(...itens.map(({ produto: p }) =>
      el('li', {}, el('div', {}, el('span', { className: 'nome', textContent: p.nome }), el('small', { textContent: `${reais(p.preco)} cada` })), seletor(p))));
  }
  $('total').textContent = reais(total);
  const dados = lerDados();
  $('campos-casa').hidden = dados.entrega !== 'casa';

  const erros = validar(dados, total, CONFIG.minimoEntrega);
  for (const p of form.querySelectorAll('[data-erro]')) {
    const campo = p.dataset.erro;
    // O mínimo aparece assim que escolhe a entrega; o resto, só depois de tentar enviar.
    p.textContent = tentouEnviar || campo === 'minimo' ? erros[campo] ?? '' : '';
    const input = form.elements[campo];
    if (input instanceof HTMLElement) input.setAttribute('aria-invalid', String(!!p.textContent));
  }
  $('enviar').href = Object.keys(erros).length ? '#' : linkWhatsapp(CONFIG.whatsapp, mensagem(itens, dados, CONFIG.endereco));
  return erros;
}

function abrirPedido() {
  tentouEnviar = false;
  $('novo').hidden = true;
  desenharPedido();
  $('pedido').showModal();
  carregar(); // confere preço e disponibilidade antes de enviar
}

form.addEventListener('input', desenharPedido);
form.addEventListener('submit', e => e.preventDefault());
$('enviar').addEventListener('click', e => {
  tentouEnviar = true;
  const [primeiro] = Object.keys(desenharPedido());
  if (!primeiro) { $('novo').hidden = false; return; }
  e.preventDefault();
  const alvo = form.elements[primeiro === 'minimo' ? 'entrega' : primeiro];
  const campo = alvo instanceof RadioNodeList ? alvo[0] : alvo;
  campo.focus();
  campo.scrollIntoView({ block: 'center' });
});
$('novo').addEventListener('click', () => { carrinho = {}; form.elements.observacao.value = ''; aoMudarCarrinho(); });
$('abrir-pedido').addEventListener('click', abrirPedido);
for (const d of document.querySelectorAll('dialog')) {
  d.addEventListener('click', e => { if (e.target === d || e.target.closest('[data-fechar]')) d.close(); });
}

// ── Dados ──
let carregando = null;
function carregar() {
  carregando ??= buscar().finally(() => { carregando = null; });
  return carregando;
}
async function buscar() {
  try {
    const r = await fetch(CONFIG.api, { signal: AbortSignal.timeout(15_000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const novos = lerProdutos(await r.json());
    atualizadoEm = Date.now();
    const mudou = JSON.stringify(novos) !== JSON.stringify(produtos);
    produtos = novos;
    const c = conferirCarrinho(carrinho, produtos);
    carrinho = c.carrinho;
    if (c.removidos || c.reduzidos) {
      $('aviso').textContent = 'Seu pedido foi ajustado: algum produto acabou ou tem menos unidades do que você escolheu. Confira antes de enviar.';
      $('aviso').hidden = false;
    }
    if (mudou || !$('lista').querySelector('section')) desenharLista();
    aoMudarCarrinho();
    ($('pedido').open ? $('itens') : $('lista')).before($('aviso'));
  } catch (erro) {
    console.error('[cardapio]', erro);
    if (produtos.length) return; // mantém a última lista; tenta de novo depois
    $('lista').replaceChildren(el('div', { className: 'estado' }, el('p', { textContent: 'Não foi possível carregar os produtos. Confira sua internet e tente de novo.' }),
      el('button', { type: 'button', className: 'principal', textContent: 'Tentar de novo', onclick: carregar })));
  }
}

$('busca').addEventListener('input', desenharLista);
$('endereco').textContent = CONFIG.endereco;
$('opcao-loja').textContent = CONFIG.endereco;
$('opcao-casa').textContent = `Entrega paga por você, valor a combinar. Pedido mínimo de ${reais(CONFIG.minimoEntrega)}.`;
document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - atualizadoEm > ATUALIZAR_MS) carregar(); });
carregar();
