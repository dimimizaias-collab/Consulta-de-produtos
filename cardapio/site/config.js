// Dados da loja usados pelo site. Mudou algo aqui? Faça o Redeploy do app do cardápio.
export const CONFIG = {
  api: 'https://universodoumr199.cloud/api/publico/cardapio',
  pedidos: 'https://universodoumr199.cloud/api/publico/pedidos',
  whatsapp: '5511927945144',
  endereco: 'Avenida Sapopemba, 5739',
  cep: '03374-001',
  horario: ['Segunda a sexta, das 09:30 às 18:00', 'Sábado, das 09:30 às 17:00', 'Domingo, fechado'],
  /** Para o "Aberto até…" do topo. Mudou o texto acima? Mude aqui também. 0 = domingo … 6 = sábado; dia que falta = fechado. */
  abre: { 1: ['09:30', '18:00'], 2: ['09:30', '18:00'], 3: ['09:30', '18:00'], 4: ['09:30', '18:00'], 5: ['09:30', '18:00'], 6: ['09:30', '17:00'] },
  /** Feriados em que a loja não abre, no formato ano-mês-dia. */
  fechadoEm: ['2027-01-01'],
  /** Distância máxima da entrega, em km. */
  entregaKm: 5,
  /** Pedido mínimo para entrega, em centavos (retirada não tem mínimo). Mudou aqui? Mude também
   *  CARDAPIO_MINIMO_ENTREGA no app do sistema, que confere o valor.  */
  minimoEntrega: 2000,
};
