import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findDuplicatePendingOrder, rejectionLabel } from '../src/lib/order-dedupe';

const now = Date.parse('2026-12-18T12:00:00Z');
const items = [{ productId: 'amora', size: 'G1', color: 'Amarelo', quantity: 1 }];
const order = {
  id: 'PED-1', status: 'pending', total: 143.91, couponCode: 'PRESENTE10B',
  customer: { email: 'Bethania@Hotmail.com' }, items,
  createdAt: { seconds: (now - 3600_000) / 1000 },
};
const candidate = { email: 'bethania@hotmail.com', items, total: 143.91, couponCode: 'presente10b' };

test('reutiliza pendente idêntico recente', () => {
  assert.equal(findDuplicatePendingOrder([order], candidate, now)?.id, 'PED-1');
});
test('não reutiliza pago/cancelado, total ou item diferente, nem antigo', () => {
  assert.equal(findDuplicatePendingOrder([{ ...order, status: 'paid' }], candidate, now), null);
  assert.equal(findDuplicatePendingOrder([order], { ...candidate, total: 159.9 }, now), null);
  assert.equal(findDuplicatePendingOrder([order], { ...candidate, items: [{ ...items[0], size: 'G2' }] }, now), null);
  assert.equal(findDuplicatePendingOrder([{ ...order, createdAt: { seconds: (now - 49 * 3600_000) / 1000 } }], candidate, now), null);
  assert.equal(findDuplicatePendingOrder([order], { ...candidate, email: 'outra@x.com' }, now), null);
});
test('motivo de recusa traduzido com código', () => {
  assert.match(rejectionLabel('cc_rejected_high_risk') || '', /segurança/);
  assert.equal(rejectionLabel(''), null);
});
test('não reutiliza com pagamento já criado/vivo', () => {
  assert.equal(findDuplicatePendingOrder([{ ...order, paymentId: '123', paymentStatus: 'rejected' }], candidate, now), null);
  assert.equal(findDuplicatePendingOrder([{ ...order, paymentStatus: 'pending' }], candidate, now), null);
});
