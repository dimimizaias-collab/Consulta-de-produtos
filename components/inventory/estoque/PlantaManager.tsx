'use client';

import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Pencil, Check, Search, Package, X, Edit2, LayoutList } from 'lucide-react';
import { cn } from '@/lib/utils';
import { supabase } from '@/lib/supabase';
import { type Shelf } from './AddEditShelfModal';
import { type StorageBox } from './AddEditBoxModal';
import {
  barCls, barChipCls, barTitleCls, barSubtitleCls, closeBtnCls,
  sectionCls, sectionHeadCls, sectionTitleCls, rowCls,
} from '../labelUi';

type BlockType = 'shelf' | 'wall' | 'object';

interface FloorBlockRow {
  id: string;
  type: BlockType;
  shelf_id: string | null;
  name: string | null;
  icon: string | null;
  pos_x: number;
  pos_y: number;
  width: number;
  height: number;
}

interface Block {
  id: string;
  type: BlockType;
  shelfId: string | null;
  name: string;
  icon: string | null;
  x: number;
  y: number;
  w: number;
  h: number;
  boxes: StorageBox[];
  unplaced?: boolean; // shelf sem floor_block ainda — posição calculada no cliente
}

interface PlantaManagerProps {
  shelves: Shelf[];
  boxes: StorageBox[];
  products: any[];
  productBoxMap: Record<string, StorageBox[]>;
  onSelectBox: (box: StorageBox) => void;
  onEditShelf: (shelf: Shelf) => void;
  onCreateShelf: () => void;
  /** Loja em exibição — a planta é separada por loja. */
  companyId: string;
}

const CANVAS_HEIGHT = 720;
const GRID_SIZE = 28; // mesma medida da grade de fundo da planta
const SLOT = GRID_SIZE * 9; // espaço reservado por prateleira no layout automático
const PER_ROW = 5;

function snap(value: number) {
  return Math.round(value / GRID_SIZE) * GRID_SIZE;
}

function defaultShelfSize(boxCount: number) {
  const raw = Math.max(130, Math.min(220, 130 + boxCount * 15));
  return snap(raw);
}

