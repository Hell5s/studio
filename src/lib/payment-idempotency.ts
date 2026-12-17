// Idempotência de pagamento persistida (cliente) + guarda de tentativa
// (servidor). Antes a chave vivia só num ref em memória: reload, outra aba
// ou trocar cartão/parcelas/total depois de um resultado DESCONHECIDO
// (rede caiu / 5xx do MP, cobrança pode ter sido criada) gerava chave nova
// e podia cobrar duas vezes. Agora:
//  - cliente: tentativa gravada em localStorage ANTES do fetch, por pedido;
//    mesma assinatura reusa a chave; assinatura diferente logo após um
//    resultado desconhecido é bloqueada na tela;
//  - servidor (/api/payments): guarda em ordersPrivate reivindicada em
//    transação antes de chamar o MP; chave nova com guarda não resolvida
//    só cobra depois de consultar o MP e confirmar que não há pagamento
//    vivo da tentativa anterior.
// Funções puras aqui para serem testadas sem navegador/Firestore/MP.

export const PAYMENT_ATTEMPT_STORAGE_PREFIX = 'toda_bela_payment_attempt:';
export const CHECKOUT_ORDER_STORAGE_KEY = 'toda_bela_checkout_order';
// Janela em que trocar cartão/parcelas/total após resultado desconhecido é
// bloqueado já no cliente. Depois dela quem decide é a guarda do servidor
// (consulta o MP), para a cliente não ficar travada para sempre.
export const UNKNOWN_ATTEMPT_LOCAL_BLOCK_MS = 5 * 60 * 1000;
// Idade mínima da guarda para o servidor aceitar "não achei pagamento no MP"
// como resolução (margem para a busca do MP indexar o pagamento criado).
export const GUARD_RESOLUTION_MIN_AGE_MS = 5 * 60 * 1000;
// Guarda 'started' muito recente = outra aba/requisição em andamento.
export const GUARD_IN_PROGRESS_MS = 90 * 1000;

export type PaymentAttemptState = 'in_flight' | 'unknown';

export interface StoredPaymentAttempt {
  orderId: string;
  key: string;
  signature: string;
  state: PaymentAttemptState;
  createdAt: number;
  updatedAt: number;
}

export interface AttemptStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function itemsFingerprint(items: any[]): string {
  return (items || [])
    .map((it: any) => `${it.productId || it.id}x${it.quantity || 1}@${Number(it.price || 0).toFixed(2)}`)
    .join(',');
}

// Assinatura da tentativa: trocar qualquer um destes campos é OUTRA
// tentativa. O token do cartão não entra (uso único, muda a cada submit);
// entra o cartão (BIN + últimos 4 + titular + documento).
export function buildPaymentAttemptSignature(parts: {
  orderId: string | null;
  method: string;
  total: number;
  couponCode?: string | null;
  items: any[];
  installments?: unknown;
  issuerId?: unknown;
  bin?: unknown;
  lastFourDigits?: unknown;
  cardholderName?: unknown;
  payerDoc?: unknown;
}): string {
  return [
    parts.orderId || '', parts.method, Number(parts.total || 0).toFixed(2),
    parts.couponCode || '', itemsFingerprint(parts.items),
    parts.installments ?? '', parts.issuerId ?? '', parts.bin ?? '',
    parts.lastFourDigits ?? '', parts.cardholderName ?? '', parts.payerDoc ?? '',
  ].join('|');
}

export function loadPaymentAttempt(
  storage: AttemptStorage | null | undefined,
  orderId: string | null | undefined,
): StoredPaymentAttempt | null {
  if (!storage || !orderId) return null;
  try {
    const raw = storage.getItem(PAYMENT_ATTEMPT_STORAGE_PREFIX + orderId);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.orderId !== orderId || !parsed.key || !parsed.signature) return null;
    return parsed as StoredPaymentAttempt;
  } catch {
    return null;
  }
}

function savePaymentAttempt(storage: AttemptStorage, attempt: StoredPaymentAttempt) {
  try {
    storage.setItem(PAYMENT_ATTEMPT_STORAGE_PREFIX + attempt.orderId, JSON.stringify(attempt));
  } catch {
    // Storage cheio/bloqueado: a guarda do servidor continua protegendo.
  }
}

export type PrepareAttemptResult =
  | { ok: true; key: string; reused: boolean; wasUnknown: boolean }
  | { ok: false; blocked: true };

