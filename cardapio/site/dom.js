export const $ = id => document.getElementById(id);
/** Cria um elemento; textos vão sempre como texto, nunca como HTML. */
export function el(tag, props = {}, ...filhos) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...filhos.filter(f => f !== null && f !== undefined && f !== ''));
  return e;
}
