// Dados da loja usados pelo site. Mudou algo aqui? Faça o Redeploy do app do cardápio.
export const CONFIG = {
  api: 'https://universodoumr199.cloud/api/publico/cardapio',
  pedidos: 'https://universodoumr199.cloud/api/publico/pedidos',
  whatsapp: '5511927945144',
  endereco: 'Avenida Sapopemba, 5739',
  cep: '03374-001',
  horario: ['Segunda a sexta, das 09:30 às 18:00', 'Sábado, das 09:30 às 17:00', 'Domingo, fechado'],
  /** Distância máxima da entrega, em km. */
  entregaKm: 5,
  /** Pedido mínimo para entrega, em centavos (retirada não tem mínimo). Mudou aqui? Mude também
   *  CARDAPIO_MINIMO_ENTREGA no app do sistema, que confere o valor.  */
  minimoEntrega: 2000,
};
