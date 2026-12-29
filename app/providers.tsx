'use client';

import { ViewModeProvider } from '@/lib/view-mode';
import { CompanyScopeProvider } from '@/lib/company-scope';
import { PedidosNovosProvider } from '@/lib/pedidos-novos';

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <ViewModeProvider>
      <CompanyScopeProvider><PedidosNovosProvider>{children}</PedidosNovosProvider></CompanyScopeProvider>
    </ViewModeProvider>
  );
}
