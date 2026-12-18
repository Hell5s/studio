// Pedido duplicado: mesma cliente (e-mail), mesmos itens/variações/quantidades,
// mesmo total e mesmo cupom, ainda pendente e recente = MESMO pedido.
// Reutilizar evita os 5 pedidos idênticos da Bethania (17/12/2026): cada
// recusa definitiva limpava a tentativa e o checkout gerava um pedido novo.
export const DUPLICATE_ORDER_WINDOW_MS = 20 * 60 * 60 * 1000;

const norm = (v: unknown) => String(v ?? '').trim().toLowerCase();
const cents = (v: unknown) => Math.round(Number(v || 0) * 100);

export function orderItemsKey(items: any[]): string {
  return (Array.isArray(items) ? items : [])
    .map((i) => [
      norm(i?.productId || i?.id),
      norm(i?.size || i?.selectedSize || i?.tamanho),
      norm(i?.color || i?.selectedColor || i?.cor),
      Number(i?.quantity) || 1,
    ].join(':'))
    .sort()
    .join('|');
}

export function isDuplicatePendingOrder(order: any, candidate: {
  email: string; items: any[]; total: number; couponCode?: string | null;
}, now: number): boolean {
  if (!order || order.status !== 'pending') return false;
  // Pagamento vivo (Pix/boleto/cartão em análise) não reutiliza: pagar de novo = cobrança dupla.
  if (['in_process','authorized','pending','approved'].includes(norm(order.paymentStatus))) return false;
  if (order.paymentId) return false; // qualquer pagamento já criado pode estar vivo (Pix/boleto sobrescrito por recusa)
  if (norm(order.customer?.email) !== norm(candidate.email) || !norm(candidate.email)) return false;
  if (orderItemsKey(order.items) !== orderItemsKey(candidate.items)) return false;
  if (cents(order.total) !== cents(candidate.total)) return false;
  if (norm(order.couponCode) !== norm(candidate.couponCode)) return false;
  const created = order.createdAt?.toMillis?.() ?? (order.createdAt?.seconds ? order.createdAt.seconds * 1000 : Date.parse(order.createdAt || ''));
  if (!Number.isFinite(created)) return false;
  return now - created >= 0 && now - created <= DUPLICATE_ORDER_WINDOW_MS;
}

export function findDuplicatePendingOrder(orders: any[], candidate: {
  email: string; items: any[]; total: number; couponCode?: string | null;
}, now: number): any | null {
  const matches = (orders || []).filter((o) => isDuplicatePendingOrder(o, candidate, now));
  matches.sort((a, b) => {
    const ta = a.createdAt?.toMillis?.() ?? (a.createdAt?.seconds ? a.createdAt.seconds * 1000 : 0);
    const tb = b.createdAt?.toMillis?.() ?? (b.createdAt?.seconds ? b.createdAt.seconds * 1000 : 0);
    return tb - ta;
  });
  return matches[0] || null;
}

// Tradução do motivo de recusa para o admin (mesmos códigos do checkout).
export const MP_REJECTION_LABELS: Record<string, string> = {
  cc_rejected_insufficient_amount: 'Saldo ou limite insuficiente',
  cc_rejected_bad_filled_card_number: 'Número do cartão incorreto',
  cc_rejected_bad_filled_date: 'Validade incorreta',
  cc_rejected_bad_filled_security_code: 'CVV incorreto',
  cc_rejected_bad_filled_other: 'Dados do cartão incorretos',
  cc_rejected_call_for_authorize: 'Banco pediu autorização (ligar no banco)',
  cc_rejected_card_disabled: 'Cartão bloqueado/desativado',
  cc_rejected_duplicated_payment: 'Pagamento duplicado',
  cc_rejected_high_risk: 'Recusado por segurança/antifraude',
  cc_rejected_max_attempts: 'Limite de tentativas no cartão',
  cc_rejected_blacklist: 'Cartão não pôde ser usado',
  cc_rejected_card_type_not_allowed: 'Tipo de cartão não aceito',
  cc_rejected_invalid_installments: 'Parcelas não aceitas neste cartão',
  cc_rejected_other_reason: 'Banco recusou (outro motivo)',
  pending_contingency: 'Processando no banco',
  pending_review_manual: 'Em análise manual no Mercado Pago',
};

export function rejectionLabel(detail: unknown): string | null {
  const key = String(detail || '').trim();
  if (!key) return null;
  return MP_REJECTION_LABELS[key] ? `${MP_REJECTION_LABELS[key]} (${key})` : key;
}
