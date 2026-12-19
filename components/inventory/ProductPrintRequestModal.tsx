'use client';

import { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { X, Printer, Plus, Minus, ChevronDown, Send, Pencil, Eye, SlidersHorizontal, Users, Check } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  ELGIN_LABEL_W, ELGIN_LABEL_H,
  PRODUTO_LABEL_SIZE, PRODUTO_HALF_H, PRODUTO_CODIGO_COUNT,
  ROLO_40X20_W, ROLO_40X20_H,
  LabelPreview, ProdutoPreviewFull, ProdutoPreviewHalf, ProdutoPreviewTriple, ProdutoPreviewRolo,
  IconWholeSquare, IconHalfHorizontal, IconTriple,
  TEMPLATE_LABELS, TemplateMenuOptions, TemplateHints, templateHasSizes, fixedSizeChipCls, TEMPLATE_FIXED_SIZE, GONDOLA70_W, GONDOLA70_H,
  blockWheelChange, effectiveLabelProduct,
  type LabelTemplate, type LabelSize, type LabelOverrides, type PrintQueueSubmission,
} from './LabelPrintModal';
import { LabelEditModal } from './LabelEditModal';
import {
  modalBackdropCls, modalCls, barCls, barChipCls, barTitleCls, barSubtitleCls, closeBtnCls,
  sectionCls, sectionHeadCls, sectionTitleCls, sectionCountCls, labelCls, inputCls, noSpinCls,
  segCls, segBtnCls, footerCls, btnCls, btnPrimaryCls, highlightBoxCls,
} from './labelUi';

// Pedido de impressão de UM produto, feito a partir do cadastro (Editar Produto) ou do
// botão de impressora do cartão do produto. O usuário escolhe modelo, tamanho e
// quantidade (e, se quiser, ajusta a etiqueta); o pedido vai para Requisições, onde entra
// no pedido pendente do mesmo modelo (ver handleSendPrintQueue em app/page.tsx).

interface ProductPrintRequestModalProps {
  /** Produto a pedir; null fecha a janela. */
  product: any | null;
  /** Loja cujo preço vai na etiqueta (a selecionada no cadastro); ausente = padrão. */
  priceCompanyId?: string;
  /** Nome da loja acima, só para exibir. */
  priceCompanyName?: string;
  /** Usuários que podem receber o pedido (campo "Solicitar a"). */
  users?: PrintRequestUser[];
  /** Usuário logado — aparece marcado como "você" na lista. */
  currentUserId?: string | null;
  onClose: () => void;
  onSubmit: (payload: PrintQueueSubmission, meta: { assignees: PrintRequestUser[] }) => Promise<void> | void;
}

/** Usuário do sistema (id = hr_employees.id, o mesmo do colaborador logado). */
export interface PrintRequestUser { id: string; nome: string }

/** Um pedido feito (quem pediu, para quem, o quê) — guardado em requested_changes.solicitations. */
export interface PrintSolicitation {
  id: string;
  at: string;
  by_id: string | null;
  by_name: string | null;
  to: { id: string; name: string }[];
  items: { name: string; qty: number }[];
}

const LAST_TEMPLATE_KEY = 'print-request:last-template';
const readLastTemplate = (): LabelTemplate => {
  if (typeof window === 'undefined') return 'gondola70x30';
  const saved = window.localStorage.getItem(LAST_TEMPLATE_KEY);
  return saved && saved in TEMPLATE_LABELS ? (saved as LabelTemplate) : 'gondola70x30';
};

