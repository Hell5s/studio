import { NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/server/firebase-admin';
import { computeOrderTotal } from '@/lib/server/order-total';

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || 'https://www.todabelaoficial.com.br';

export async function POST(request: Request) {
  try {
    const { formData } = await request.json();

    if (!formData) throw new Error('Dados do formulário são obrigatórios');

    // O valor cobrado vem sempre do pedido salvo no banco, recalculado aqui no servidor.
    const orderId = String(formData.external_reference || '');
    if (!orderId) {
      return NextResponse.json({ message: 'Pedido não informado.' }, { status: 400 });
    }

    const db = await getAdminDb();
    const orderRef = db.collection('orders').doc(orderId);
    const orderSnap = await orderRef.get();
    if (!orderSnap.exists) {
      return NextResponse.json({ message: 'Pedido não encontrado.' }, { status: 404 });
    }
    const order = orderSnap.data();
    if (order.status !== 'pending') {
      return NextResponse.json({ message: 'Este pedido não está mais aguardando pagamento.' }, { status: 409 });
    }

    // Cupom aplicado/removido já na etapa de pagamento: o checkout manda o
    // couponCode atual (null = removido) e ele vale para este pagamento, depois
    // de validado no banco pelo computeOrderTotal — nunca pelo valor do cliente.
    // Sem o campo (clientes antigos), vale o couponCode já salvo no pedido.
    const hasCouponCode = Object.prototype.hasOwnProperty.call(formData, 'couponCode');
    const couponCode = hasCouponCode
      ? (String(formData.couponCode || '').trim().toUpperCase().slice(0, 64) || null)
      : (order.couponCode || null);
    const effectiveOrder = { ...order, couponCode };

    const computed = await computeOrderTotal(db, effectiveOrder, formData.payment_method_id);
    if (couponCode && !computed.couponValid) {
      return NextResponse.json({
        message: 'Este cupom não é mais válido para este pedido. Remova o cupom e tente de novo.',
        code: 'coupon_invalid',
      }, { status: 400 });
    }
    if (computed.problems.length || computed.total <= 0) {
      return NextResponse.json({ message: computed.problems[0] || 'Valor do pedido inválido.' }, { status: 400 });
    }
    if (Math.abs(Number(formData.transaction_amount) - computed.total) > 0.01) {
      return NextResponse.json({
        message: 'O valor do pedido foi atualizado. Volte para a etapa de entrega e confira o total.',
        expectedTotal: computed.total,
      }, { status: 409 });
    }

    // Snapshot deste pagamento (valor esperado + cupom + ITENS DESTE pagamento,
    // validados/copiados no servidor): é contra ele que o webhook compara o valor
    // pago e reconcilia o pedido, nunca contra o couponCode/total/items mutáveis
    // do doc público. Assim, aplicar/remover cupom depois que o QR Pix foi gerado
    // (inclusive pagar o QR antigo copiado fora da tela) não dessincroniza, e trocar
    // os itens do doc depois de gerar um Pix barato não faz o pedido pago sair com
    // itens caros: o webhook restaura os itens do snapshot ao confirmar.
    // O snapshot mora em ordersPrivate/{orderId} (só admin/servidor, via Admin SDK):
    // em /orders a dona pode atualizar o pedido pending sem whitelist de campos
    // (firestore.rules), então snapshot ali seria forjável pela cliente.
    // O pending é gravado antes de chamar o MP para cobrir webhook que chegue antes
    // da gravação por id (cartão aprovado na hora); depois do MP, grava por payment id.
    const paymentSnapshot = {
      expectedTotal: computed.total,
      subtotal: computed.subtotal,
      shipping: computed.shipping,
      couponCode,
      couponDiscount: computed.discount,
      pixDiscount: computed.pixDiscount,
      paymentMethodId: formData.payment_method_id || null,
      // Cópia dos itens como estavam no servidor ao gerar este pagamento
      // (JSON: sem undefined, que o Firestore rejeita).
      items: JSON.parse(JSON.stringify(Array.isArray(order.items) ? order.items : [])),
      createdAt: new Date(),
    };
    const privateRef = db.collection('ordersPrivate').doc(orderId);
    await privateRef.set({
      pendingPaymentSnapshot: paymentSnapshot,
      updatedAt: new Date(),
    }, { merge: true });

    await orderRef.update({
      // Limpa snapshot legado/forjado no doc público: ele não é mais lido por ninguém.
      pendingPaymentSnapshot: null,
      paymentSnapshots: null,
      subtotal: computed.subtotal,
      // Persiste o cupom usado neste pagamento no doc (exibição/painel); quem
      // decide no webhook é o snapshot privado em ordersPrivate.
      couponCode,
      coupon: couponCode
        ? (order.coupon?.code === couponCode ? order.coupon : { code: couponCode })
        : null,
      couponDiscount: computed.discount,
      pixDiscount: computed.pixDiscount,
      'shipping.price': computed.shipping,
      total: computed.total,
      updatedAt: new Date(),
    });

    const isPix = formData.payment_method_id === 'pix';
    const isBoleto = formData.payment_method_id === 'bolbradesco' || formData.payment_method_id === 'pec' || formData.payment_method_id === 'ticket';

    // Normalização dos dados do pagador para a API do Mercado Pago
    const payerEmail = formData.payer?.email || '';
    const firstName = formData.payer?.first_name || formData.payer?.firstName || 'Cliente';
    const lastName = formData.payer?.last_name || formData.payer?.lastName || 'Toda Bela';
    const identificationType = formData.payer?.identification?.type || 'CPF';
    const identificationNumber = (formData.payer?.identification?.number || '').replace(/\D/g, '');

    const paymentPayload: any = {
      transaction_amount: computed.total,
      description: formData.description || 'Compra na Toda Bela',
      payment_method_id: formData.payment_method_id,
      payer: {
        email: payerEmail,
        first_name: firstName,
        last_name: lastName,
        identification: {
          type: identificationType,
          number: identificationNumber,
        },
      },
      external_reference: orderId,
      notification_url: `${SITE_URL}/api/webhook/mercadopago`,
    };

    // Dados da compra para o antifraude do Mercado Pago (melhora a aprovação de cartão).
    const c = order.customer || {};
    const phone = String(c.phone || '').replace(/\D/g, '');
    const zip = String(c.zip || '').replace(/\D/g, '');
    paymentPayload.statement_descriptor = 'TODABELA';
    paymentPayload.additional_info = {
      items: (order.items || []).map((i: any) => ({
        id: String(i.productId || i.id || ''),
        title: String(i.name || 'Produto Toda Bela'),
        category_id: 'fashion',
        quantity: Number(i.quantity) || 1,
        unit_price: Number(i.price) || 0,
      })),
      payer: {
        first_name: firstName,
        last_name: lastName,
        ...(phone.length >= 10 && { phone: { area_code: phone.slice(0, 2), number: phone.slice(2) } }),
        address: { zip_code: zip, street_name: c.address || '' },
      },
      shipments: { receiver_address: { zip_code: zip, street_name: c.address || '', city_name: c.city || '', state_name: c.state || '' } },
    };

    // Adiciona endereço se disponível (Muitas vezes obrigatório para boleto)
    if (formData.payer?.address) {
      paymentPayload.payer.address = {
        zip_code: formData.payer.address.zip_code?.replace(/\D/g, ''),
        street_name: formData.payer.address.street_name,
        street_number: formData.payer.address.street_number,
        neighborhood: formData.payer.address.neighborhood,
        city: formData.payer.address.city,
        federal_unit: formData.payer.address.federal_unit,
      };
    }

    if (!isPix && !isBoleto) {
      paymentPayload.token = formData.token;
      // Débito/à vista pode vir sem installments do Brick: nunca mandar NaN ao MP.
    paymentPayload.installments = Number(formData.installments) >= 1 ? Number(formData.installments) : 1;
      paymentPayload.issuer_id = formData.issuer_id;
    }

    console.log('==== PAYLOAD ENVIADO AO MP ====');
    console.log(JSON.stringify(paymentPayload, null, 2));

    const response = await fetch('https://api.mercadopago.com/v1/payments', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${process.env.MERCADOPAGO_ACCESS_TOKEN}`,
        'Content-Type': 'application/json',
        'X-Idempotency-Key': `${formData.external_reference}-${Date.now()}`,
        ...(formData.device_id && { 'X-meli-session-id': String(formData.device_id) }),
      },
      body: JSON.stringify(paymentPayload),
    });

    const data = await response.json();

    console.log('==== RESPOSTA COMPLETA DO MP ====');
    console.log(JSON.stringify(data, null, 2));

    if (!response.ok) {
      // Sem pagamento criado no MP, o pending não pode virar fallback do webhook
      // para um pagamento antigo de outro valor.
      await privateRef.set({ pendingPaymentSnapshot: null }, { merge: true }).catch(() => {});
      return NextResponse.json({
        message: data.message || 'Erro ao processar pagamento',
        status_detail: data.status_detail || null,
        cause: data.cause,
        error: data
      }, { status: response.status });
    }

    // Snapshot por payment id em ordersPrivate: fecha os dois sentidos (gerar com
    // cupom -> remover -> pagar QR antigo; gerar sem -> aplicar -> pagar QR antigo
    // cheio), porque o webhook compara o pago com o esperado DESTE pagamento e
    // reconcilia itens/cupom/total dele. Se esta gravação falhar, o
    // pendingPaymentSnapshot privado (mesmos valores) cobre o webhook.
    if (data?.id) {
      await privateRef.update({
        [`paymentSnapshots.${String(data.id)}`]: paymentSnapshot,
      }).catch(async () => {
        // Doc privado ainda não existe (update não cria): cria já com o snapshot.
        await privateRef.set({
          paymentSnapshots: { [String(data.id)]: paymentSnapshot },
          updatedAt: new Date(),
        }, { merge: true });
      }).catch((e: any) => console.error('Erro ao gravar snapshot do pagamento:', e));
    }

    return NextResponse.json(data);
  } catch (error: any) {
    console.error('Payments API Exception:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}