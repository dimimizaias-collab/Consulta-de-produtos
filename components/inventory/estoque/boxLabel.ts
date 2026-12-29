import JsBarcode from 'jsbarcode';
import type { PrintRequestUser } from '../PrintAssigneePicker';

// Etiqueta da caixa do Estoque: impressão (uma ou várias) e o formato do pedido remoto,
// guardado em requests.requested_changes como os de produto (is_print_queue), com template
// próprio — por isso nunca se mistura com um pedido de etiqueta de produto.

export const BOX_LABEL_TEMPLATE = 'caixa';
export const BOX_LABEL_TITLE = 'Etiqueta de Caixa';

/** Item de um pedido de impressão de etiqueta de caixa. */
export interface BoxPrintItem {
  box_id: string;
  /** "Caixa 797" — texto que aparece em Requisições e nos avisos. */
  name: string;
  box_code: string;
  scan_code: string;
  shelf_name: string | null;
  qty: number;
}

export interface BoxPrintSubmission {
  item: BoxPrintItem;
  /** Loja da caixa — o mesmo código pode existir em lojas diferentes. */
  companyId: string | null;
}

/** O que a janela da etiqueta precisa para oferecer "Pedir impressão". */
export interface BoxPrintRequestConfig {
  users: PrintRequestUser[];
  currentUserId?: string | null;
  onSubmit: (payload: BoxPrintSubmission, meta: { assignees: PrintRequestUser[] }) => Promise<void>;
}

export const isValidScanCode = (scanCode?: string | null): scanCode is string => !!scanCode && /^\d{8}$/.test(scanCode);

// Cada barra fina com 0,375 mm = 3 pontos exatos numa térmica de 203 dpi.
const MODULE_MM = 0.375;
const BAR_HEIGHT_MM = 14;
const QUIET_MM = 3.5; // zona de silêncio: ≥ 7 módulos de cada lado (pede 7 no EAN-8)

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** SVG do EAN-8 com largura em mm. Retorna null se o número for inválido. */
function buildBarcodeSvg(scanCode: string): string | null {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  try {
    JsBarcode(svg, scanCode, {
      format: 'EAN8',
      width: 1,
      height: 100,
      displayValue: false,
      flat: true,
      margin: 0,
      background: '#ffffff',
      lineColor: '#000000',
    });
  } catch {
    return null;
  }
  const modules = parseFloat(svg.getAttribute('width') || '0');
  if (!modules) return null;
  svg.setAttribute('viewBox', `0 0 ${modules} 100`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('shape-rendering', 'crispEdges');
  svg.setAttribute('width', `${(modules * MODULE_MM).toFixed(3)}mm`);
  svg.setAttribute('height', `${BAR_HEIGHT_MM}mm`);
  return svg.outerHTML;
}

export interface BoxLabelToPrint { boxCode: string; scanCode: string; shelfName?: string | null; qty: number }

/** Abre a janela de impressão, uma etiqueta por página. Retorna a mensagem de erro, ou null se abriu. */
export function printBoxLabels(labels: BoxLabelToPrint[]): string | null {
  const pages: string[] = [];
  for (const { boxCode, scanCode, shelfName, qty } of labels) {
    const barcode = isValidScanCode(scanCode) ? buildBarcodeSvg(scanCode) : null;
    if (!barcode) return `A caixa ${boxCode} está com o número de leitura inválido.`;
    const page = `<div class="label">
        <p class="code">${escapeHtml(boxCode)}</p>
        <div class="bc">${barcode}</div>
        <p class="num">${escapeHtml(scanCode)}</p>
        ${shelfName ? `<p class="shelf">${escapeHtml(shelfName)}</p>` : ''}
      </div>`;
    for (let i = 0; i < qty; i++) pages.push(page);
  }
  if (pages.length === 0) return 'Nenhuma etiqueta para imprimir.';
  const win = window.open('', '_blank', 'width=400,height=400');
  if (!win) return 'O navegador bloqueou a janela de impressão. Libere os pop-ups deste site e tente de novo.';
  const title = labels.length === 1 ? `Etiqueta ${labels[0].boxCode}` : 'Etiquetas de caixa';
  win.document.write(`
      <html><head><title>${escapeHtml(title)}</title>
      <style>
        @page { margin: 0; }
        * { box-sizing: border-box; margin: 0; padding: 0; }
        body { background: #fff; font-family: Arial, Helvetica, sans-serif; color: #000; }
        .label { display: flex; flex-direction: column; align-items: center; justify-content: center; min-height: 100vh; break-after: page; }
        .label:last-child { break-after: auto; }
        .code { font-family: 'Courier New', monospace; font-size: 20px; font-weight: 700; letter-spacing: 0.04em; margin-bottom: 1.5mm; }
        .bc { background: #fff; padding: 0 ${QUIET_MM}mm; }
        .bc svg { display: block; }
        .num { font-family: 'Courier New', monospace; font-size: 11px; font-weight: 700; letter-spacing: 0.25em; margin-top: 0.8mm; }
        .shelf { font-size: 9px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.10em; margin-top: 0.8mm; }
      </style></head>
      <body>${pages.join('')}</body></html>
    `);
  win.document.close();
  win.focus();
  setTimeout(() => { win.print(); win.close(); }, 300);
  return null;
}