export function ProductPrintRequestModal({ product, priceCompanyId, priceCompanyName, users = [], currentUserId, onClose, onSubmit }: ProductPrintRequestModalProps) {
  const [assigneeIds, setAssigneeIds] = useState<string[]>([]);
  const [assigneeQuery, setAssigneeQuery] = useState('');
  const toggleAssignee = (id: string) => setAssigneeIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  const filteredUsers = users.filter(u => !assigneeQuery.trim() || u.nome.toLowerCase().includes(assigneeQuery.trim().toLowerCase()));
  // Quem usa monta com key={produto} — cada abertura começa limpa, mas no último modelo
  // usado (quem pede costuma repetir o mesmo).
  const [template, setTemplate] = useState<LabelTemplate>(readLastTemplate);
  const [templateMenuOpen, setTemplateMenuOpen] = useState(false);
  const [size, setSize] = useState<LabelSize>('full');
  const [qty, setQty] = useState(1);
  const [overrides, setOverrides] = useState<LabelOverrides | undefined>(undefined);
  const [editingLabel, setEditingLabel] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const pickTemplate = (t: LabelTemplate) => {
    setTemplate(t);
    setTemplateMenuOpen(false);
    // "Código" só existe na Etiqueta de Produto; modelos de tamanho único não têm escolha.
    if (!templateHasSizes(t) || (size === 'triple' && t !== 'produto')) setSize('full');
  };

  const entry = product ? { product, qty, size, overrides } : null;
  const effective = entry ? effectiveLabelProduct(entry) : null;
  const edited = !!overrides;
  const labelsLabel = `${qty} etiqueta${qty !== 1 ? 's' : ''}`;

  const handleSubmit = async () => {
    if (!product || !effective || qty < 1 || submitting) return;
    setSubmitting(true);
    try {
      await onSubmit({
        template,
        ...(priceCompanyId ? { price_company_id: priceCompanyId } : {}),
        items: [{
          product_id: product.id,
          name: effective.name || '—',
          sku: effective.sku || null,
          ean: effective.ean || null,
          price: effective.price ?? null,
          qty,
          size: templateHasSizes(template) ? size : 'full',
          ...(typeof overrides?.price === 'number' ? { price_override: overrides.price } : {}),
          ...(overrides?.price_unit ? { price_unit: overrides.price_unit } : {}),
        }],
      }, { assignees: users.filter(u => assigneeIds.includes(u.id)) });
      try { window.localStorage.setItem(LAST_TEMPLATE_KEY, template); } catch { /* ignora */ }
      onClose();
    } catch {
      // O aviso de erro é mostrado por quem enviou (onSubmit); a janela fica aberta.
      setSubmitting(false);
    }
  };

  return (
    <AnimatePresence>
      {product && effective && (
        <div className="fixed inset-0 z-[600] flex items-center justify-center p-4">
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} className={modalBackdropCls} />
          <motion.div
            initial={{ opacity: 0, scale: 0.97 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.97 }}
            transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
            className={cn(modalCls, 'max-w-[560px]')}
          >
            <div className={barCls}>
              <div className={barChipCls}><Printer size={15} strokeWidth={2.3} /></div>
              <div className="flex-1 min-w-0">
                <h4 className={barTitleCls}>Pedir impressão</h4>
                <p className={barSubtitleCls}>Vai para Requisições, para quem imprime no computador</p>
              </div>
              <button onClick={onClose} title="Fechar" className={closeBtnCls}><X size={15} strokeWidth={2.6} /></button>
            </div>

            <div className="flex-1 max-h-[70vh] overflow-y-auto px-3.5 py-3 flex flex-col gap-2.5">
              {/* Produto */}
              <div className={cn('flex items-center gap-2.5 px-2.5 py-2', highlightBoxCls)}>
                <div className="flex-1 min-w-0">
                  <p className="flex items-center gap-1.5 min-w-0">
                    <span className="text-[13px] font-extrabold text-on-surface truncate">{effective.name}</span>
                    {edited && <span className="shrink-0 text-[8px] font-black uppercase tracking-[0.06em] px-1.5 py-0.5 bg-[#D4C000]/25 dark:bg-[#FFE500]/20 text-[#7A6A00] dark:text-[#FFE500]">Editado</span>}
                  </p>
                  <p className="text-[10.5px] font-mono text-on-surface/45 mt-px truncate">
                    {[effective.ean && `EAN ${effective.ean}`, effective.sku && `SKU ${effective.sku}`].filter(Boolean).join(' · ') || 'Sem código'}
                    {priceCompanyName ? ` · preço de ${priceCompanyName}` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingLabel(true)}
                  title="Ajustar descrição, REF, EAN ou preço só nesta etiqueta (o cadastro não muda)"
                  className={cn(btnCls, 'h-[30px] px-2.5 text-[11px]')}
                >
                  <Pencil size={12} /> Editar etiqueta
                </button>
              </div>

              {/* Especificações */}
              <div className={sectionCls}>
                <div className={sectionHeadCls}>
                  <SlidersHorizontal size={12} strokeWidth={2.4} className="text-[#D81E1E] shrink-0" />
                  <span className={sectionTitleCls}>Formato e quantidade</span>
                </div>
                <div className="p-2.5 flex flex-col gap-2.5">
                  <div>
                    <span className={labelCls}>Modelo de etiqueta</span>
                    <div className="relative">
                      <button
                        type="button"
                        onClick={() => setTemplateMenuOpen(v => !v)}
                        className={cn(inputCls, 'flex items-center justify-between text-left', templateMenuOpen && '!border-[#D81E1E]')}
                      >
                        <span className="truncate">{TEMPLATE_LABELS[template]}</span>
                        <ChevronDown size={14} className={cn('shrink-0 text-on-surface/45 transition-transform duration-150', templateMenuOpen && 'rotate-180')} />
                      </button>
                      <AnimatePresence>
                        {templateMenuOpen && (
                          <motion.div
                            initial={{ opacity: 0, scale: 0.97, y: -4 }}
                            animate={{ opacity: 1, scale: 1, y: 0 }}
                            exit={{ opacity: 0, scale: 0.97, y: -4 }}
                            transition={{ duration: 0.13 }}
                            className="absolute z-10 mt-1 w-full origin-top border border-[#E0D8BF] dark:border-white/[0.10] bg-white dark:bg-[#2E2E28] shadow-[0_16px_36px_-10px_rgba(0,0,0,0.3)]"
                          >
                            <TemplateMenuOptions value={template} onPick={pickTemplate} />
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-end gap-2.5">
                    <div>
                      <span className={labelCls}>Tamanho</span>
                      {!templateHasSizes(template) ? (
                        <span className={cn(fixedSizeChipCls, 'h-[30px] inline-flex items-center')}>{TEMPLATE_FIXED_SIZE[template]}</span>
                      ) : (
                        <div className={segCls}>
                          <button type="button" onClick={() => setSize('full')} className={segBtnCls(size === 'full')}>
                            {template === 'produto' && <IconWholeSquare size={12} />}Inteira
                          </button>
                          <button type="button" onClick={() => setSize('half')} className={segBtnCls(size === 'half')}>
                            {template === 'produto' && <IconHalfHorizontal size={12} />}Metade
                          </button>
                          {template === 'produto' && (
                            <button type="button" onClick={() => setSize('triple')} title="4 códigos de barras por etiqueta, sem descrição" className={segBtnCls(size === 'triple')}>
                              <IconTriple size={12} />Código
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    <div>
                      <span className={labelCls}>Quantidade</span>
                      <div className="flex items-stretch h-[30px] border border-[#E0D8BF] dark:border-white/[0.10] bg-white dark:bg-[#1E1E18]">
                        <button type="button" onClick={() => setQty(q => Math.max(1, q - 1))} className="w-7 flex items-center justify-center text-on-surface/55 hover:text-on-surface hover:bg-on-surface/[0.05] transition-colors">
                          <Minus size={12} strokeWidth={2.6} />
                        </button>
                        <input
                          type="number"
                          min={1}
                          value={qty === 0 ? '' : qty}
                          onWheel={blockWheelChange}
                          onChange={e => {
                            const raw = e.target.value;
                            if (raw === '') { setQty(0); return; }
                            const val = parseInt(raw);
                            if (!Number.isNaN(val)) setQty(val);
                          }}
                          onBlur={() => { if (qty < 1) setQty(1); }}
                          className={cn('w-12 text-center text-[12.5px] font-extrabold text-on-surface bg-transparent outline-none caret-[#D81E1E] border-x border-[#E0D8BF] dark:border-white/[0.10]', noSpinCls)}
                        />
                        <button type="button" onClick={() => setQty(q => q + 1)} className="w-7 flex items-center justify-center text-on-surface/55 hover:text-on-surface hover:bg-on-surface/[0.05] transition-colors">
                          <Plus size={12} strokeWidth={2.6} />
                        </button>
                      </div>
                    </div>
                  </div>

                  <TemplateHints template={template} />
                </div>
              </div>

              {/* Solicitar a — quem recebe o aviso em Notificações (na hora, via Realtime) */}
              <div className={sectionCls}>
                <div className={sectionHeadCls}>
                  <Users size={12} strokeWidth={2.4} className="text-[#D81E1E] shrink-0" />
                  <span className={sectionTitleCls}>Solicitar a</span>
                  <span className={sectionCountCls}>{assigneeIds.length > 0 ? `${assigneeIds.length} selecionado${assigneeIds.length !== 1 ? 's' : ''}` : 'opcional'}</span>
                </div>
                <div className="p-2.5 flex flex-col gap-2">
                  {users.length === 0 ? (
                    <p className="text-[11px] font-semibold text-on-surface/40">Nenhum usuário disponível.</p>
                  ) : (
                    <>
                      {users.length > 8 && (
                        <input
                          type="text"
                          value={assigneeQuery}
                          onChange={e => setAssigneeQuery(e.target.value)}
                          placeholder="Buscar usuário…"
                          className={cn(inputCls, 'h-[30px]')}
                        />
                      )}
                      <div className="flex flex-wrap gap-1.5 max-h-[112px] overflow-y-auto">
                        {filteredUsers.map(u => {
                          const on = assigneeIds.includes(u.id);
                          return (
                            <button
                              key={u.id}
                              type="button"
                              onClick={() => toggleAssignee(u.id)}
                              className={cn(
                                'h-[28px] px-2.5 inline-flex items-center gap-1.5 border text-[11.5px] font-extrabold transition-colors active:scale-[0.97]',
                                on
                                  ? 'bg-[#D81E1E] border-[#D81E1E] text-white'
                                  : 'border-[#E0D8BF] dark:border-white/[0.10] bg-white dark:bg-[#1E1E18] text-on-surface/70 hover:text-on-surface hover:border-[#CFC4A2]',
                              )}
                            >
                              {on && <Check size={11} strokeWidth={3} />}
                              {u.nome}{u.id === currentUserId ? ' (você)' : ''}
                            </button>
                          );
                        })}
                      </div>
                      <p className="text-[10px] font-semibold text-on-surface/40">
                        Quem for marcado recebe um aviso em Notificações. Você é avisado quando o pedido for impresso.
                      </p>
                    </>
                  )}
                </div>
              </div>

              {/* Prévia */}
              <div className={sectionCls}>
                <div className={sectionHeadCls}>
                  <Eye size={12} strokeWidth={2.4} className="text-[#D81E1E] shrink-0" />
                  <span className={sectionTitleCls}>Prévia</span>
                  <span className={sectionCountCls}>{TEMPLATE_LABELS[template]}</span>
                </div>
                <div className="p-2.5 flex justify-center">
                  <div className="w-full max-w-[340px]">
                    <LabelPreviewFor template={template} size={size} product={effective} />
                  </div>
                </div>
              </div>
            </div>

            <div className={footerCls}>
              <button type="button" onClick={onClose} className={cn(btnCls, 'ml-auto')}>Cancelar</button>
              <button type="button" onClick={handleSubmit} disabled={qty < 1 || submitting} className={btnPrimaryCls}>
                <Send size={14} strokeWidth={2.6} />
                {submitting ? 'Enviando…' : `Pedir · ${labelsLabel}`}
              </button>
            </div>
          </motion.div>

          <LabelEditModal
            isOpen={editingLabel}
            product={product}
            overrides={overrides}
            onSave={o => setOverrides(Object.keys(o).length > 0 ? o : undefined)}
            onRestore={() => setOverrides(undefined)}
            onClose={() => setEditingLabel(false)}
          />
        </div>
      )}
    </AnimatePresence>
  );
}

// Prévia só do formato escolhido (as etiquetas de várias por folha repetem o produto).
function LabelPreviewFor({ template, size, product }: { template: LabelTemplate; size: LabelSize; product: any }) {
  const caption = (text: string) => (
    <p className="text-center font-mono text-[10px] font-medium text-on-surface/40 mt-1.5">{text}</p>
  );
  if (template === 'gondola70x30') {
    return <><LabelPreview variant="g70" items={[product]} />{caption(`${GONDOLA70_W} × ${GONDOLA70_H}mm`)}</>;
  }
  if (template === 'produto40x20') {
    return <><ProdutoPreviewRolo items={[product, product]} extraFields={[]} />{caption(`2 × ${PRODUTO_LABEL_SIZE} × ${ROLO_40X20_H}mm · papel ${ROLO_40X20_W} × ${ROLO_40X20_H}mm`)}</>;
  }
  if (template === 'gondola') {
    return size === 'half'
      ? <><LabelPreview variant="half" items={[product, product]} />{caption(`2 × ${(ELGIN_LABEL_W / 2).toFixed(1)} × ${ELGIN_LABEL_H}mm`)}</>
      : <><LabelPreview variant="full" items={[product]} />{caption(`${ELGIN_LABEL_W} × ${ELGIN_LABEL_H}mm`)}</>;
  }
  if (size === 'half') {
    return <><ProdutoPreviewHalf items={[product, product]} extraFields={[]} />{caption(`2 × ${PRODUTO_LABEL_SIZE} × ${PRODUTO_HALF_H}mm`)}</>;
  }
  if (size === 'triple') {
    return <><ProdutoPreviewTriple items={[product, product, product, product]} />{caption(`${PRODUTO_CODIGO_COUNT} códigos · ${PRODUTO_LABEL_SIZE} × ${PRODUTO_LABEL_SIZE}mm`)}</>;
  }
  return <><ProdutoPreviewFull product={product} extraFields={[]} />{caption(`${PRODUTO_LABEL_SIZE} × ${PRODUTO_LABEL_SIZE}mm`)}</>;
}