// Prepara a tentativa e PERSISTE antes de qualquer fetch. Mesma assinatura
// reusa a chave (retry seguro). Assinatura diferente com tentativa anterior
// desconhecida/em andamento recente é bloqueada: gerar chave nova aí é o
// caminho da cobrança dupla. Passada a janela local, gera chave nova e a
// guarda do servidor arbitra consultando o MP.
export function preparePaymentAttempt(args: {
  storage: AttemptStorage;
  orderId: string;
  signature: string;
  now: number;
  createKey: () => string;
}): PrepareAttemptResult {
  const existing = loadPaymentAttempt(args.storage, args.orderId);
  if (existing && existing.signature === args.signature) {
    savePaymentAttempt(args.storage, { ...existing, state: 'in_flight', updatedAt: args.now });
    return { ok: true, key: existing.key, reused: true, wasUnknown: existing.state === 'unknown' };
  }
  if (existing && args.now - existing.updatedAt <= UNKNOWN_ATTEMPT_LOCAL_BLOCK_MS) {
    return { ok: false, blocked: true };
  }
  const key = args.createKey();
  savePaymentAttempt(args.storage, {
    orderId: args.orderId,
    key,
    signature: args.signature,
    state: 'in_flight',
    createdAt: args.now,
    updatedAt: args.now,
  });
  return { ok: true, key, reused: false, wasUnknown: false };
}

export function markPaymentAttemptUnknown(
  storage: AttemptStorage | null | undefined,
  orderId: string | null | undefined,
  key: string | null | undefined,
  now: number,
) {
  if (!storage || !orderId) return;
  const existing = loadPaymentAttempt(storage, orderId);
  if (!existing || (key && existing.key !== key)) return;
  savePaymentAttempt(storage, { ...existing, state: 'unknown', updatedAt: now });
}

export function clearPaymentAttempt(
  storage: AttemptStorage | null | undefined,
  orderId: string | null | undefined,
  key?: string | null,
) {
  if (!storage || !orderId) return;
  try {
    if (key) {
      const existing = loadPaymentAttempt(storage, orderId);
      if (existing && existing.key !== key) return;
    }
    storage.removeItem(PAYMENT_ATTEMPT_STORAGE_PREFIX + orderId);
  } catch {}
}

// ---- Guarda do servidor (ordersPrivate/{orderId}.paymentAttemptGuard) ----

export interface PaymentAttemptGuard {
  key: string;
  status: 'started' | 'unknown';
  method: string | null;
  total: number;
  installments: number;
  couponCode: string | null;
  startedAt: number;
  updatedAt: number;
}

export type GuardDecision =
  | 'claim'
  | 'retry_same'
  | 'block_in_progress'
  | 'block_mismatch'
  | 'needs_resolution';

export function decidePaymentGuard(
  existing: PaymentAttemptGuard | null | undefined,
  incoming: { key: string; method: string | null; total: number; installments: number; couponCode: string | null },
  now: number,
): GuardDecision {
  if (!existing || !existing.key) return 'claim';
  if (existing.key === incoming.key) {
    // Mesma chave com método/total/parcelas diferentes não é retry: é outra
    // cobrança disfarçada. Não chamar o MP (idempotência com payload
    // diferente) nem liberar chave nova sem resolver a anterior.
    const mismatch =
      (existing.method || null) !== (incoming.method || null) ||
      Math.abs(Number(existing.total || 0) - Number(incoming.total || 0)) > 0.01 ||
      Number(existing.installments || 1) !== Number(incoming.installments || 1);
    return mismatch ? 'block_mismatch' : 'retry_same';
  }
  const age = now - Number(existing.updatedAt || existing.startedAt || 0);
  if (existing.status === 'started' && age < GUARD_IN_PROGRESS_MS) return 'block_in_progress';
  return 'needs_resolution';
}

const LIVE_PAYMENT_STATUSES = new Set(['approved', 'pending', 'in_process', 'authorized']);

// A guarda só é liberada para uma chave nova quando a busca no MP mostra
// que NÃO há pagamento vivo criado a partir da tentativa guardada e já
// passou a margem de indexação. Pagamento vivo (Pix pendente, cartão em
// análise/aprovado) mantém o bloqueio: cobrar de novo duplicaria.
export function guardResolutionAllowsNewAttempt(args: {
  guard: PaymentAttemptGuard;
  payments: Array<{ status?: string; date_created?: string }>;
  now: number;
}): boolean {
  const { guard, payments, now } = args;
  const startedAt = Number(guard.startedAt || guard.updatedAt || 0);
  const hasLiveFromAttempt = (payments || []).some((p) => {
    if (!LIVE_PAYMENT_STATUSES.has(String(p?.status || ''))) return false;
    const created = p?.date_created ? new Date(p.date_created).getTime() : NaN;
    // Sem data legível, trata como vivo (fail-closed). Pagamento vivo
    // anterior à tentativa guardada (ex.: boleto antigo já definitivo)
    // não é a tentativa desconhecida e não bloqueia.
    if (Number.isNaN(created)) return true;
    return created >= startedAt - 2 * 60 * 1000;
  });
  if (hasLiveFromAttempt) return false;
  return now - Number(guard.updatedAt || startedAt) >= GUARD_RESOLUTION_MIN_AGE_MS;
}
