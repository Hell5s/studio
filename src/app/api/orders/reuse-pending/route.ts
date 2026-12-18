import { NextResponse } from 'next/server';
import { getAdminDb, getAdminAuth } from '@/lib/server/firebase-admin';
import { findDuplicatePendingOrder, isDuplicatePendingOrder } from '@/lib/order-dedupe';

// Reutiliza pedido pendente idêntico (mesma cliente/itens/total/cupom, 48h)
// em vez de criar outro a cada tentativa recusada. Só devolve o ID do
// pedido; nenhum dado da cliente sai daqui.
export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null);
    const email = String(body?.email || '').trim().toLowerCase();
    const items = Array.isArray(body?.items) ? body.items.slice(0, 50) : [];
    const total = Number(body?.total);
    const couponCode = String(body?.couponCode || '').trim().toUpperCase() || null;
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || !items.length || !Number.isFinite(total) || total <= 0) {
      return NextResponse.json({ orderId: null });
    }
    const db = await getAdminDb();
    const snap = await db.collection('orders')
      .where('customer.email', '==', email)
      .limit(50)
      .get();
    const orders = snap.docs.map((d: any) => ({ id: d.id, ...d.data() }));
    let duplicate = findDuplicatePendingOrder(orders, { email, items, total, couponCode }, Date.now());
    // Telefone precisa bater também: e-mail+itens+total sozinhos permitiriam
    // puxar pedido pendente de outra pessoa sabendo o que ela comprou.
    const normPhone=(v:any)=>{const d=String(v||'').replace(/\D/g,'');return d.startsWith('55')&&d.length>11?d.slice(2):d;};
    const phone = normPhone(body?.phone);
    if (duplicate && (!phone || normPhone(duplicate.customer?.phone) !== phone)) {
      duplicate = null;
    }
    // Sessão guest nova tem uid novo: sem transferir a posse, as regras do
    // Firestore negam a gravação do checkout no pedido reutilizado (loop
    // de permission-denied). Transfere para o uid atual já validado acima.
    // uid só do token verificado: uid no corpo permitiria sequestrar o
    // pedido pendente de outra cliente sabendo e-mail/telefone/itens.
    let uid = ''; let tokenEmail = '';
    const authHeader = request.headers.get('authorization') || '';
    if (authHeader.startsWith('Bearer ')) {
      try { const d = await (await getAdminAuth()).verifyIdToken(authHeader.slice(7)); uid = d.uid; tokenEmail = String(d.email || '').toLowerCase(); } catch { uid = ''; }
    }
    // Sem transferir posse: só reutiliza quem já é dona (mesmo uid) ou conta
    // logada com o mesmo e-mail. Guest em sessão nova cria pedido novo —
    // reutilizar entregaria CPF/endereço a quem sabe e-mail+telefone.
    if (duplicate && duplicate.userId !== uid) duplicate = null; // só mesma sessão/dona
    if (duplicate) {
      // Revalida em transação (pago/cancelado na corrida não reutiliza) e
      // renova createdAt para o cron de 24h não cancelar pagamento novo.
      const ref = db.collection('orders').doc(duplicate.id);
      const ok = await db.runTransaction(async (tx:any)=>{
        const snap = await tx.get(ref); const cur = snap.exists ? snap.data() : null;
        if (!cur || cur.userId !== uid || normPhone(cur.customer?.phone) !== phone) return false;
        if (!isDuplicatePendingOrder({id:duplicate.id,...cur},{email,items,total,couponCode},Date.now())) return false;
        tx.update(ref, { createdAt: new Date(), updatedAt: new Date() });
        return true;
      }).catch(()=>false);
      if (!ok) duplicate = null;
    }
    return NextResponse.json({ orderId: duplicate?.id || null });
  } catch (e) {
    // Falha aqui não pode travar a compra: checkout segue criando pedido.
    console.error('Erro ao buscar pedido duplicado:', e);
    return NextResponse.json({ orderId: null });
  }
}
