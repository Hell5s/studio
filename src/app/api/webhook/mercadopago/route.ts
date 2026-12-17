import { NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/server/firebase-admin';
import { computeOrderTotal } from '@/lib/server/order-total';
import { sendPurchaseCapi } from '@/lib/server/metaCapi';

async function sendTelegram(text: string) {
  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!botToken || !chatId) return false;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 5000);
  try {
    await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text }),
      signal: controller.signal
    });
    return true;
  } finally {
    clearTimeout(timeoutId);
  }
}

// Snapshot gravado por /api/payments na criação do pagamento: valor esperado,
// cupom e itens DAQUELE payment id. É a fonte da verdade no webhook — o
// couponCode/total/items do doc público são mutáveis pela dona enquanto pending
// (firestore.rules sem whitelist) e não podem decidir se o valor pago está certo
// nem quais itens foram pagos. Por isso o snapshot é lido SÓ de
// ordersPrivate/{orderId} (admin/servidor via Admin SDK); qualquer
// paymentSnapshots/pendingPaymentSnapshot no doc público é ignorado (forjável).
// Fallback: pendingPaymentSnapshot privado (gravado antes de chamar o MP), só se
// método bater e tiver sido criado junto deste pagamento (webhook de cartão pode
// chegar antes da gravação por id).
function snapshotForPayment(priv: any, payment: any, paymentId: string) {
  const byId = priv?.paymentSnapshots?.[String(paymentId)];
  if (byId && Number(byId.expectedTotal) > 0) return byId;
  const pending = priv?.pendingPaymentSnapshot;
  if (!pending || !(Number(pending.expectedTotal) > 0)) return null;
  if (pending.paymentMethodId && payment.payment_method_id && pending.paymentMethodId !== payment.payment_method_id) return null;
  const created = pending.createdAt?.toDate ? pending.createdAt.toDate() : new Date(pending.createdAt);
  const paymentCreated = payment.date_created ? new Date(payment.date_created) : null;
  if (paymentCreated && !Number.isNaN(created.getTime()) && Math.abs(paymentCreated.getTime() - created.getTime()) > 5 * 60 * 1000) return null;
  return pending;
}

