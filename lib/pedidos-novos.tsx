'use client';

import { createContext, ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useCompanyScope } from '@/lib/company-scope';

// Pedidos do catálogo esperando confirmação: número no menu e som quando chega um novo, em
// qualquer página. Consulta a cada 30 s; a lista da página Pedidos se atualiza junto (pulso).
const INTERVALO_MS = 30_000;

const Contexto = createContext<{ novos: number; pulso: number; conferir: () => void }>({ novos: 0, pulso: 0, conferir: () => {} });

function tocar() {
  try {
    const ctx = new AudioContext();
    [880, 1174].forEach((hz, i) => {
      const osc = ctx.createOscillator(), vol = ctx.createGain(), t = ctx.currentTime + i * 0.18;
      osc.frequency.value = hz;
      vol.gain.setValueAtTime(0.2, t);
      vol.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
      osc.connect(vol).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.36);
    });
    setTimeout(() => ctx.close(), 1000);
  } catch {}
}

export function PedidosNovosProvider({ children }: { children: ReactNode }) {
  const { companies, estoqueCompany } = useCompanyScope();
  const logado = companies.length > 0;
  const loja = estoqueCompany?.id ?? null;
  const [novos, setNovos] = useState(0);
  const [pulso, setPulso] = useState(0);
  // Maior número já visto; null até a primeira consulta, que não toca som.
  const ultimo = useRef<number | null>(null);

  const conferir = useCallback(async () => {
    let q = supabase.from('pedidos').select('numero', { count: 'exact' }).eq('status', 'novo').order('numero', { ascending: false }).limit(1);
    if (loja) q = q.eq('company_id', loja);
    const { data, count, error } = await q;
    if (error) return; // sem internet, ou o SQL de pedidos ainda não foi rodado
    const maior = data?.[0]?.numero ?? 0;
    if (ultimo.current !== null && maior > ultimo.current) tocar();
    ultimo.current = Math.max(maior, ultimo.current ?? 0);
    setNovos(count ?? 0);
    setPulso(p => p + 1);
  }, [loja]);

  useEffect(() => {
    if (!logado) return;
    ultimo.current = null;
    conferir();
    const timer = setInterval(conferir, INTERVALO_MS);
    return () => clearInterval(timer);
  }, [logado, conferir]);

  return <Contexto.Provider value={{ novos, pulso, conferir }}>{children}</Contexto.Provider>;
}
export const usePedidosNovos = () => useContext(Contexto);
