import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  preparePaymentAttempt,
  markPaymentAttemptUnknown,
  clearPaymentAttempt,
  loadPaymentAttempt,
  buildPaymentAttemptSignature,
  decidePaymentGuard,
  guardResolutionAllowsNewAttempt,
  UNKNOWN_ATTEMPT_LOCAL_BLOCK_MS,
  GUARD_RESOLUTION_MIN_AGE_MS,
  type AttemptStorage,
  type PaymentAttemptGuard,
} from '../src/lib/payment-idempotency';
import { classifyCouponValidation, capCombinedDiscounts } from '../src/lib/pricing';

function memoryStorage(): AttemptStorage {
  const map = new Map<string, string>();
  return {
    getItem: (k) => (map.has(k) ? map.get(k)! : null),
    setItem: (k, v) => { map.set(k, v); },
    removeItem: (k) => { map.delete(k); },
  };
}

const sig = (over: any = {}) => buildPaymentAttemptSignature({
  orderId: 'PED-1', method: 'visa', total: 100, couponCode: null,
  items: [{ productId: 'p1', quantity: 1, price: 100 }],
  installments: 3, issuerId: '1', bin: '411111', lastFourDigits: '1111',
  ...over,
});

test('tentativa persiste: reload/outra aba com mesma assinatura reusa a chave', () => {
  const storage = memoryStorage();
  let n = 0;
  const createKey = () => `key-${++n}`;
  const first = preparePaymentAttempt({ storage, orderId: 'PED-1', signature: sig(), now: 1000, createKey });
  assert.equal(first.ok, true);
  markPaymentAttemptUnknown(storage, 'PED-1', first.ok ? first.key : null, 2000);
  // "Reload": nova leitura do storage, mesma assinatura -> mesma chave.
  const retry = preparePaymentAttempt({ storage, orderId: 'PED-1', signature: sig(), now: 3000, createKey });
  assert.equal(retry.ok, true);
  if (first.ok && retry.ok) {
    assert.equal(retry.key, first.key);
    assert.equal(retry.reused, true);
    assert.equal(retry.wasUnknown, true);
  }
  assert.equal(n, 1);
});

test('trocar cartão/parcelas/total após desconhecido bloqueia chave nova na janela local', () => {
  for (const changed of [sig({ bin: '550000', lastFourDigits: '0004' }), sig({ installments: 1 }), sig({ total: 90 })]) {
    const storage = memoryStorage();
    let n = 0;
    const createKey = () => `key-${++n}`;
    const first = preparePaymentAttempt({ storage, orderId: 'PED-1', signature: sig(), now: 1000, createKey });
    markPaymentAttemptUnknown(storage, 'PED-1', first.ok ? first.key : null, 2000);
    const blocked = preparePaymentAttempt({ storage, orderId: 'PED-1', signature: changed, now: 2000 + 60_000, createKey });
    assert.equal(blocked.ok, false);
    assert.equal(n, 1, 'não gerou chave nova');
    // Passada a janela, gera chave nova e a guarda do servidor arbitra.
    const later = preparePaymentAttempt({
      storage, orderId: 'PED-1', signature: changed,
      now: 2000 + UNKNOWN_ATTEMPT_LOCAL_BLOCK_MS + 1, createKey,
    });
    assert.equal(later.ok, true);
  }
});

test('resposta definitiva limpa a tentativa e libera tentativa nova', () => {
  const storage = memoryStorage();
  let n = 0;
  const createKey = () => `key-${++n}`;
  const first = preparePaymentAttempt({ storage, orderId: 'PED-1', signature: sig(), now: 1000, createKey });
  clearPaymentAttempt(storage, 'PED-1', first.ok ? first.key : null);
  assert.equal(loadPaymentAttempt(storage, 'PED-1'), null);
  const second = preparePaymentAttempt({ storage, orderId: 'PED-1', signature: sig({ installments: 1 }), now: 2000, createKey });
  assert.equal(second.ok, true);
  assert.equal(n, 2);
});

