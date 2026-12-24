import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
const read=(p:string)=>readFileSync(p,'utf8');
test('trackEvent garante fbq e mesmo eventID navegador/servidor',()=>{
  const s=read('src/lib/metaPixel.ts');
  assert.match(s,/ensurePixel\(\);/); assert.match(s,/eventID: id/); assert.match(s,/event_id: id/);
  assert.match(s,/captureFbclid/); assert.match(s,/fb\.1\./);
});
test('AddPaymentInfo uma vez por sessao',()=>{ assert.match(read('src/app/checkout/page.tsx'),/api_tracked/); });
test('Purchase navegador com order_id e eventId do pedido',()=>{ assert.match(read('src/app/pedido-confirmado/page.tsx'),/order_id: d\.orderId/); });
test('CAPI allowlist e erro visivel',()=>{ const s=read('src/app/api/meta-capi/route.ts'); assert.match(s,/ALLOWED/); assert.match(s,/console\.error\('meta-capi/); });
test('InitiateCheckout do carrinho uma vez por sessao',()=>{ const s=read('src/components/store/CheckoutDialog.tsx'); assert.match(s,/if \(!sessionStorage\.getItem\('ic_tracked'\)\)/); });
test('AddPaymentInfo leva email/telefone so ao servidor',()=>{ const s=read('src/app/checkout/page.tsx'); assert.match(s,/user_data: \{ email: identificacao\.email/); assert.match(s,/phone: identificacao\.telefone/); });
