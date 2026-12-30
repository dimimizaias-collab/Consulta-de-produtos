'use client';

import { useRef, useState } from 'react';
import { LinkIcon, Loader2, Plus, Star, X } from 'lucide-react';
import { cn, getDirectImageUrl } from '@/lib/utils';
import { btnCls, labelCls } from './labelUi';

/** Além da principal (products.image). */
const MAX_EXTRAS = 8;
const TIPOS = 'image/jpeg,image/png,image/webp,image/gif';

export const lerFotos = (v: unknown): string[] => [...new Set(String(v ?? '').split('\n').map(l => l.trim()).filter(Boolean))];

/** Envia uma imagem para o Storage e devolve o link. */
export async function enviarFoto(file: File): Promise<string> {
  const corpo = new FormData();
  corpo.append('file', file);
  const r = await fetch('/api/upload', { method: 'POST', body: corpo });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.details ? `${d.error}: ${d.details}` : (d.error || 'Falha no upload'));
  return d.url;
}

interface Imagens { image: string; fotos: string }

/** Fotos do produto além da principal (products.fotos, um link por linha). Fica dentro de <form>: todo botão é type="button". */
export function FotosExtras({ fotos, enviando, setEnviando, mudar, editavel = true }: {
  fotos: string | null | undefined;
  enviando: boolean;
  setEnviando: (v: boolean) => void;
  /** Recebe os valores atuais, porque o envio termina depois de outras edições. */
  mudar: (f: (atual: Imagens) => Imagens) => void;
  editavel?: boolean;
}) {
  const arquivo = useRef<HTMLInputElement>(null);
  const [erro, setErro] = useState('');
  const lista = lerFotos(fotos);

  // A primeira foto de um produto sem foto vira a principal.
  const acrescentar = (url: string) => mudar(a => {
    if (!a.image?.trim()) return { ...a, image: url };
    return { ...a, fotos: lerFotos(`${a.fotos ?? ''}\n${url}`).filter(u => u !== a.image).slice(0, MAX_EXTRAS).join('\n') };
  });
  const enviar = async (arquivos: File[]) => {
    setErro('');
    setEnviando(true);
    const erros: string[] = [];
    for (const f of arquivos.slice(0, MAX_EXTRAS - lista.length)) {
      try { acrescentar(await enviarFoto(f)); } catch (e) { erros.push(`${f.name}: ${e instanceof Error ? e.message : 'não foi enviada'}`); }
    }
    if (arquivos.length > MAX_EXTRAS - lista.length) erros.push(`O limite é de ${MAX_EXTRAS} fotos além da principal.`);
    setErro(erros.join(' '));
    setEnviando(false);
  };
  const colar = () => {
    const url = window.prompt('Link da foto (começa com https://)')?.trim();
    if (!url) return;
    if (!/^https:\/\/\S+$/i.test(url)) { setErro('O link precisa começar com https:// e não pode ter espaços.'); return; }
    setErro('');
    acrescentar(url);
  };

  if (!editavel && !lista.length) return null;
  return (
    <div className="min-w-0">
      <span className={labelCls}>Mais fotos no catálogo ({lista.length} de {MAX_EXTRAS})</span>
      <div className="flex flex-wrap items-center gap-2">
        {lista.map((url, i) => (
          <div key={url} className="relative w-[84px] h-[84px] bg-white dark:bg-[#1E1E18] border border-[#E0D8BF] dark:border-white/[0.10]">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={getDirectImageUrl(url)} alt={`Foto extra ${i + 1}`} referrerPolicy="no-referrer" className="w-full h-full object-contain" />
            {editavel && (
              <>
                <button type="button" title="Usar como foto principal" aria-label={`Usar a foto extra ${i + 1} como principal`}
                  onClick={() => mudar(a => ({ image: url, fotos: lerFotos(a.fotos).map(u => (u === url ? a.image?.trim() ?? '' : u)).filter(Boolean).join('\n') }))}
                  className="absolute left-0 bottom-0 w-7 h-7 flex items-center justify-center bg-[#FFE500] text-[#1A1A0E]"><Star size={13} /></button>
                <button type="button" title="Remover foto" aria-label={`Remover a foto extra ${i + 1}`}
                  onClick={() => mudar(a => ({ ...a, fotos: lerFotos(a.fotos).filter(u => u !== url).join('\n') }))}
                  className="absolute right-0 bottom-0 w-7 h-7 flex items-center justify-center bg-[#D81E1E] text-white"><X size={13} /></button>
              </>
            )}
          </div>
        ))}
        {editavel && lista.length < MAX_EXTRAS && (
          <>
            <input ref={arquivo} type="file" multiple accept={TIPOS} className="hidden" aria-label="Escolher fotos extras"
              onChange={e => { const f = Array.from(e.target.files ?? []); e.target.value = ''; if (f.length) enviar(f); }} />
            <button type="button" onClick={() => arquivo.current?.click()} disabled={enviando} className={btnCls}>
              {enviando ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />} {enviando ? 'Enviando…' : 'Adicionar fotos'}
            </button>
            <button type="button" onClick={colar} disabled={enviando} title="Colar link de uma foto" aria-label="Colar link de uma foto" className={cn(btnCls, 'px-3')}><LinkIcon size={13} /></button>
          </>
        )}
      </div>
      {erro && <p role="alert" className="mt-1.5 text-[12px] font-bold text-[#D81E1E]">{erro}</p>}
    </div>
  );
}