const guard = (over: Partial<PaymentAttemptGuard> = {}): PaymentAttemptGuard => ({
  key: 'PED-1-key-1', status: 'unknown', method: 'visa', total: 100,
  installments: 3, couponCode: null, startedAt: 0, updatedAt: 0, ...over,
});
const incoming = (over: any = {}) => ({
  key: 'PED-1-key-2', method: 'visa', total: 100, installments: 3, couponCode: null, ...over,
});

test('guarda servidor: sem guarda reivindica; mesma chave é retry; mesma chave com total/parcelas diferentes bloqueia', () => {
  assert.equal(decidePaymentGuard(null, incoming(), 0), 'claim');
  assert.equal(decidePaymentGuard(guard(), incoming({ key: 'PED-1-key-1' }), 0), 'retry_same');
  assert.equal(decidePaymentGuard(guard(), incoming({ key: 'PED-1-key-1', total: 90 }), 0), 'block_mismatch');
  assert.equal(decidePaymentGuard(guard(), incoming({ key: 'PED-1-key-1', installments: 1 }), 0), 'block_mismatch');
  assert.equal(decidePaymentGuard(guard(), incoming({ key: 'PED-1-key-1', method: 'pix' }), 0), 'block_mismatch');
});

test('guarda servidor: chave nova com tentativa em andamento recente bloqueia; antiga exige resolução no MP', () => {
  assert.equal(decidePaymentGuard(guard({ status: 'started', updatedAt: 1000 }), incoming(), 2000), 'block_in_progress');
  assert.equal(decidePaymentGuard(guard({ status: 'unknown', updatedAt: 1000 }), incoming(), 2000), 'needs_resolution');
});

test('resolução: pagamento vivo da tentativa mantém bloqueio; sem pagamento vivo e após margem libera', () => {
  const g = guard({ startedAt: 0, updatedAt: 0 });
  const after = GUARD_RESOLUTION_MIN_AGE_MS + 1000;
  assert.equal(guardResolutionAllowsNewAttempt({
    guard: g, now: after,
    payments: [{ status: 'pending', date_created: new Date(1000).toISOString() }],
  }), false);
  assert.equal(guardResolutionAllowsNewAttempt({
    guard: g, now: after,
    payments: [{ status: 'approved', date_created: new Date(1000).toISOString() }],
  }), false);
  assert.equal(guardResolutionAllowsNewAttempt({ guard: g, now: after, payments: [] }), true);
  assert.equal(guardResolutionAllowsNewAttempt({
    guard: g, now: after,
    payments: [{ status: 'rejected', date_created: new Date(1000).toISOString() }],
  }), true);
  // Antes da margem de indexação, "não achei" não libera.
  assert.equal(guardResolutionAllowsNewAttempt({ guard: g, now: 60_000, payments: [] }), false);
  // Pagamento vivo ANTERIOR à tentativa (boleto antigo definitivo) não bloqueia.
  assert.equal(guardResolutionAllowsNewAttempt({
    guard: guard({ startedAt: 10 * 60_000, updatedAt: 10 * 60_000 }),
    now: 10 * 60_000 + after,
    payments: [{ status: 'pending', date_created: new Date(0).toISOString() }],
  }), true);
});

test('cupom: erro transitório não remove desconto; inválido definitivo remove', () => {
  assert.equal(classifyCouponValidation(500, { valid: false, message: 'Erro ao validar cupom.' }).kind, 'transient');
  assert.equal(classifyCouponValidation(429, null).kind, 'transient');
  assert.equal(classifyCouponValidation(400, { valid: false, message: 'Valor do pedido inválido.' }).kind, 'transient');
  assert.equal(classifyCouponValidation(200, null).kind, 'transient');
  assert.equal(classifyCouponValidation(200, { valid: false, message: 'Este cupom expirou.' }).kind, 'invalid');
  const ok = classifyCouponValidation(200, { valid: true, discount: 10 });
  assert.equal(ok.kind, 'valid');
});

test('teto cupom embutido: desconto nunca passa do subtotal', () => {
  assert.equal(capCombinedDiscounts(80, 200, 0).couponDiscount, 80);
  assert.equal(capCombinedDiscounts(80, -5, 0).couponDiscount, 0);
});