const formatBRL = (v: number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v);

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({}));
    const { searchParams } = new URL(request.url);

    const type = searchParams.get('type') || body.type || body.action;
    const dataId = searchParams.get('data.id') || body.data?.id || searchParams.get('id');

    console.log('Webhook recebido:', { type, dataId });

    const isPayment = type === 'payment' ||
                      body.action === 'payment.created' ||
                      body.action === 'payment.updated';

    if (isPayment && dataId) {
      const paymentResponse = await fetch(`https://api.mercadopago.com/v1/payments/${dataId}`, {
        headers: {
          'Authorization': `Bearer ${process.env.MERCADOPAGO_ACCESS_TOKEN}`,
        },
      });

      if (!paymentResponse.ok) {
        console.error('Erro ao buscar pagamento MP:', await paymentResponse.text());
        return NextResponse.json({ status: 'ok' });
      }

      const payment = await paymentResponse.json();
      const orderId = payment.external_reference;
      const status = payment.status;

      console.log('Pagamento MP Detalhes:', { orderId, status, paymentId: dataId });

      if (orderId) {
        const db = await getAdminDb();
        const orderRef = db.collection('orders').doc(orderId);

        // 1. Leia o pedido antes da atualização para verificar notificações prévias
        const orderSnap = await orderRef.get();
        if (!orderSnap.exists) {
          console.error('Webhook: pedido não encontrado', { orderId, paymentId: dataId });
          return NextResponse.json({ status: 'ok' });
        }
        const prev = orderSnap.data();

        let newStatus = 'pending';
        if (status === 'approved') newStatus = 'paid';
        // Cartão recusado mantém o pedido aberto para a cliente tentar Pix ou outro cartão;
        // o cron de pedidos expirados cancela depois se ninguém pagar.
        if (status === 'cancelled') newStatus = 'canceled';
        if (status === 'in_process') newStatus = 'pending';
        if (status === 'refunded') newStatus = 'refunded';

        // Pedido já pago não volta para pending por webhook de outra tentativa
        // (ex.: cartão recusado depois do Pix pago) nem é sobrescrito.
        if (prev.status === 'paid' && newStatus !== 'paid' && newStatus !== 'refunded') {
          return NextResponse.json({ status: 'ok' });
        }

        // Pagamento aprovado só vira "pago" se o valor pago cobrir o esperado.
        // Esperado = snapshot DESTE pagamento (valor + cupom validados no servidor
        // em /api/payments), não o cupom mutável do doc: pagar o QR antigo depois
        // de aplicar/remover cupom continua batendo com o QR que foi pago, nos
        // dois sentidos. Sem snapshot (pagamento anterior a esta correção),
        // recalcula com os preços do banco como antes.
        const privSnap = await db.collection('ordersPrivate').doc(orderId).get().catch(() => null);
        const snapshot = snapshotForPayment(privSnap?.exists ? privSnap.data() : null, payment, String(dataId));
        let amountMismatch: { paid: number; expected: number } | null = null;
        if (newStatus === 'paid') {
          const paid = Number(payment.transaction_amount) || 0;
          if (snapshot) {
            const expected = Number(snapshot.expectedTotal);
            if (paid + 0.01 < expected) {
              amountMismatch = { paid, expected };
              newStatus = 'pending';
            }
          } else {
            const computed = await computeOrderTotal(db, prev, payment.payment_method_id);
            if (computed.problems.length || paid + 0.01 < computed.total) {
              amountMismatch = { paid, expected: computed.total };
              newStatus = 'pending';
            }
          }
        }

        // Pedido já pago NUNCA regride: vale também quando o segundo pagamento
        // aprovado vira amount_mismatch (newStatus cai para pending acima) — sem
        // esta trava o update abaixo sobrescreveria o paid. Refunded continua
        // alterando (estorno de verdade precisa refletir no pedido).
        if (prev.status === 'paid' && newStatus !== 'paid' && newStatus !== 'refunded') {
          console.error('Webhook ignorado: pedido já pago não regride', { orderId, paymentId: dataId, status, amountMismatch });
          return NextResponse.json({ status: 'ok' });
        }

        await orderRef.update({
          status: newStatus,
          paymentId: String(dataId),
          paymentStatus: amountMismatch ? 'amount_mismatch' : status,
          paymentStatusDetail: payment.status_detail || null,
          paymentAmountMismatch: amountMismatch,
          // Pago pelo snapshot: reconcilia o doc com itens/cupom/total realmente
          // pagos, mesmo que cupom ou itens da tela/doc tenham mudado depois do
          // QR gerado (ex.: Pix barato gerado com item barato e itens trocados por
          // caros antes de pagar — o pago sai com os itens do snapshot).
          ...(newStatus === 'paid' && snapshot ? {
            total: Number(snapshot.expectedTotal),
            ...(Array.isArray(snapshot.items) && snapshot.items.length ? { items: snapshot.items } : {}),
            ...(Number(snapshot.subtotal) > 0 ? { subtotal: Number(snapshot.subtotal) } : {}),
            ...(snapshot.shipping != null && Number.isFinite(Number(snapshot.shipping))
              ? { 'shipping.price': Number(snapshot.shipping) } : {}),
            couponCode: snapshot.couponCode || null,
            // coupon.discount embutido com o teto do snapshot, nunca o cru do doc.
            coupon: snapshot.couponCode
              ? { ...(prev.coupon?.code === snapshot.couponCode ? prev.coupon : {}), code: snapshot.couponCode, discount: Number(snapshot.couponDiscount) || 0 }
              : null,
            couponDiscount: Number(snapshot.couponDiscount) || 0,
            pixDiscount: Number(snapshot.pixDiscount) || 0,
          } : {}),
          updatedAt: new Date(),
        });

        console.log('Pedido atualizado no Firestore:', { orderId, newStatus, amountMismatch });

        // 2. Alerta no Telegram se o valor pago não bater com o pedido
        if (amountMismatch && prev.mismatchNotified !== true) {
          try {
            const sent = await sendTelegram(
              `⚠️ Pagamento com valor errado!\n` +
              `Pedido #${orderId}\n` +
              `Pago: ${formatBRL(amountMismatch.paid)} — Valor do pedido: ${formatBRL(amountMismatch.expected)}\n` +
              `O pedido NÃO foi marcado como pago. Confira antes de enviar.`
            );
            if (sent) await orderRef.update({ mismatchNotified: true });
          } catch (telErr) {
            console.error('Erro ao enviar alerta para o Telegram:', telErr);
          }
        }

        // 3. Enviar aviso pelo Telegram se for PAGO e não notificado ainda
        if (newStatus === 'paid' && prev.paidNotified !== true) {
          try {
            const customerName = prev.customer?.name || 'Cliente';

            let msg = `💰 Nova venda!\n`;
            msg += `Pedido #${orderId}\n`;
            msg += `${customerName} — ${formatBRL(snapshot ? Number(snapshot.expectedTotal) : (prev.total || 0))}\n`;

            for (const item of (snapshot?.items?.length ? snapshot.items : prev.items) || []) {
              const specs = [item.selectedSize, item.selectedColor].filter(Boolean).join(', ');
              msg += `${item.quantity}x ${item.name}${specs ? ` (${specs})` : ''}\n`;
              // Link do fornecedor: é de lá que se compra e se confere se ainda tem.
              const pid = String(item.productId || item.id || '');
              const priv = pid ? (await db.collection('productsPrivate').doc(pid).get().catch(() => null))?.data() : null;
              const link = priv?.supplierUrl || priv?.sourceUrl;
              if (link) msg += `   Fornecedor: ${link}\n`;
            }

            const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'https://www.todabelaoficial.com.br';
            msg += `\nVer no painel: ${siteUrl}/?admin=true`;

            // Marca como notificado para evitar duplicidade
            if (await sendTelegram(msg)) {
              await orderRef.update({ paidNotified: true });
              console.log('Notificação Telegram enviada com sucesso');
            }
          } catch (telErr) {
            console.error('Erro ao enviar notificação para o Telegram:', telErr);
          }
        }

        // 4. Purchase na API de Conversões da Meta (1x por pedido pago)
        if (newStatus === 'paid' && prev.metaPurchaseSent !== true) {
          try {
            if (await sendPurchaseCapi(orderId, snapshot ? { ...prev, total: Number(snapshot.expectedTotal), ...(snapshot.items?.length ? { items: snapshot.items } : {}) } : prev)) await orderRef.update({ metaPurchaseSent: true });
          } catch (capiErr) {
            console.error('Erro ao enviar Purchase para a Meta:', capiErr);
          }
        }
      }
    }

    return NextResponse.json({ status: 'ok' });
  } catch (error) {
    console.error('Webhook Error:', error);
    return NextResponse.json({ status: 'error' }, { status: 500 });
  }
}

export async function GET() {
  return NextResponse.json({ status: 'webhook ativo' });
}