export function PlantaManager({ shelves, boxes, products, productBoxMap, onSelectBox, onEditShelf, onCreateShelf, companyId }: PlantaManagerProps) {
  const [rawBlocks, setRawBlocks] = useState<FloorBlockRow[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [editMode, setEditMode] = useState(false);
  const [search, setSearch] = useState('');
  const [panelBlock, setPanelBlock] = useState<Block | null>(null);

  const canvasRef = useRef<HTMLDivElement>(null);
  const blockRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  const fetchBlocks = async () => {
    setLoading(true);
    const { data } = await supabase.from('floor_blocks').select('*').eq('company_id', companyId);
    setRawBlocks(data ?? []);
    setLoading(false);
  };

  useEffect(() => { setPanelBlock(null); setEditMode(false); fetchBlocks(); }, [companyId]);

  const blocks = useMemo<Block[]>(() => {
    if (rawBlocks === null) return [];
    const result: Block[] = [];
    const placedShelfIds = new Set<string>();

    for (const row of rawBlocks) {
      if (row.type === 'shelf') {
        const shelf = shelves.find(s => s.id === row.shelf_id);
        if (!shelf) continue; // prateleira excluída — a linha some via cascade, mas por garantia
        placedShelfIds.add(shelf.id);
        result.push({
          id: row.id,
          type: 'shelf',
          shelfId: shelf.id,
          name: shelf.name,
          icon: null,
          x: row.pos_x, y: row.pos_y, w: row.width, h: row.height,
          boxes: boxes.filter(b => b.shelfId === shelf.id),
        });
      } else {
        result.push({
          id: row.id,
          type: row.type,
          shelfId: null,
          name: row.name ?? (row.type === 'wall' ? 'Parede' : 'Objeto'),
          icon: row.icon,
          x: row.pos_x, y: row.pos_y, w: row.width, h: row.height,
          boxes: [],
        });
      }
    }

    // Prateleiras sem floor_block ainda: calcula posição padrão só pra exibir;
    // ganham uma linha em floor_blocks na primeira vez que forem arrastadas/redimensionadas.
    const unplaced = shelves.filter(s => !placedShelfIds.has(s.id));
    unplaced.forEach((shelf, i) => {
      const shelfBoxes = boxes.filter(b => b.shelfId === shelf.id);
      const size = defaultShelfSize(shelfBoxes.length);
      const col = i % PER_ROW;
      const row = Math.floor(i / PER_ROW);
      result.push({
        id: `unplaced-${shelf.id}`,
        type: 'shelf',
        shelfId: shelf.id,
        name: shelf.name,
        icon: null,
        x: GRID_SIZE + col * SLOT,
        y: GRID_SIZE + row * SLOT,
        w: size, h: size,
        boxes: shelfBoxes,
        unplaced: true,
      });
    });

    return result;
  }, [rawBlocks, shelves, boxes]);

  const matchedShelfIds = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return null;
    const ids = new Set<string>();
    products
      .filter(p => p.name?.toLowerCase().includes(q) || p.ean?.toLowerCase().includes(q) || p.sku?.toLowerCase().includes(q))
      .forEach(p => (productBoxMap[p.id] ?? []).forEach(b => { if (b.shelfId) ids.add(b.shelfId); }));
    return ids;
  }, [search, products, productBoxMap]);

  const persistGeometry = useCallback(async (block: Block, x: number, y: number, w: number, h: number) => {
    if (block.unplaced) {
      const { data } = await supabase.from('floor_blocks').insert([{
        type: 'shelf', shelf_id: block.shelfId, company_id: companyId, pos_x: x, pos_y: y, width: w, height: h,
      }]).select().single();
      if (data) setRawBlocks(prev => [...(prev ?? []), data]);
    } else {
      await supabase.from('floor_blocks').update({ pos_x: x, pos_y: y, width: w, height: h, updated_at: new Date().toISOString() }).eq('id', block.id);
      setRawBlocks(prev => (prev ?? []).map(r => r.id === block.id ? { ...r, pos_x: x, pos_y: y, width: w, height: h } : r));
    }
  }, [companyId]);

  const addBlock = async (type: 'wall' | 'object') => {
    const extraCount = blocks.filter(b => b.type !== 'shelf').length;
    const x = snap(40 + ((extraCount * 170) % 900));
    const y = snap(CANVAS_HEIGHT - 140);
    const payload = type === 'wall'
      ? { type, name: 'Parede', icon: null, pos_x: x, pos_y: y, width: 160, height: 14 }
      : { type, name: 'Objeto', icon: '📦', pos_x: x, pos_y: y, width: 110, height: 70 };
    const { data } = await supabase.from('floor_blocks').insert([{ ...payload, company_id: companyId }]).select().single();
    if (data) setRawBlocks(prev => [...(prev ?? []), data]);
  };

  const deleteBlock = async (block: Block) => {
    await supabase.from('floor_blocks').delete().eq('id', block.id);
    setRawBlocks(prev => (prev ?? []).filter(r => r.id !== block.id));
  };

  const renameBlock = async (block: Block) => {
    const name = window.prompt('Nome do bloco:', block.name);
    if (!name || !name.trim()) return;
    await supabase.from('floor_blocks').update({ name: name.trim(), updated_at: new Date().toISOString() }).eq('id', block.id);
    setRawBlocks(prev => (prev ?? []).map(r => r.id === block.id ? { ...r, name: name.trim() } : r));
  };

  const handleDragStart = (e: React.MouseEvent, block: Block) => {
    const target = e.target as HTMLElement;
    if (target.closest('.resize-handle') || target.closest('.block-del')) return;
    const el = blockRefs.current.get(block.id);
    if (!el || !canvasRef.current) return;
    e.preventDefault();
    const rect = el.getBoundingClientRect();
    const offsetX = e.clientX - rect.left;
    const offsetY = e.clientY - rect.top;

    const onMove = (ev: MouseEvent) => {
      const cRect = canvasRef.current!.getBoundingClientRect();
      let nx = ev.clientX - cRect.left - offsetX;
      let ny = ev.clientY - cRect.top - offsetY;
      nx = Math.max(0, Math.min(nx, canvasRef.current!.clientWidth - el.offsetWidth));
      ny = Math.max(0, Math.min(ny, canvasRef.current!.clientHeight - el.offsetHeight));
      el.style.left = nx + 'px';
      el.style.top = ny + 'px';
    };
    const onUp = () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      persistGeometry(block, parseFloat(el.style.left), parseFloat(el.style.top), block.w, block.h);
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  };

  type Corner = 'nw' | 'ne' | 'sw' | 'se';

  const handleResizeStart = (e: React.MouseEvent, block: Block, corner: Corner) => {
    e.stopPropagation();
    e.preventDefault();
    const el = blockRefs.current.get(block.id);
    if (!el) return;
    const startX = e.clientX, startY = e.clientY;
    const startW = el.offsetWidth, startH = el.offsetHeight;
    const startLeft = parseFloat(el.style.left) || block.x;
    const startTop = parseFloat(el.style.top) || block.y;
    const fromLeft = corner === 'nw' || corner === 'sw';
    const fromTop = corner === 'nw' || corner === 'ne';

    const onMove = (ev: MouseEvent) => {
      let dw = ev.clientX - startX;
      let dh = ev.clientY - startY;
      if (fromLeft) dw = -dw;
      if (fromTop) dh = -dh;

      const minW = block.type === 'wall' ? 12 : 60;
      const minH = block.type === 'wall' ? 12 : 50;
      let newW = Math.max(minW, startW + dw);
      let newH = Math.max(minH, startH + dh);
      if (block.type === 'shelf') {
        newW = Math.max(GRID_SIZE, snap(newW));
        newH = Math.max(GRID_SIZE, snap(newH));
      }

      el.style.width = newW + 'px';
      el.style.height = newH + 'px';
      if (fromLeft) el.style.left = (startLeft + (startW - newW)) + 'px';
      if (fromTop) el.style.top = (startTop + (startH - newH)) + 'px';
    };
    const onUp = () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      persistGeometry(block, parseFloat(el.style.left), parseFloat(el.style.top), el.offsetWidth, el.offsetHeight);
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  };

  return (
    <div className="space-y-3">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-1.5">
        <div className="relative group">
          <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-on-surface/30 group-focus-within:text-primary transition-colors pointer-events-none" />
          <input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Localizar produto na planta…"
            className="h-7 w-72 bg-white dark:bg-[#1E1E18] border border-[#E0D8BF] dark:border-white/[0.10] pl-8 pr-7 text-xs font-semibold text-on-surface placeholder:text-on-surface/25 placeholder:font-medium caret-[#D81E1E] outline-none hover:border-[#CFC4A2] dark:hover:border-white/[0.20] focus:!border-[#D81E1E] focus:shadow-[0_0_0_2px_rgba(216,30,30,0.12)] transition-[border-color,box-shadow]"
          />
          {search && (
            <button onClick={() => setSearch('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-on-surface/30 hover:text-on-surface transition-colors">
              <X size={13} />
            </button>
          )}
        </div>
        <button
          onClick={() => setEditMode(v => !v)}
          className={cn(
            'h-7 px-3 flex items-center gap-1.5 border text-[10.5px] font-extrabold uppercase tracking-[0.05em] transition-colors active:scale-[0.97]',
            editMode
              ? 'bg-primary border-primary text-white'
              : 'bg-white dark:bg-[#1E1E18] border-[#E0D8BF] dark:border-white/[0.10] text-on-surface hover:border-[#CFC4A2] dark:hover:border-white/[0.20]'
          )}
        >
          {editMode ? <Check size={13} strokeWidth={2.5} /> : <Pencil size={13} strokeWidth={2.5} />}
          {editMode ? 'Concluir edição' : 'Editar planta'}
        </button>
      </div>

      {/* Canvas */}
      <div
        ref={canvasRef}
        className={
          cn(
            'relative border overflow-hidden transition-colors',
            editMode ? 'border-dashed border-[#D81E1E]' : 'border-[#E0D8BF] dark:border-white/[0.10]'
          ) +
          ' bg-white dark:bg-[#1c1c16]' +
          ' bg-[image:linear-gradient(rgba(90,80,50,0.28)_1px,transparent_1px),linear-gradient(90deg,rgba(90,80,50,0.28)_1px,transparent_1px)]' +
          ' dark:bg-[image:linear-gradient(rgba(255,255,255,0.16)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.16)_1px,transparent_1px)]' +
          ' bg-[length:28px_28px]'
        }
        style={{ height: CANVAS_HEIGHT }}
      >
        {editMode && (
          <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1.5 bg-[#D81E1E] pl-3 pr-1.5 py-1.5 shadow-lg shadow-[#D81E1E]/30">
            <span className="text-[9.5px] font-black uppercase tracking-wide text-white whitespace-nowrap">Adicionar:</span>
            <button onClick={onCreateShelf} className="flex items-center gap-1.5 bg-white/20 hover:bg-white/30 border border-white/30 text-white text-[10.5px] font-extrabold uppercase tracking-[0.04em] px-2.5 h-6 transition-colors whitespace-nowrap">
              🗄️ Prateleira
            </button>
            <button onClick={() => addBlock('wall')} className="flex items-center gap-1.5 bg-white/20 hover:bg-white/30 border border-white/30 text-white text-[10.5px] font-extrabold uppercase tracking-[0.04em] px-2.5 h-6 transition-colors whitespace-nowrap">
              🧱 Parede
            </button>
            <button onClick={() => addBlock('object')} className="flex items-center gap-1.5 bg-white/20 hover:bg-white/30 border border-white/30 text-white text-[10.5px] font-extrabold uppercase tracking-[0.04em] px-2.5 h-6 transition-colors whitespace-nowrap">
              📦 Objeto
            </button>
          </div>
        )}

        {loading && (
          <p className="absolute inset-0 flex items-center justify-center text-sm text-on-surface/40">Carregando planta…</p>
        )}

        {!loading && blocks.length === 0 && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-on-surface/35">
            <Package size={32} strokeWidth={1.3} />
            <p className="text-sm font-semibold">Nenhuma prateleira cadastrada ainda.</p>
            <p className="text-xs">Crie uma prateleira para ela aparecer aqui.</p>
          </div>
        )}

        {!loading && blocks.map(block => {
          const isMatch = block.type === 'shelf' && matchedShelfIds?.has(block.shelfId!);
          const isDim = block.type === 'shelf' && matchedShelfIds !== null && !isMatch;
          return (
            <div
              key={block.id}
              ref={(el) => { if (el) blockRefs.current.set(block.id, el); else blockRefs.current.delete(block.id); }}
              className={cn(
                'absolute rounded-none overflow-hidden flex flex-col transition-[box-shadow,opacity] select-none',
                editMode ? 'cursor-grab active:cursor-grabbing' : block.type === 'shelf' ? 'cursor-pointer' : 'cursor-default',
                block.type === 'shelf' && 'bg-[#FFE500] border-[1.5px] border-[#D4C000] shadow-sm hover:shadow-md',
                block.type === 'shelf' && block.unplaced && 'border-dashed',
                isMatch && 'floor-block-match',
                isDim && 'opacity-30',
              )}
              style={{ left: block.x, top: block.y, width: block.w, height: block.h }}
              onMouseDown={(e) => editMode && handleDragStart(e, block)}
              onClick={() => { if (!editMode && block.type === 'shelf') setPanelBlock(block); }}
              onDoubleClick={() => {
                if (!editMode) return;
                if (block.type === 'shelf') {
                  const shelf = shelves.find(s => s.id === block.shelfId);
                  if (shelf) onEditShelf(shelf);
                } else {
                  renameBlock(block);
                }
              }}
            >
              {block.type === 'shelf' && (
                <>
                  <div className="w-full h-full flex items-center justify-center px-2 text-center">
                    <span className="text-[11px] font-black text-[#1A1A0E] leading-tight">{block.name}</span>
                  </div>
                  {block.unplaced && editMode && (
                    <span className="absolute bottom-1 left-1 text-[8px] font-black uppercase tracking-wide text-[#1A1A0E]/50">Posicionar →</span>
                  )}
                </>
              )}

              {block.type === 'wall' && (
                <div
                  className="w-full h-full flex items-center justify-center border-[1.5px] border-on-surface/25"
                  style={{
                    backgroundColor: 'rgba(120,110,70,0.10)',
                    backgroundImage: 'repeating-linear-gradient(45deg, rgba(0,0,0,0.14) 0, rgba(0,0,0,0.14) 3px, transparent 3px, transparent 9px)',
                  }}
                >
                  {block.w > 50 && block.h > 24 && (
                    <span className="text-[8.5px] font-black uppercase tracking-wide bg-white dark:bg-[#252520] px-1.5 py-0.5 text-on-surface/50">
                      {block.name}
                    </span>
                  )}
                </div>
              )}

              {block.type === 'object' && (
                <div className="w-full h-full flex flex-col items-center justify-center gap-0.5 bg-[#EDF3FF] dark:bg-[#16202e] border-[1.5px] border-dashed border-[#C7DBFF] dark:border-blue-900/50">
                  <span className="text-lg leading-none">{block.icon || '📦'}</span>
                  <span className="text-[9.5px] font-black text-[#2451A6] dark:text-[#9DC0FF] text-center px-1 leading-tight">{block.name}</span>
                </div>
              )}

              {editMode && (
                <>
                  {block.type !== 'shelf' && (
                    <button
                      onMouseDown={e => e.stopPropagation()}
                      onClick={(e) => { e.stopPropagation(); deleteBlock(block); }}
                      className="block-del absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-5 h-5 bg-[#D81E1E] text-white text-[10px] font-black flex items-center justify-center hover:bg-[#A30E0E] transition-colors z-10"
                    >
                      ✕
                    </button>
                  )}
                  <span
                    onMouseDown={(e) => handleResizeStart(e, block, 'nw')}
                    className="resize-handle absolute top-0 left-0 w-4 h-4 cursor-nwse-resize"
                  >
                    <span className="absolute left-0.5 top-0.5 w-2 h-2 border-l-2 border-t-2 border-on-surface/40" />
                  </span>
                  <span
                    onMouseDown={(e) => handleResizeStart(e, block, 'ne')}
                    className="resize-handle absolute top-0 right-0 w-4 h-4 cursor-nesw-resize"
                  >
                    <span className="absolute right-0.5 top-0.5 w-2 h-2 border-r-2 border-t-2 border-on-surface/40" />
                  </span>
                  <span
                    onMouseDown={(e) => handleResizeStart(e, block, 'sw')}
                    className="resize-handle absolute bottom-0 left-0 w-4 h-4 cursor-nesw-resize"
                  >
                    <span className="absolute left-0.5 bottom-0.5 w-2 h-2 border-l-2 border-b-2 border-on-surface/40" />
                  </span>
                  <span
                    onMouseDown={(e) => handleResizeStart(e, block, 'se')}
                    className="resize-handle absolute bottom-0 right-0 w-4 h-4 cursor-nwse-resize"
                  >
                    <span className="absolute right-0.5 bottom-0.5 w-2 h-2 border-r-2 border-b-2 border-on-surface/40" />
                  </span>
                </>
              )}
            </div>
          );
        })}
      </div>

      <p className="text-[10.5px] font-semibold text-on-surface/35">
        💡 Busque um produto para ver em qual prateleira ele está. No modo edição, arraste os blocos, use a alça do canto pra redimensionar, e adicione paredes/objetos pra representar o layout real da loja.
      </p>

      {/* Painel lateral — caixas da prateleira selecionada */}
      <AnimatePresence>
        {panelBlock && (
          <>
            <motion.div
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              className="fixed inset-0 z-[110] bg-black/35 dark:bg-black/55"
              onClick={() => setPanelBlock(null)}
            />
            <motion.div
              initial={{ x: '100%' }} animate={{ x: 0 }} exit={{ x: '100%' }}
              transition={{ duration: 0.25, ease: [0.23, 1, 0.32, 1] }}
              className="fixed top-0 right-0 h-full w-full max-w-[360px] z-[110] bg-[#FDFAF0] dark:bg-[#1E1E18] border-l border-black/[0.12] dark:border-white/[0.08] shadow-2xl flex flex-col"
            >
              <div className={barCls}>
                <div className={barChipCls}><LayoutList size={15} strokeWidth={2.5} /></div>
                <div className="flex-1 min-w-0">
                  <p className={barTitleCls}>{panelBlock.name}</p>
                  <p className={barSubtitleCls}>{panelBlock.boxes.length} {panelBlock.boxes.length === 1 ? 'caixa' : 'caixas'}</p>
                </div>
                {panelBlock.shelfId && (
                  <button
                    onClick={() => {
                      const shelf = shelves.find(s => s.id === panelBlock.shelfId);
                      if (shelf) onEditShelf(shelf);
                    }}
                    className={closeBtnCls}
                    title="Editar nome/descrição"
                  >
                    <Edit2 size={13} strokeWidth={2.5} />
                  </button>
                )}
                <button onClick={() => setPanelBlock(null)} className={closeBtnCls}><X size={14} strokeWidth={2.5} /></button>
              </div>
              <div className="p-3.5 overflow-y-auto">
                <div className={sectionCls}>
                  <div className={sectionHeadCls}>
                    <span className={sectionTitleCls}>Caixas nesta prateleira</span>
                  </div>
                  {panelBlock.boxes.length === 0 ? (
                    <p className="text-[12px] font-semibold text-on-surface/40 py-6 text-center">Nenhuma caixa cadastrada ainda.</p>
                  ) : (
                    <div className="p-2">
                      {panelBlock.boxes.map((box, i) => (
                        <button
                          key={box.id}
                          onClick={() => { onSelectBox(box); setPanelBlock(null); }}
                          className={cn(rowCls(i === 0), 'w-full h-11 flex items-center justify-between gap-3 px-2.5 text-left hover:bg-[#FFF8D0] dark:hover:bg-[#FFE500]/[0.06] transition-colors')}
                        >
                          <span className="font-mono font-medium text-on-surface text-[14px]">{box.code}</span>
                          <span className={cn(
                            'text-[9px] font-black uppercase tracking-[0.05em] px-[5px] leading-4 border border-current',
                            (box.productCount ?? 0) > 0 ? 'text-[#0A7A55] dark:text-[#34D399]' : 'text-on-surface/30',
                          )}>
                            {box.productCount ?? 0} produto{(box.productCount ?? 0) !== 1 ? 's' : ''}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  );
}
