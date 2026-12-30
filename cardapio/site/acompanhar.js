// "Meus pedidos": envio, acompanhamento e cancelamento. O aparelho guarda só o código secreto
// de cada pedido; o resto vem do servidor.
import { CONFIG } from './config.js';
import { centavos, linkWhatsapp, mensagemPedido, passos, reais, STATUS, titulo } from './pedido.js';
import { $, el } from './dom.js';

const CHAVE = 'cardapio-pedidos';
const MAX = 20;
const ATUALIZAR_MS = 30_000;
let tokens = [];
try { tokens = JSON.parse(localStorage.getItem(CHAVE)) ?? []; } catch {}
if (!Array.isArray(tokens)) tokens = [];
let pedidos = [];
let recemCriado = '';
let erro = '';
let desenhado = '';

function lembrar(token) {
  tokens = [token, ...tokens.filter(t => t !== token)].slice(0, MAX);
  try { localStorage.setItem(CHAVE, JSON.stringify(tokens)); } catch {}
  $('abrir-meus').hidden = false;
}
export const novoToken = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');

/** Devolve { status, dados }; status 0 = sem resposta do servidor. */
async function chamar(corpo) {
  try {
    const r = await fetch(CONFIG.pedidos, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo), signal: AbortSignal.timeout(15_000) });
    return { status: r.status, dados: await r.json().catch(() => ({})) };
  } catch (e) {
    console.error('[pedidos]', e);
    return { status: 0, dados: {} };
  }
}
export const enviarPedido = dados => chamar({ acao: 'criar', ...dados });

export function mostrarCriado(pedido) {
  lembrar(pedido.token);
  recemCriado = pedido.token;
  guardar(pedido);
  abrirMeus();
}
const guardar = p => { pedidos = [p, ...pedidos.filter(x => x.token !== p.token)].sort((a, b) => b.numero - a.numero); };

const quando = iso => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

function cartao(p) {
  const etapas = passos(p.tipo), atual = etapas.indexOf(p.status);
  const link = `${location.origin}${location.pathname}#pedido=${p.token}`;
  const zap = el('a', { className: p.token === recemCriado ? 'principal' : 'secundario', target: '_blank', rel: 'noopener noreferrer',
    href: linkWhatsapp(CONFIG.whatsapp, mensagemPedido(p, link)), textContent: p.token === recemCriado ? 'Avisar a loja pelo WhatsApp' : 'Falar com a loja pelo WhatsApp' });
  const cancelar = p.status === 'novo' ? el('button', { type: 'button', className: 'cancelar', textContent: 'Cancelar pedido' }) : null;
  if (cancelar) cancelar.onclick = async () => {
    if (cancelar.dataset.certeza) {
      cancelar.disabled = true;
      const { status, dados } = await chamar({ acao: 'cancelar', token: p.token });
      if (dados.pedido) guardar(dados.pedido);
      if (status === 200) recemCriado = '';
      erro = status === 200 ? '' : dados.erro || 'Não foi possível cancelar agora. Confira sua internet e tente de novo.';
      desenhar(true);
      return;
    }
    cancelar.dataset.certeza = '1';
    cancelar.textContent = 'Toque de novo para cancelar';
  };
  return el('article', { className: 'pedido' },
    p.token === recemCriado ? el('p', { className: 'aviso', textContent: 'Pedido recebido! Avise a loja pelo WhatsApp e acompanhe por aqui.' }) : null,
    el('div', { className: 'pedido-topo' }, el('h3', { textContent: `Pedido nº ${p.numero}` }), el('small', { textContent: quando(p.criado_em) })),
    p.status === 'cancelado'
      ? el('p', { className: 'cancelado', textContent: p.motivo === 'Cancelado pelo cliente' ? 'Você cancelou este pedido.' : `Cancelado pela loja${p.motivo ? `: ${p.motivo}` : ''}` })
      : el('ol', { className: 'passos' }, ...etapas.map((s, i) => {
        const li = el('li', { className: i <= atual ? 'feito' : '', textContent: STATUS[s] });
        if (i === atual) li.setAttribute('aria-current', 'step');
        return li;
      })),
    el('ul', { className: 'pedido-itens' }, ...p.itens.map(i => el('li', {}, el('span', { textContent: `${i.quantidade}x ${titulo(i.nome)}` }), el('span', { textContent: reais(centavos(i.preco) * i.quantidade) })))),
    el('p', { className: 'pedido-total' }, el('span', { textContent: p.tipo === 'casa' ? 'Total, sem a entrega' : 'Total' }), el('strong', { textContent: reais(centavos(p.total)) })),
    zap, cancelar);
}

function desenhar(forcar = false) {
  const chave = JSON.stringify([pedidos, recemCriado, erro]);
  if (!forcar && chave === desenhado) return; // não desfaz o "toque de novo" sem necessidade
  desenhado = chave;
  $('meus-lista').replaceChildren(
    ...(erro ? [el('p', { className: 'aviso', textContent: erro })] : []),
    ...(pedidos.length ? pedidos.map(cartao) : erro ? [] : [el('p', { className: 'estado', textContent: 'Nenhum pedido feito neste aparelho.' })]));
}

async function atualizar() {
  if (!tokens.length) return desenhar();
  const { status, dados } = await chamar({ acao: 'ver', tokens });
  if (status === 200 && Array.isArray(dados.pedidos)) { pedidos = dados.pedidos; erro = ''; }
  else erro = 'Não foi possível atualizar seus pedidos agora. Tentando de novo…';
  desenhar();
}

export function abrirMeus() {
  if (pedidos.length) desenhar(); else $('meus-lista').replaceChildren(el('p', { className: 'estado', textContent: 'Carregando…' }));
  if (!$('meus').open) $('meus').showModal();
  $('meus').querySelector('.corpo').scrollTop = 0;
  atualizar();
}

function abrirDoLink() {
  const token = location.hash.match(/^#pedido=([0-9a-f]{32})$/)?.[1];
  if (!token) return;
  history.replaceState(null, '', location.pathname + location.search); // não deixa o código no endereço
  lembrar(token);
  pedidos = [];
  abrirMeus();
}
$('abrir-meus').hidden = !tokens.length;
$('abrir-meus').addEventListener('click', abrirMeus);
$('meus').addEventListener('close', () => { recemCriado = ''; });
setInterval(() => { if ($('meus').open && !document.hidden) atualizar(); }, ATUALIZAR_MS);
addEventListener('hashchange', abrirDoLink);
abrirDoLink();
