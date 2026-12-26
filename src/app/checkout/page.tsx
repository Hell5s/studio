"use client";

import React, { useState, useEffect, useRef, Suspense, useMemo } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { 
  ShieldCheck, 
  ChevronRight, 
  ChevronLeft,
  MapPin, 
  User, 
  Loader2, 
  Package,
  Truck,
  CreditCard,
  Lock,
  QrCode,
  Copy,
  CheckCircle2,
  Clock,
  X,
  Tag,
  Ticket,
  Phone,
  Trash2,
  RefreshCw,
  BadgeCheck
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card } from '@/components/ui/card';
import { useToast } from '@/hooks/use-toast';
import { useUser, useFirestore, useMemoFirebase, useAuth, useDoc, errorEmitter, FirestorePermissionError } from '@/firebase';
import { doc, getDoc, setDoc, serverTimestamp } from 'firebase/firestore';
import { GoogleAuthProvider, signInWithPopup, signInAnonymously, createUserWithEmailAndPassword, signInWithEmailAndPassword } from 'firebase/auth';
import Link from 'next/link';
import { LogoMark } from '@/components/store/LogoMark';
import { cn, getItemImageUrl } from '@/lib/utils';
import { calcOrderTotal, calcPixDiscount, calcShippingPrice, capCombinedDiscounts, CEP_STORAGE_KEY, classifyCouponValidation, deliveryEstimateText, findShippingOption, generateOrderId, isValidUf, toNumber } from '@/lib/pricing';
import {
  buildPaymentAttemptSignature,
  CHECKOUT_ORDER_STORAGE_KEY,
  clearPaymentAttempt as clearStoredPaymentAttempt,
  itemsFingerprint,
  loadPaymentAttempt,
  markPaymentAttemptUnknown,
  preparePaymentAttempt,
} from '@/lib/payment-idempotency';
import { trackEvent } from '@/lib/metaPixel';
import { whatsappHref } from '@/lib/whatsapp';
import { PRIVATE_PRODUCT_FIELDS } from '@/lib/product-private';
import { initMercadoPago, Payment } from '@mercadopago/sdk-react';

type Step = 'identificacao' | 'entrega' | 'pagamento';

// Mensagens claras em pt-BR para as recusas do Mercado Pago (status_detail/cause),
// em vez de mostrar o código ou o texto em inglês que a API devolve.
const MP_STATUS_DETAIL_MESSAGES: Record<string, string> = {
  cc_rejected_insufficient_amount: 'Saldo ou limite insuficiente neste cartão. Tente outro cartão ou pague com Pix.',
  cc_rejected_bad_filled_card_number: 'Confira o número do cartão e tente de novo.',
  cc_rejected_bad_filled_date: 'Confira a data de validade do cartão e tente de novo.',
  cc_rejected_bad_filled_security_code: 'Confira o código de segurança (CVV) do cartão e tente de novo.',
  cc_rejected_bad_filled_other: 'Confira os dados do cartão e tente de novo.',
  cc_rejected_call_for_authorize: 'O banco pediu uma autorização para esta compra. Ligue para o banco ou tente outro cartão.',
  cc_rejected_card_disabled: 'Este cartão está bloqueado ou desativado. Ligue para o banco ou tente outro cartão.',
  cc_rejected_duplicated_payment: 'Este pagamento já foi feito. Se não reconhece, fale com a gente antes de pagar de novo.',
  cc_rejected_high_risk: 'O pagamento foi recusado por segurança. Tente outro cartão ou pague com Pix (aprovação na hora).',
  cc_rejected_max_attempts: 'Limite de tentativas neste cartão atingido. Tente outro cartão ou pague com Pix.',
  cc_rejected_blacklist: 'Este cartão não pôde ser usado nesta compra. Tente outro cartão ou pague com Pix.',
  cc_rejected_card_type_not_allowed: 'Este tipo de cartão não é aceito nesta compra. Tente outro cartão ou pague com Pix.',
  cc_rejected_invalid_installments: 'O número de parcelas escolhido não é aceito neste cartão. Escolha outra opção de parcelas.',
  cc_rejected_other_reason: 'O banco recusou o pagamento. Tente outro cartão ou pague com Pix (aprovação na hora).',
  pending_contingency: 'O pagamento está sendo processado pelo banco. Aguarde alguns minutos antes de tentar de novo.',
  pending_review_manual: 'O pagamento está em análise pelo Mercado Pago. Aguarde a confirmação antes de tentar de novo.',
};

function mpErrorMessage(result: any): string | null {
  const detail = result?.status_detail || result?.error?.status_detail;
  if (detail && MP_STATUS_DETAIL_MESSAGES[detail]) return MP_STATUS_DETAIL_MESSAGES[detail];
  const causes = result?.cause || result?.error?.cause;
  if (Array.isArray(causes)) {
    for (const cause of causes) {
      const code = String(cause?.code || '');
      if (MP_STATUS_DETAIL_MESSAGES[code]) return MP_STATUS_DETAIL_MESSAGES[code];
    }
  }
  return null;
}

// Erro cuja mensagem já está em pt-BR e pode ir para a tela. Qualquer outro
// erro (fetch caído, JSON inválido de um 502, exceção inesperada) NUNCA mostra
// error.message cru — o catch troca por mensagem genérica em pt-BR.
function userFacingError(message: string): Error {
  return Object.assign(new Error(message), { userFacing: true });
}
function checkoutErrorMessage(error: any, fallback: string): string {
  if (error?.userFacing && error?.message) return error.message;
  if (/fetch|network|load failed/i.test(error?.message || '')) {
    return 'Sua conexão caiu antes da resposta. Toque em pagar de novo — a tentativa é a mesma e não gera cobrança duplicada.';
  }
  return fallback;
}
// Mensagem do servidor só entra na tela se for de um código conhecido nosso
// (todas em pt-BR) ou erro 4xx nosso sem código; 5xx/desconhecido vira genérica.
const KNOWN_SERVER_CODES = new Set(['total_mismatch', 'coupon_invalid', 'invalid_installments', 'mp_error', 'mp_unknown_result', 'internal_error', 'order_problem', 'zero_total', 'payment_attempt_unknown', 'payment_in_progress', 'order_not_pending']);
function serverErrorMessage(result: any, status: number, fallback: string): string {
  const translated = mpErrorMessage(result);
  if (translated) return translated;
  if (typeof result?.message === 'string' && result.message
      && (KNOWN_SERVER_CODES.has(result?.code) || (!result?.code && status < 500))) {
    return result.message;
  }
  return fallback;
}
// Resposta definitiva encerra a tentativa de pagamento; 5xx/408/429 é resultado
// DESCONHECIDO (o MP pode ter criado a cobrança) e a chave de idempotência é
// MANTIDA para o retry devolver o pagamento original, sem duplicar.
function isDefinitivePaymentResponse(status: number): boolean {
  return status < 500 && status !== 408 && status !== 429;
}

function CheckoutContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { toast } = useToast();
  const db = useFirestore();
  const { user, isUserLoading } = useUser();
  const auth = useAuth();
  
  const [currentStep, setCurrentStep] = useState<Step>('identificacao');
  const [isProcessing, setIsProcessing] = useState(false);
  const [shippingPrice, setShippingPrice] = useState<number | null>(null);
  const [selectedShippingId, setSelectedShippingId] = useState<string | null>(null);
  const [sessionItems, setSessionItems] = useState<any[]>([]);
  const [isCheckingSession, setIsCheckingSession] = useState(true);
  const [isBrickReady, setIsBrickReady] = useState(false);
  const [currentOrderId, setCurrentOrderId] = useState<string | null>(null);

  // Estados de Cupom
  const [couponInput, setCouponInput] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<any>(null);
  const [couponLoading, setCouponLoading] = useState(false);
  const [couponError, setCouponError] = useState('');
  const [showCoupon, setShowCoupon] = useState(false);
  // Só mostra a tela de acesso se a entrada automática como visitante falhar.
  const [guestFailed, setGuestFailed] = useState(false);
  const guestTriedRef = useRef(false);

  const shippingSettingsRef = useMemoFirebase(() => doc(db, 'settings', 'shipping'), [db]);
  const { data: shippingSettings } = useDoc(shippingSettingsRef);
  const storeSettingsRef = useMemoFirebase(() => doc(db, 'settings', 'store'), [db]);
  const { data: storeSettings } = useDoc(storeSettingsRef);
  const supportPhone = (storeSettings?.whatsapp || '').replace(/\D/g, '');
  const initiatedRef = useRef(false);
  const shipOpts: any[] = shippingSettings?.options || [];
  const freeEverywhere = shipOpts.length > 0 && shipOpts.every(o => toNumber(o.priceSoutheastSouth) === 0 && toNumber(o.priceOtherRegions) === 0);

  // Auth States
  const [authMode, setAuthMode] = useState<'login' | 'register' | null>(null);
  const [authForm, setAuthForm] = useState({ email: '', password: '', nome: '' });
  const [authLoading, setAuthLoading] = useState(false);

  // Novos estados para o fluxo de pagamento personalizado
  const [paymentMethod, setPaymentMethod] = useState<'cartao' | 'pix' | 'boleto'>('pix');
  const [pixData, setPixData] = useState<{ qr_code: string; qr_code_base64: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [isPaymentConfirmed, setIsPaymentConfirmed] = useState(false);
  // Pedido já gravado no Firestore nesta sessão: ao voltar para a entrega e
  // confirmar de novo, NÃO regravar status/createdAt (rebaixaria pedido pago
  // para pending e trocaria a data de criação).
  const orderSavedRef = useRef(false);
  // Trava síncrona de processamento: o estado isProcessing só reflete no
  // próximo render, então clique duplo rápido (remover dois itens, pagar e
  // remover, aplicar cupom pagando) passava pela guarda de estado. O ref
  // fecha na hora; o estado continua mandando na UI.
  const isProcessingRef = useRef(false);
  const setProcessing = (value: boolean) => {
    isProcessingRef.current = value;
    setIsProcessing(value);
  };
  // Fila serializada de gravações no doc do pedido: sync de item, de cupom
  // e de preço executam um de cada vez, na ordem pedida, lendo o estado
  // mais recente na execução — sem isso, remoções concorrentes e a
  // revalidação de cupom sobrescreviam o doc fora de ordem e dessincronizavam
  // tela x pedido x total cobrado.
  const orderSyncQueueRef = useRef<Promise<void>>(Promise.resolve());
  const enqueueOrderSync = (task: () => Promise<void>): Promise<void> => {
    const run = orderSyncQueueRef.current.then(task, task);
    // A fila nunca morre por erro de uma gravação; quem chamou recebe o erro.
    orderSyncQueueRef.current = run.catch(() => {});
    return run;
  };
  // Só a revalidação de cupom mais recente pode aplicar resultado; resposta
  // de subtotal velho chegando depois é descartada.
  const couponRevalidateSeqRef = useRef(0);
  // Tentativa de pagamento atual (a chave em si vive persistida em
  // localStorage por pedido — ver preparePaymentAttempt — para sobreviver
  // a reload/outra aba). Só é descartada em resposta definitiva.
  const currentAttemptRef = useRef<{ orderId: string; key: string; wasUnknown: boolean } | null>(null);
  // Estado mais recente para as gravações enfileiradas lerem na execução,
  // não o closure do render em que foram pedidas. Atualizado a cada render
  // logo após o cálculo dos totais.
  const latestRef = useRef<any>({
    sessionItems: [], appliedCoupon: null, paymentMethod: 'pix', pixData: null,
    isPaymentConfirmed: false, currentOrderId: null, entregaState: '',
    selectedShippingId: null, shippingSettings: null, shippingPrice: null, subtotal: 0,
  });
  // Limpa tentativa persistida + pedido salvo para restauração (resultado
  // definitivo: aprovado, QR gerado, pedido já pago/cancelado).
  const clearAttemptAndStoredOrder = (orderId: string | null) => {
    try {
      clearStoredPaymentAttempt(localStorage, orderId);
      const raw = localStorage.getItem(CHECKOUT_ORDER_STORAGE_KEY);
      if (raw && JSON.parse(raw)?.orderId === orderId) {
        localStorage.removeItem(CHECKOUT_ORDER_STORAGE_KEY);
      }
    } catch {}
    if (currentAttemptRef.current?.orderId === orderId) currentAttemptRef.current = null;
  };

  // Form States
  const [identificacao, setIdentificacao] = useState({
    nome: '',
    email: '',
    cpf: '',
    telefone: ''
  });

  const [entrega, setEntrega] = useState({
    cep: '',
    endereco: '',
    numero: '',
    complemento: '',
    bairro: '',
    city: '',
    state: ''
  });

  const subtotal = useMemo(() => {
    return sessionItems.reduce((acc, it) => acc + ((it.price || 0) * (it.quantity || 1)), 0);
  }, [sessionItems]);

  const discount = appliedCoupon?.discount || 0;

  // Atualização dinâmica do preço de frete baseado na seleção e estado.
  // Sem UF válida o frete fica "a calcular" (null), nunca grátis por engano.
  useEffect(() => {
    const opt = findShippingOption(shippingSettings, selectedShippingId);
    if (opt && opt.id !== selectedShippingId) setSelectedShippingId(opt.id);
    // Limite de frete grátis continua comparando com o SUBTOTAL (antes do desconto)
    setShippingPrice(calcShippingPrice(shippingSettings, opt, entrega.state, subtotal));
  }, [entrega.state, shippingSettings, subtotal, selectedShippingId]);

  // Antifraude do Mercado Pago: identifica o aparelho (MP_DEVICE_SESSION_ID); sem ele muitos cartões são recusados por segurança.
  useEffect(() => {
    if (document.getElementById('mp-security')) return;
    const s = document.createElement('script');
    s.id = 'mp-security';
    s.src = 'https://www.mercadopago.com/v2/security.js';
    s.setAttribute('view', 'checkout');
    document.body.appendChild(s);
  }, []);

  // Cupom aplicado/removido já na etapa de pagamento precisa ir para o documento
  // do pedido: é dele que o servidor recalcula o total em /api/payments. Sem isso
  // o total da tela (com cupom) diverge do recalculado (sem cupom) e volta 409.
  // O couponCode também vai no corpo do pagamento (handlePaymentSubmit/Pix) como
  // garantia contra corrida entre esta gravação e o clique em pagar.
  // A gravação entra na fila serializada e lê o estado mais recente na
  // execução: revalidação de cupom concorrendo com remoção de item não
  // sobrescreve o doc com subtotal/total velhos.
  const syncCouponToOrder = (coupon: any) => {
    const latest = latestRef.current;
    // Pedido confirmado: cupom não mexe mais no doc (não sobrescreve pedido pago).
    if (latest.isPaymentConfirmed) return;
    if (latest.pixData) {
      // QR Pix já gerado: NÃO sincronizar o cupom novo no doc — o QR antigo
      // (inclusive copiado fora da tela) vale pelo snapshot do pagamento no
      // servidor. Limpa o QR da tela para forçar gerar um novo já com o cupom
      // atual; /api/payments persiste esse cupom ao criar o novo pagamento.
      setPixData(null);
      sessionStorage.removeItem('pix_data');
      toast({ title: 'Cupom atualizado', description: 'Gere um novo QR Code Pix para pagar com o novo total.' });
      return;
    }
    if (!latest.currentOrderId) return;
    enqueueOrderSync(async () => {
      const cur = latestRef.current;
      if (cur.isPaymentConfirmed || cur.pixData || !cur.currentOrderId) return;
      const items = cur.sessionItems;
      const curSubtotal = items.reduce((acc: number, it: any) => acc + ((it.price || 0) * (it.quantity || 1)), 0);
      const pix = cur.paymentMethod === 'pix' ? calcPixDiscount(items) : 0;
      const capped = capCombinedDiscounts(curSubtotal, coupon?.discount || 0, pix);
      // Frete recalculado na hora (não o estado, que pode estar um render atrás
      // quando o subtotal muda ao remover item e cruza o limite de frete grátis).
      const freshShipping = calcShippingPrice(
        cur.shippingSettings, findShippingOption(cur.shippingSettings, cur.selectedShippingId), cur.entregaState, curSubtotal,
      ) ?? cur.shippingPrice ?? 0;
      await setDoc(doc(db, 'orders', cur.currentOrderId), {
        couponCode: coupon?.code || null,
        couponDiscount: capped.couponDiscount,
        // coupon.discount embutido sempre com teto (subtotal atual).
        coupon: coupon ? { ...coupon, discount: capped.couponDiscount } : null,
        subtotal: curSubtotal,
        total: calcOrderTotal(curSubtotal, capped.totalDiscount, freshShipping),
        updatedAt: serverTimestamp(),
      }, { merge: true });
    }).catch((e) => {
      console.error('Erro ao sincronizar cupom no pedido:', e);
    });
  };

  // Revalidação de cupom serializada por sequência: só a mais recente aplica
  // resultado, e erro transitório (rede/5xx) NÃO remove o desconto — só
  // cupom definitivamente inválido remove, com aviso.
  const revalidateCoupon = async (code: string, requestedSubtotal: number, invalidMessage: string) => {
    const seq = ++couponRevalidateSeqRef.current;
    try {
      const res = await fetch('/api/cupons/validar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, subtotal: requestedSubtotal })
      });
      const data = await res.json().catch(() => null);
      if (seq !== couponRevalidateSeqRef.current) return; // resposta velha
      const latest = latestRef.current;
      // Subtotal/cupom mudaram desde o pedido: outra revalidação (ou a
      // remoção) já cuida; aplicar esta dessincronizaria o desconto.
      if (Math.abs(latest.subtotal - requestedSubtotal) > 0.01) return;
      if (!latest.appliedCoupon || latest.appliedCoupon.code !== code) return;
      if (latest.pixData || latest.isPaymentConfirmed) return;
      const outcome = classifyCouponValidation(res.status, data);
      if (outcome.kind === 'transient') {
        console.error('Erro transitório ao revalidar cupom; desconto mantido');
        return;
      }
      if (outcome.kind === 'invalid') {
        setAppliedCoupon(null);
        sessionStorage.removeItem('checkout_coupon');
        syncCouponToOrder(null);
        toast({
          title: "Cupom removido",
          description: outcome.message || invalidMessage,
          variant: "destructive"
        });
        return;
      }
      const cappedDiscount = capCombinedDiscounts(requestedSubtotal, outcome.discount, 0).couponDiscount;
      if (Math.abs(cappedDiscount - (latest.appliedCoupon.discount || 0)) > 0.01) {
        const updatedCoupon = { ...data, discount: cappedDiscount };
        setAppliedCoupon(updatedCoupon);
        sessionStorage.setItem('checkout_coupon', JSON.stringify(updatedCoupon));
        syncCouponToOrder(updatedCoupon);
      }
    } catch (e) {
      // Rede caiu: mantém o cupom; o servidor valida de verdade ao cobrar.
      console.error("Erro ao revalidar cupom; desconto mantido");
    }
  };

  // Re-validar cupom se o subtotal mudar
  useEffect(() => {
    if (appliedCoupon && subtotal > 0) {
      revalidateCoupon(appliedCoupon.code, subtotal, "As condições do pedido mudaram e o cupom não é mais válido.");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subtotal]);

  // Revalidar o cupom ao ENTRAR no pagamento: cupom que expirou/desativou
  // enquanto a cliente estava na entrega era descoberto só no clique em
  // pagar (erro/409). Aqui ele sai/atualiza antes, com aviso. Com QR Pix já
  // gerado ou pagamento confirmado não mexe (snapshot do servidor vale).
  useEffect(() => {
    if (currentStep !== 'pagamento' || !appliedCoupon || subtotal <= 0) return;
    if (pixData || isPaymentConfirmed) return;
    revalidateCoupon(appliedCoupon.code, subtotal, "Este cupom não é mais válido. Confira o total antes de pagar.");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentStep]);

  // Polling para verificar pagamento PIX conforme solicitado
  useEffect(() => {
    if (!currentOrderId || paymentMethod !== 'pix' || isPaymentConfirmed) return;

    const interval = setInterval(async () => {
      try {
        const response = await fetch(`/api/payments/status?orderId=${currentOrderId}`);
        const data = await response.json();

        if (data.status === 'approved' || data.status === 'paid' || data.status === 'Pago' || data.paymentStatus === 'approved') {
          clearInterval(interval);
          setIsPaymentConfirmed(true);
          toast({ title: "Pagamento confirmado! 🎉" });
          
          savePurchase(currentOrderId, totalGeral);
          clearAttemptAndStoredOrder(currentOrderId);
          sessionStorage.removeItem('checkout_items');
          sessionStorage.removeItem('checkout_coupon');
          sessionStorage.removeItem('pix_data');

          setTimeout(() => {
            router.push(`/pedido-confirmado?pedido=${currentOrderId}`);
          }, 3000);
        }
      } catch (error) {
        console.error('Erro ao verificar status:', error);
      }
    }, 5000);

    return () => clearInterval(interval);
  }, [currentOrderId, paymentMethod, toast, isPaymentConfirmed, router]);

  const contentIds = () => sessionItems.map(it => String(it.productId || it.id));
  const contents = () => sessionItems.map(it => ({ id: String(it.productId || it.id), quantity: it.quantity || 1, item_price: Number(it.price) || 0 }));
  const numItems = () => sessionItems.reduce((n, it) => n + (it.quantity || 1), 0);

  // InitiateCheckout: o carrinho já dispara ao tocar FINALIZAR COMPRA (flag ic_tracked);
  // aqui só cobre quem chega direto em /checkout, uma vez por sessão.
  useEffect(() => {
    if (initiatedRef.current || sessionItems.length === 0) return;
    initiatedRef.current = true;
    if (sessionStorage.getItem('ic_tracked')) return;
    sessionStorage.setItem('ic_tracked', '1');
    trackEvent('InitiateCheckout', { value: subtotal, currency: 'BRL', content_ids: contentIds(), contents: contents(), content_type: 'product', num_items: numItems(), ...((identificacao.email || user?.email) ? { user_data: { email: identificacao.email || user?.email, phone: identificacao.telefone || undefined } } : {}) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionItems]);

  // AddPaymentInfo: uma vez por sessão de checkout (troca de método não repete o evento).
  useEffect(() => {
    if (currentStep !== 'pagamento') return;
    if (sessionStorage.getItem('api_tracked')) return;
    sessionStorage.setItem('api_tracked', '1');
    // user_data (e-mail/telefone da identificação) vai só ao servidor, com hash
    // na rota CAPI — é o que faltava para EMQ sair de ~0% nesses campos.
    trackEvent('AddPaymentInfo', { value: totalGeral, currency: 'BRL', content_ids: contentIds(), content_type: 'product', num_items: numItems(), payment_method: paymentMethod, user_data: { email: identificacao.email || user?.email || undefined, phone: identificacao.telefone || undefined } });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentStep, paymentMethod]);

  // Guarda os dados da compra para a página de confirmação disparar o Purchase (1x por pedido).
  const savePurchase = (orderId: string | null, value: number) => {
    if (!orderId) return;
    sessionStorage.setItem('purchase_data', JSON.stringify({ orderId, value, content_ids: contentIds(), contents: contents(), num_items: numItems() }));
  };

  // Inicializa o SDK do Mercado Pago apenas quando necessário
  useEffect(() => {
    if (currentStep === 'pagamento') {
      initMercadoPago(process.env.NEXT_PUBLIC_MERCADOPAGO_PUBLIC_KEY || 'APP_USR-a7da70eb-433e-41a8-bd29-55ef74c24025', {
        locale: 'pt-BR',
      });
    }
  }, [currentStep]);

  // Carregar itens do sessionStorage. Se houve tentativa de pagamento com
  // resultado desconhecido (reload/outra aba no meio), restaura o MESMO
  // pedido para o retry reusar a chave persistida em vez de criar pedido e
  // cobrança novos. Só restaura com itens iguais, tentativa recente e
  // pedido ainda pendente no servidor; pago/cancelado limpa e avisa.
  useEffect(() => {
    const raw = sessionStorage.getItem('checkout_items');
    let items: any[] = [];
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          items = parsed;
          setSessionItems(items);
        }
        const rawCoupon = sessionStorage.getItem('checkout_coupon');
        if (rawCoupon) setAppliedCoupon(JSON.parse(rawCoupon)); // revalidado no servidor pelo efeito do subtotal
      } catch (e) {
        console.error("Erro ao processar itens da sessão:", e);
      }
    }
    if (items.length > 0) {
      (async () => {
        try {
          const rawOrder = localStorage.getItem(CHECKOUT_ORDER_STORAGE_KEY);
          if (!rawOrder) return;
          const stored = JSON.parse(rawOrder);
          if (!stored?.orderId || stored.fingerprint !== itemsFingerprint(items)) return;
          const attempt = loadPaymentAttempt(localStorage, stored.orderId);
          // Sem tentativa persistida (recusa definitiva limpou a chave) o
          // pedido pendente AINDA é o mesmo: restaurar evita pedido novo a
          // cada tentativa recusada (5 duplicados da Bethania, 17/12/2026).
          if (attempt && Date.now() - attempt.updatedAt > 20 * 60 * 60 * 1000) return;
          if (!attempt && (!stored.savedAt || Date.now() - stored.savedAt > 20 * 60 * 60 * 1000)) return;
          const res = await fetch(`/api/payments/status?orderId=${stored.orderId}`);
          const data = await res.json().catch(() => null);
          const status = data?.status;
          if (status === 'paid' || status === 'approved' || status === 'Pago') {
            clearAttemptAndStoredOrder(stored.orderId);
            sessionStorage.removeItem('checkout_items');
            sessionStorage.removeItem('checkout_coupon');
            toast({ title: "Pagamento já confirmado! 🎉", description: "Seu pedido anterior foi pago; não pague de novo." });
            router.push(`/pedido-confirmado?pedido=${stored.orderId}`);
            return;
          }
          if (status === 'canceled' || status === 'cancelled' || status === 'refunded') {
            clearAttemptAndStoredOrder(stored.orderId);
            return;
          }
          // Pendente (ou status indisponível): mesmo pedido, mesma chave.
          setCurrentOrderId(stored.orderId);
          orderSavedRef.current = true;
          toast({
            title: "Tentativa anterior não confirmada",
            description: "Retomamos o mesmo pedido. Ao pagar de novo com os mesmos dados, não gera cobrança duplicada.",
          });
        } catch (e) {
          console.error('Erro ao restaurar pedido da tentativa anterior:', e);
        }
      })();
    }

    const timer = setTimeout(() => {
        setIsCheckingSession(false);
    }, 1000);

    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Entrada direta como visitante: sem tela de login bloqueando o checkout.
  // Quem já tem conta entra pelo link discreto na identificação.
  useEffect(() => {
    if (isUserLoading || user || guestTriedRef.current) return;
    guestTriedRef.current = true;
    signInAnonymously(auth).catch((e) => {
      console.error("Guest Checkout Error:", e);
      setGuestFailed(true);
    });
  }, [isUserLoading, user, auth]);

  // CEP calculado na página do produto já vem preenchido, com endereço buscado.
  const cepRestoredRef = useRef(false);
  useEffect(() => {
    if (cepRestoredRef.current) return;
    cepRestoredRef.current = true;
    try {
      const savedCep = localStorage.getItem(CEP_STORAGE_KEY);
      if (savedCep) handleCepSearch(savedCep);
    } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Preencher dados automático
  useEffect(() => {
    if (user?.email) {
      setIdentificacao(prev => ({ 
        ...prev, 
        email: user.email || '',
        nome: user.displayName || prev.nome
      }));
    }
  }, [user]);

  const handleCepSearch = async (val: string) => {
    const cep = val.replace(/\D/g, '');
    setEntrega(prev => ({ ...prev, cep }));
    
    if (cep.length === 8) {
      try {
        const res = await fetch(`https://viacep.com.br/ws/${cep}/json/`);
        const data = await res.json();
        if (!data.erro) {
          try { localStorage.setItem(CEP_STORAGE_KEY, cep); } catch {}
          setEntrega(prev => ({
            ...prev,
            endereco: data.logradouro,
            bairro: data.bairro,
            city: data.localidade,
            state: data.uf
          }));
        }
      } catch (e) {
        console.error("Erro ao buscar CEP:", e);
      }
    }
  };

  // Desconto do Pix (10% só nos produtos elegíveis, item a item): entra no total
  // apenas com Pix selecionado; cartão/boleto pagam o total cheio. O servidor
  // recalcula igual em /api/payments e no webhook, com os preços do banco.
  const pixDiscountAll = useMemo(() => calcPixDiscount(sessionItems), [sessionItems]);
  // Teto conjunto cupom + Pix (igual ao servidor): a soma nunca passa do
  // subtotal, então o desconto Pix exibido é só o que sobrou após o cupom.
  const cappedDiscounts = capCombinedDiscounts(
    subtotal, discount, paymentMethod === 'pix' ? pixDiscountAll : 0,
  );
  // Desconto do cupom EXIBIDO e gravado no doc também com teto: cupom fixo
  // maior que o subtotal (ou que sobrou após remover item) não pode aparecer
  // como "- R$ 200" numa sacola de R$ 100 nem ir assim para o pedido.
  const couponDiscount = cappedDiscounts.couponDiscount;
  const pixDiscount = cappedDiscounts.pixDiscount;
  const cardTotal = calcOrderTotal(subtotal, capCombinedDiscounts(subtotal, discount, 0).couponDiscount, shippingPrice ?? 0);
  const totalGeral = calcOrderTotal(subtotal, cappedDiscounts.totalDiscount, shippingPrice ?? 0);
  // Cupom de 100% + frete grátis zera o total: o MP não cobra R$ 0, então o
  // pagamento trava com saída acionável (remover o cupom / falar no WhatsApp)
  // em vez de botão "Pagar R$ 0,00" devolvendo erro em loop.
  const isZeroTotal = subtotal > 0 && totalGeral <= 0;

  // Estado mais recente para fila de sync/revalidação lerem na execução.
  latestRef.current = {
    sessionItems, appliedCoupon, paymentMethod, pixData, isPaymentConfirmed,
    currentOrderId, entregaState: entrega.state, selectedShippingId,
    shippingSettings, shippingPrice, subtotal,
  };

  const handleGoogleAuth = async () => {
    if (authLoading) return;
    setAuthLoading(true);
    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      await signInWithPopup(auth, provider);
      toast({ title: "Bem-vinda!", description: "Conta verificada com sucesso." });
    } catch (e: any) {
      console.error("Google Auth Error:", e);
      let errorMsg = `Falha no acesso: ${e.code}`;
      
      if (e.code === 'auth/unauthorized-domain') {
        errorMsg = "Este domínio não está autorizado. Adicione a URL atual em: Console do Firebase > Auth > Settings > Authorized Domains.";
      } else if (e.code === 'auth/popup-closed-by-user') {
        errorMsg = "A janela de login foi fechada antes de concluir. Tente novamente.";
      } else if (e.code === 'auth/popup-blocked') {
        errorMsg = "O navegador bloqueou o pop-up de login. Por favor, autorize pop-ups para este site.";
      } else if (e.code === 'auth/operation-not-allowed') {
        errorMsg = "O login com Google não está habilitado no seu Console do Firebase.";
      }

      toast({ 
        title: "Erro no Login Google", 
        description: errorMsg, 
        variant: "destructive" 
      });
    } finally {
      setAuthLoading(false);
    }
  };

  // Compra sem conta: sessão anônima; e-mail/CPF/telefone continuam obrigatórios na identificação.
  const handleGuest = async () => {
    if (authLoading) return;
    setAuthLoading(true);
    try {
      await signInAnonymously(auth);
    } catch (e: any) {
      console.error("Guest Auth Error:", e);
      toast({ title: "Não foi possível continuar", description: "Tente novamente ou entre com sua conta.", variant: "destructive" });
    } finally {
      setAuthLoading(false);
    }
  };

  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    const email = authForm.email.trim();
    if (!email || !authForm.password) return;

    setAuthLoading(true);
    try {
      if (authMode === 'register') {
        await createUserWithEmailAndPassword(auth, email, authForm.password);
        setIdentificacao(prev => ({ ...prev, email: email, nome: authForm.nome }));
        toast({ title: "Conta criada!", description: "Bem-vinda à Toda Bela." });
      } else {
        await signInWithEmailAndPassword(auth, email, authForm.password);
        toast({ title: "Olá novamente!" });
      }
    } catch (error: any) {
      let errorMsg = "Verifique suas credenciais e tente novamente.";
      if (error.code === 'auth/wrong-password') errorMsg = "Senha incorreta.";
      if (error.code === 'auth/user-not-found') errorMsg = "E-mail não cadastrado.";
      if (error.code === 'auth/invalid-credential') errorMsg = "E-mail ou senha incorretos.";
      if (error.code === 'auth/too-many-requests') errorMsg = "Muitas tentativas falhas. Tente novamente mais tarde.";
      
      toast({ title: "Erro", description: errorMsg, variant: "destructive" });
    } finally {
      setAuthLoading(false);
    }
  };

  const handleApplyCoupon = async () => {
    // Durante pagamento/remoção em andamento, cupom não muda: mudaria o
    // total no meio da cobrança e dessincronizaria tela x pedido.
    if (isPaymentConfirmed || isProcessingRef.current || couponLoading || !couponInput.trim()) return;
    setCouponLoading(true);
    setCouponError('');
    try {
      const res = await fetch('/api/cupons/validar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: couponInput, subtotal })
      });
      const data = await res.json().catch(() => null);
      const outcome = classifyCouponValidation(res.status, data);
      if (outcome.kind === 'valid') {
        const applied = { ...data, discount: capCombinedDiscounts(subtotal, outcome.discount, 0).couponDiscount };
        setAppliedCoupon(applied);
        sessionStorage.setItem('checkout_coupon', JSON.stringify(applied));
        syncCouponToOrder(applied);
        setCouponInput('');
        toast({ title: "Cupom aplicado!" });
      } else if (outcome.kind === 'invalid') {
        setCouponError(outcome.message || 'Cupom inválido.');
      } else {
        setCouponError('Não foi possível validar o cupom agora. Confira sua conexão e tente de novo.');
      }
    } catch (e) {
      setCouponError('Não foi possível validar o cupom agora. Confira sua conexão e tente de novo.');
    } finally {
      setCouponLoading(false);
    }
  };

  // Total ou método mudou (ex.: cupom aplicado/removido no pagamento): o Brick
  // remonta pela key com o novo amount; até o onReady, mostra o carregamento.
  useEffect(() => {
    if (currentStep === 'pagamento' && paymentMethod !== 'pix') setIsBrickReady(false);
  }, [totalGeral, paymentMethod, currentStep]);

  const handleRemoveCoupon = () => {
    if (isPaymentConfirmed || isProcessingRef.current) return;
    setAppliedCoupon(null);
    sessionStorage.removeItem('checkout_coupon');
    syncCouponToOrder(null);
  };

  // CPF já informado na identificação vai pré-preenchido (editável) no documento
  // do titular do cartão, para a cliente não digitar o CPF duas vezes.
  const paymentInitialization = useMemo(() => {
    const cleanCpf = identificacao.cpf.replace(/\D/g, '');
    const names = identificacao.nome.trim().split(' ');
    
    return {
      amount: totalGeral,
      payer: {
        email: identificacao.email || user?.email || '',
        firstName: names[0] || 'Cliente',
        lastName: names.slice(1).join(' ') || 'Toda Bela',
        identification: { 
          type: 'CPF', 
          number: cleanCpf 
        },
        address: {
          zip_code: entrega.cep,
          street_name: entrega.endereco,
          street_number: entrega.numero,
          neighborhood: entrega.bairro,
          city: entrega.city,
          federal_unit: entrega.state,
        }
      },
    };
  }, [totalGeral, identificacao, user?.email, entrega]);

  const handleNextStep = async () => {
    if (currentStep === 'identificacao') {
      const cleanCpf = identificacao.cpf.replace(/\D/g, '');
      const cleanTelefone = identificacao.telefone.replace(/\D/g, '');
      
      const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identificacao.email.trim());
      if (!identificacao.nome.trim() || !validEmail || cleanCpf.length !== 11 || cleanTelefone.length < 10) {
        toast({ 
          title: "Campos obrigatórios", 
          description: "Preencha seu nome completo, um e-mail válido (para o recibo), CPF e telefone para continuar.", 
          variant: "destructive" 
        });
        return;
      }
      setCurrentStep('entrega');
    } else if (currentStep === 'entrega') {
      if (isProcessingRef.current) return;
      // Pagamento já confirmado: nunca regravar o pedido (rebaixaria o
      // status para pending) nem voltar ao fluxo de pagamento.
      if (isPaymentConfirmed) {
        toast({ title: "Pagamento já confirmado", description: "Seu pedido já foi pago e está sendo preparado.", variant: "destructive" });
        return;
      }
      if (!entrega.cep || !entrega.numero || !entrega.endereco) {
        toast({ title: "Dados de entrega", description: "Informe o CEP, número e endereço completo.", variant: "destructive" });
        return;
      }
      if (!isValidUf(entrega.state)) {
        toast({ title: "Estado (UF)", description: "Informe a sigla do seu estado, por exemplo SP ou BA.", variant: "destructive" });
        return;
      }
      if (shippingPrice === null) {
        toast({ title: "Frete", description: "Escolha uma opção de envio para continuar.", variant: "destructive" });
        return;
      }
      
      setProcessing(true);
      // Pedido pendente idêntico (mesma cliente/itens/total/cupom) é
      // reutilizado no servidor: tentativa recusada não cria pedido novo.
      let reusedOrderId: string | null = null;
      if (!currentOrderId) {
        try {
          const reuseRes = await fetch('/api/orders/reuse-pending', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(user ? { Authorization: `Bearer ${await user.getIdToken()}` } : {}),
            },
            body: JSON.stringify({
              email: identificacao.email.trim().toLowerCase(),
              items: sessionItems,
              total: totalGeral,
              couponCode: appliedCoupon?.code || null,
              phone: identificacao.telefone,
            }),
          });
          const reuseData = await reuseRes.json().catch(() => null);
          if (reuseData?.orderId) reusedOrderId = String(reuseData.orderId);
        } catch { /* segue criando pedido */ }
      }
      const finalId = currentOrderId || reusedOrderId || generateOrderId();
      if (reusedOrderId && !currentOrderId) orderSavedRef.current = true;
      setCurrentOrderId(finalId);
      const orderRef = doc(db, 'orders', finalId);

      const selectedOpt = findShippingOption(shippingSettings, selectedShippingId);

      const orderData = {
        orderNumber: finalId,
        userId: user?.uid || null,
        // Sem custo/fornecedor: o pedido é lido pela cliente em "Meus pedidos".
        items: sessionItems.map(({ ...item }) => {
          PRIVATE_PRODUCT_FIELDS.forEach(f => delete item[f]);
          return { ...item, productId: item.productId || item.id };
        }),
        customer: {
          name: identificacao.nome,
          email: identificacao.email.trim().toLowerCase(),
          cpf: identificacao.cpf,
          phone: identificacao.telefone,
          address: `${entrega.endereco}, ${entrega.numero} ${entrega.complemento}`,
          city: entrega.city,
          state: entrega.state.trim().toUpperCase(),
          zip: entrega.cep
        },
        subtotal: subtotal,
        total: totalGeral,
        // status/createdAt só na PRIMEIRA gravação: voltar da etapa de
        // pagamento (QR gerado ou até pago) e confirmar a entrega de novo
        // não pode rebaixar o pedido para pending nem trocar a criação.
        ...(orderSavedRef.current
          ? {}
          : { status: 'pending', createdAt: serverTimestamp() }),
        shipping: {
          optionId: selectedOpt?.id || null,
          method: selectedOpt?.name || 'Entrega Padrão',
          price: shippingPrice,
          days: selectedOpt?.days || ''
        },
        couponCode: appliedCoupon?.code || null,
        couponDiscount: couponDiscount,
        pixDiscount: pixDiscount,
        // coupon.discount embutido com teto, igual ao exibido/cobrado.
        coupon: appliedCoupon ? { ...appliedCoupon, discount: couponDiscount } : null,
        updatedAt: serverTimestamp(),
      };

      // Aguarda a gravação ANTES de avançar: sem o await, a cliente chegava
      // ao pagamento e /api/payments respondia "Pedido não encontrado" (ou
      // lia o pedido velho) quando a gravação atrasava/falhava em silêncio.
      try {
        await setDoc(orderRef, orderData, { merge: true });
      } catch (serverError) {
        const permissionError = new FirestorePermissionError({
          path: orderRef.path,
          operation: 'write',
          requestResourceData: orderData,
        });
        errorEmitter.emit('permission-error', permissionError);
        toast({
          title: "Não foi possível salvar seu pedido",
          description: "Confira sua conexão e toque em Confirmar Entrega de novo.",
          variant: "destructive",
        });
        setProcessing(false);
        return;
      }
      orderSavedRef.current = true;
      // Pedido salvo para restaurar o MESMO pedido após reload/outra aba se
      // uma tentativa de pagamento ficar sem resultado conhecido.
      try {
        localStorage.setItem(CHECKOUT_ORDER_STORAGE_KEY, JSON.stringify({
          orderId: finalId,
          fingerprint: itemsFingerprint(sessionItems), savedAt: Date.now(),
        }));
      } catch {}

      if (pixData) {
        // Entrega/itens mudaram depois do QR gerado: o QR antigo vale pelo
        // snapshot do servidor, mas a tela precisa gerar um novo com o
        // total atual (mesmo comportamento da troca de cupom).
        setPixData(null);
        sessionStorage.removeItem('pix_data');
        toast({ title: 'Dados atualizados', description: 'Gere um novo QR Code Pix para pagar com o total atual.' });
      }
      setCurrentStep('pagamento');
      setProcessing(false);
    }
  };

  // Chave de idempotência estável por tentativa, PERSISTIDA em localStorage
  // por pedido antes do fetch: a assinatura cobre pedido, método, total,
  // cupom, itens e — no cartão — parcelas, emissor e o cartão (BIN +
  // últimos 4 do additionalData do Brick; o token NÃO entra porque é de uso
  // único e muda a cada submit do mesmo cartão, o que quebraria o retry).
  // Retry após queda de rede/5xx, reload ou outra aba reusa a mesma chave e
  // o MP devolve o pagamento original. Trocar cartão/parcelas/total logo
  // após resultado desconhecido é BLOQUEADO aqui (e a guarda do servidor
  // bloqueia de novo consultando o MP): chave nova nesse momento é o
  // caminho da cobrança dupla. Só resposta definitiva encerra a tentativa.
  const getPaymentAttemptKey = (method: string, card?: {
    installments?: unknown; issuerId?: unknown; bin?: unknown; lastFourDigits?: unknown;
    cardholderName?: unknown; payerDoc?: unknown;
  }) => {
    if (!currentOrderId) {
      throw userFacingError('Seu pedido ainda não foi salvo. Volte para a entrega, confirme e tente pagar de novo.');
    }
    const signature = buildPaymentAttemptSignature({
      orderId: currentOrderId, method, total: totalGeral,
      couponCode: appliedCoupon?.code || null, items: sessionItems,
      installments: card?.installments, issuerId: card?.issuerId,
      bin: card?.bin, lastFourDigits: card?.lastFourDigits,
      cardholderName: card?.cardholderName, payerDoc: card?.payerDoc,
    });
    const prepared = preparePaymentAttempt({
      storage: localStorage,
      orderId: currentOrderId,
      signature,
      now: Date.now(),
      createKey: () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`),
    });
    if (!prepared.ok) {
      throw userFacingError('Uma tentativa anterior ainda não foi confirmada e pode ter gerado cobrança. Aguarde alguns minutos e confira seu e-mail e o app do banco antes de pagar com outro cartão, outras parcelas ou outro total. Pagar de novo com os mesmos dados não gera cobrança duplicada.');
    }
    currentAttemptRef.current = { orderId: currentOrderId, key: prepared.key, wasUnknown: prepared.wasUnknown };
    return prepared.key;
  };
  // Resultado definitivo encerra a tentativa persistida.
  const clearPaymentAttempt = () => {
    const attempt = currentAttemptRef.current;
    clearStoredPaymentAttempt(localStorage, attempt?.orderId || currentOrderId, attempt?.key);
    currentAttemptRef.current = null;
  };
  // Resultado desconhecido: tentativa fica persistida como 'unknown' para o
  // retry (mesmo após reload/outra aba) reusar a chave.
  const markAttemptUnknown = () => {
    const attempt = currentAttemptRef.current;
    if (attempt) markPaymentAttemptUnknown(localStorage, attempt.orderId, attempt.key, Date.now());
  };
  // Decide o destino da tentativa numa resposta de erro do servidor:
  // desconhecido/guarda mantém; definitivo encerra — exceto erro de
  // validação anterior ao MP num retry de tentativa desconhecida, porque a
  // tentativa original continua sem resolução (a guarda do servidor também
  // mantém o bloqueio até consultar o MP).
  const settleAttemptOnError = (status: number, result: any) => {
    const code = result?.code;
    if (!isDefinitivePaymentResponse(status)
      || code === 'payment_attempt_unknown' || code === 'payment_in_progress') {
      markAttemptUnknown();
      return;
    }
    if (code === 'order_not_pending') {
      clearAttemptAndStoredOrder(currentAttemptRef.current?.orderId || currentOrderId);
      return;
    }
    const preMpValidation = ['total_mismatch', 'coupon_invalid', 'invalid_installments', 'zero_total', 'order_problem'].includes(code);
    if (preMpValidation && currentAttemptRef.current?.wasUnknown) {
      markAttemptUnknown();
      return;
    }
    clearPaymentAttempt();
  };

  // Itens da sacola -> documento do pedido (sem campos privados), com subtotal,
  // descontos com teto, frete e total recalculados para ESTES itens. Sem isso,
  // remover item (ou corrigir preço no 409) só mudava a tela: o servidor lia os
  // itens velhos do doc, o total divergia e o 409 repetia em loop. Entra na
  // fila serializada e lê cupom/método/frete mais recentes na execução.
  const syncItemsToOrder = (items: any[]): Promise<void> => {
    if (!currentOrderId || !orderSavedRef.current || isPaymentConfirmed) return Promise.resolve();
    const orderId = currentOrderId;
    return enqueueOrderSync(async () => {
      const cur = latestRef.current;
      if (cur.isPaymentConfirmed) return;
      const newSubtotal = items.reduce((acc, it) => acc + ((it.price || 0) * (it.quantity || 1)), 0);
      const pix = cur.paymentMethod === 'pix' ? calcPixDiscount(items) : 0;
      const capped = capCombinedDiscounts(newSubtotal, cur.appliedCoupon?.discount || 0, pix);
      const opt = findShippingOption(cur.shippingSettings, cur.selectedShippingId);
      const freshShipping = calcShippingPrice(cur.shippingSettings, opt, cur.entregaState, newSubtotal);
      await setDoc(doc(db, 'orders', orderId), {
        items: items.map(({ ...item }) => {
          PRIVATE_PRODUCT_FIELDS.forEach(f => delete item[f]);
          return { ...item, productId: item.productId || item.id };
        }),
        subtotal: newSubtotal,
        couponCode: cur.appliedCoupon?.code || null,
        couponDiscount: capped.couponDiscount,
        // coupon.discount embutido recalculado com teto para o novo subtotal.
        coupon: cur.appliedCoupon ? { ...cur.appliedCoupon, discount: capped.couponDiscount } : null,
        pixDiscount: capped.pixDiscount,
        ...(freshShipping !== null ? {
          shipping: {
            optionId: opt?.id || null,
            method: opt?.name || 'Entrega Padrão',
            price: freshShipping,
            days: opt?.days || '',
          },
        } : {}),
        total: calcOrderTotal(newSubtotal, capped.totalDiscount, freshShipping ?? cur.shippingPrice ?? 0),
        updatedAt: serverTimestamp(),
      }, { merge: true });
    });
  };

  // 409 de total divergente: os preços da tela vêm congelados do
  // sessionStorage; recarrega o preço atual de cada produto do banco para a
  // cliente conferir o novo total e confirmar de novo (sem auto-pagar).
  const refreshItemPrices = async (): Promise<boolean> => {
    try {
      let changed = false;
      const updated = await Promise.all(sessionItems.map(async (item: any) => {
        const productId = item.productId || item.id;
        if (!productId) return item;
        const snap = await getDoc(doc(db, 'products', String(productId)));
        const price = snap.exists() ? toNumber((snap.data() as any)?.price) : 0;
        if (price > 0 && Math.abs(price - toNumber(item.price)) > 0.01) {
          changed = true;
          return { ...item, price };
        }
        return item;
      }));
      if (changed) {
        setSessionItems(updated);
        sessionStorage.setItem('checkout_items', JSON.stringify(updated));
        // Doc também: o snapshot do pagamento copia os itens do doc.
        await syncItemsToOrder(updated).catch((e) => console.error('Erro ao sincronizar itens corrigidos:', e));
      }
      return changed;
    } catch (e) {
      console.error('Erro ao atualizar preços dos itens:', e);
      return false;
    }
  };

  // Mensagem acionável para o 409 (antes era beco sem saída: voltar para a
  // entrega regravava os mesmos preços congelados e o 409 repetia).
  const totalMismatchMessage = async (result: any): Promise<string> => {
    const expected = Number(result?.expectedTotal);
    const expectedText = Number.isFinite(expected) && expected > 0
      ? ` O total atualizado é ${new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(expected)}.`
      : '';
    const refreshed = await refreshItemPrices();
    return refreshed
      ? `O preço de um item foi atualizado e já corrigimos sua sacola.${expectedText} Confira o novo total e tente pagar de novo.`
      : `O valor do pedido foi atualizado.${expectedText} Confira o total e o cupom na tela e tente de novo; se continuar, remova o cupom ou fale com a gente.`;
  };

  // additionalData (bin/lastFourDigits do cartão) é o 2º parâmetro do onSubmit do Brick.
  const handlePaymentSubmit = async ({ formData }: any, additionalData?: any) => {
    if (isProcessingRef.current) return;
    if (isZeroTotal) {
      toast({ title: "Total zerado pelo cupom", description: "Este cupom cobre todo o valor e não há o que cobrar. Remova o cupom para pagar normalmente ou fale com a gente no WhatsApp para concluir sem pagamento.", variant: "destructive" });
      return;
    }
    setProcessing(true);

    try {
      const response = await fetch('/api/payments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          formData: {
            ...formData,
            transaction_amount: totalGeral,
            couponCode: appliedCoupon?.code || null,
            idempotency_key: getPaymentAttemptKey(formData.payment_method_id || paymentMethod, {
              installments: formData.installments,
              issuerId: formData.issuer_id,
              bin: additionalData?.bin,
              lastFourDigits: additionalData?.lastFourDigits,
              cardholderName: additionalData?.cardholderName,
              payerDoc: formData.payer?.identification?.number,
            }),
            external_reference: currentOrderId,
            description: `Pedido Toda Bela #${currentOrderId}`,
            device_id: (window as any).MP_DEVICE_SESSION_ID,
            payer: {
              ...formData.payer,
              email: formData.payer?.email || identificacao.email || user?.email || '',
              first_name: formData.payer?.firstName || identificacao.nome.split(' ')[0],
              last_name: formData.payer?.lastName || identificacao.nome.split(' ').slice(1).join(' ') || 'Toda Bela',
              identification: formData.payer?.identification || { type: 'CPF', number: identificacao.cpf.replace(/\D/g, '') },
              address: {
                zip_code: entrega.cep,
                street_name: entrega.endereco,
                street_number: entrega.numero,
                neighborhood: entrega.bairro,
                city: entrega.city,
                federal_unit: entrega.state,
              }
            },
          }
        }),
      });

      // Corpo ilegível (ex.: 502 em HTML) = resultado desconhecido: mantém a
      // chave e pede retry, nunca mostra o erro de parse cru.
      const paymentResult = await response.json().catch(() => null);
      if (!paymentResult) {
        markAttemptUnknown();
        throw userFacingError('Não recebemos a confirmação do pagamento. Toque em pagar de novo — a tentativa é a mesma e não gera cobrança duplicada.');
      }

      if (!response.ok) {
        // Só resposta definitiva encerra a tentativa. 5xx/408/429 pode ter
        // criado a cobrança no MP: descartar a chave aqui faria o retry
        // gerar uma SEGUNDA cobrança.
        settleAttemptOnError(response.status, paymentResult);
        if (response.status === 409 && paymentResult?.code === 'total_mismatch') {
          throw userFacingError(await totalMismatchMessage(paymentResult));
        }
        throw userFacingError(serverErrorMessage(
          paymentResult, response.status,
          'Não foi possível confirmar o pagamento agora. Toque em pagar de novo — não gera cobrança duplicada.',
        ));
      }
      // Pagamento criado com status reconhecido (aprovado/pendente/recusado):
      // tentativa encerrada. Status estranho/ausente mantém a chave.
      if (['approved', 'pending', 'in_process', 'rejected', 'cancelled', 'authorized']
        .includes(paymentResult.status)) {
        clearPaymentAttempt();
      } else {
        markAttemptUnknown();
      }

      if (paymentResult.status === 'approved') {
        savePurchase(currentOrderId, totalGeral);
        clearAttemptAndStoredOrder(currentOrderId);
        sessionStorage.removeItem('checkout_items');
        sessionStorage.removeItem('checkout_coupon');
        router.push(`/pedido-confirmado?pedido=${currentOrderId}`);
      } else if (paymentResult.status === 'in_process' || paymentResult.status === 'pending') {
        clearAttemptAndStoredOrder(currentOrderId);
        sessionStorage.removeItem('checkout_items');
        sessionStorage.removeItem('checkout_coupon');
        
        const isBoleto = paymentResult.payment_method_id === 'bolbradesco' || paymentResult.payment_method_id === 'ticket';
        
        if (paymentResult.payment_method_id === 'pix' && paymentResult.point_of_interaction?.transaction_data) {
          sessionStorage.setItem('pix_data', JSON.stringify({
            qr_code: paymentResult.point_of_interaction.transaction_data.qr_code,
            qr_code_base64: paymentResult.point_of_interaction.transaction_data.qr_code_base64,
            ticket_url: paymentResult.point_of_interaction.transaction_data.ticket_url,
            orderId: paymentResult.external_reference,
            amount: paymentResult.transaction_amount,
          }));
          router.push('/pedido-pendente?metodo=pix');
        } else if (isBoleto && paymentResult.transaction_details?.external_resource_url) {
          sessionStorage.setItem('boleto_data', JSON.stringify({
            ticket_url: paymentResult.transaction_details.external_resource_url,
            orderId: paymentResult.external_reference,
            amount: paymentResult.transaction_amount,
          }));
          router.push('/pedido-pendente?metodo=boleto');
        } else {
          router.push('/pedido-pendente');
        }
      } else {
        toast({ title: "Pagamento não aprovado", description: mpErrorMessage(paymentResult) || "Seu pedido continua reservado. Pague com Pix (aprovação na hora) ou tente outro cartão.", variant: "destructive" });
      }
    } catch (error: any) {
      // Fetch que nem respondeu (rede) também é resultado desconhecido.
      if (!error?.userFacing) markAttemptUnknown();
      console.error('Payment Error:', error);
      toast({
        title: "Erro no Checkout",
        description: checkoutErrorMessage(error, 'Não foi possível processar o pagamento agora. Tente de novo ou pague com Pix.'),
        variant: "destructive",
      });
    } finally {
      setProcessing(false);
    }
  };

  const handlePixPayment = async () => {
    if (isProcessingRef.current) return;
    if (isZeroTotal) {
      toast({ title: "Total zerado pelo cupom", description: "Este cupom cobre todo o valor e não há o que cobrar. Remova o cupom para pagar normalmente ou fale com a gente no WhatsApp para concluir sem pagamento.", variant: "destructive" });
      return;
    }
    setProcessing(true);
    try {
      const response = await fetch('/api/payments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          formData: {
            payment_method_id: 'pix',
            transaction_amount: totalGeral,
            couponCode: appliedCoupon?.code || null,
            idempotency_key: getPaymentAttemptKey('pix'),
            external_reference: currentOrderId,
            description: `Pedido Toda Bela #${currentOrderId}`,
            device_id: (window as any).MP_DEVICE_SESSION_ID,
            payer: {
              email: identificacao.email || user?.email || '',
              first_name: identificacao.nome.split(' ')[0],
              last_name: identificacao.nome.split(' ').slice(1).join(' ') || 'Toda Bela',
              identification: { type: 'CPF', number: identificacao.cpf.replace(/\D/g, '') },
            },
          }
        }),
      });
      const result = await response.json().catch(() => null);
      if (!result) {
        markAttemptUnknown();
        throw userFacingError('Não recebemos a confirmação do Pix. Toque em pagar de novo — a tentativa é a mesma e não gera cobrança duplicada.');
      }

      if (!response.ok) {
        // 5xx/408/429: o QR pode ter sido criado; manter a chave faz o retry
        // devolver o mesmo Pix em vez de gerar outro.
        settleAttemptOnError(response.status, result);
        if (response.status === 409 && result?.code === 'total_mismatch') {
          throw userFacingError(await totalMismatchMessage(result));
        }
        // Nunca mostrar o texto cru do Mercado Pago (cause/detail em inglês):
        // tradução por status_detail ou a mensagem pt-BR do nosso servidor.
        throw userFacingError(serverErrorMessage(
          result, response.status,
          'Não foi possível confirmar o Pix agora. Toque em pagar de novo — não gera cobrança duplicada.',
        ));
      }

      if (result.point_of_interaction?.transaction_data) {
        // QR gerado: tentativa encerrada (gerar outro depois usa chave nova).
        clearAttemptAndStoredOrder(currentOrderId);
        sessionStorage.removeItem('checkout_items');
        sessionStorage.removeItem('checkout_coupon');
        setPixData({
          qr_code: result.point_of_interaction.transaction_data.qr_code,
          qr_code_base64: result.point_of_interaction.transaction_data.qr_code_base64,
        });

        // Polling: assim que o pagamento for confirmado, redireciona para meus-pedidos
        const pollOrderId = result.external_reference || currentOrderId;
        const interval = setInterval(async () => {
          try {
            const res = await fetch(`/api/payments/status?orderId=${pollOrderId}`);
            const data = await res.json();
            if (data.status === 'paid' || data.status === 'approved') {
              clearInterval(interval);
              setIsPaymentConfirmed(true);
              toast({ title: "Pagamento confirmado! 🎉" });
              
              savePurchase(pollOrderId, totalGeral);
              clearAttemptAndStoredOrder(pollOrderId);
              sessionStorage.removeItem('pix_data');
              setTimeout(() => {
                router.push(`/pedido-confirmado?pedido=${pollOrderId}`);
              }, 3000);
            }
          } catch (e) {}
        }, 5000);
      } else {
        // Pagamento criado sem QR na resposta: mantém a chave para o retry
        // recuperar o MESMO Pix, não criar um segundo.
        markAttemptUnknown();
        throw userFacingError('Não foi possível exibir o QR Code agora. Toque em pagar de novo — não gera cobrança duplicada.');
      }
    } catch (error: any) {
      if (!error?.userFacing) markAttemptUnknown();
      console.error('Payment Error:', error);
      toast({
        title: "Erro ao gerar PIX",
        description: checkoutErrorMessage(error, 'Não foi possível gerar o Pix agora. Confira seus dados e tente de novo.'),
        variant: "destructive"
      });
    } finally {
      setProcessing(false);
    }
  };

  const handleCopyPix = () => {
    if (pixData?.qr_code) {
      navigator.clipboard.writeText(pixData.qr_code);
      setCopied(true);
      setTimeout(() => setCopied(false), 3000);
    }
  };

  const handleRemoveItem = async (index: number) => {
    // Remover durante pagamento/remoção/salvamento em andamento dessincroniza
    // sacola x pedido x cobrança: trava síncrona (ref) + botões desabilitados.
    // Remoções concorrentes liam a mesma sacola velha e a última gravação
    // ressuscitava item já removido; agora uma remoção por vez, com sync
    // serializado na fila.
    if (isProcessingRef.current) return;
    // Depois do QR gerado (ou pagamento confirmado) remover item dessincroniza
    // sacola x pedido x QR: o pedido pago sairia com itens diferentes do que
    // a tela mostra. Para mudar os itens, a cliente volta à loja e refaz.
    if (isPaymentConfirmed) {
      toast({ title: "Pagamento já confirmado", description: "Seu pedido já foi pago; fale com a gente se precisar alterar algo.", variant: "destructive" });
      return;
    }
    if (pixData) {
      toast({ title: "QR Code já gerado", description: "Para mudar os itens, não pague este QR e refaça a compra pela loja.", variant: "destructive" });
      return;
    }
    const previousItems = latestRef.current.sessionItems;
    if (index < 0 || index >= previousItems.length) return;
    const newItems = previousItems.filter((_: any, i: number) => i !== index);
    setProcessing(true);
    setSessionItems(newItems);
    sessionStorage.setItem('checkout_items', JSON.stringify(newItems));
    try {
      // Já na etapa de pagamento o pedido existe no Firestore e o servidor
      // recalcula pelos itens DO DOC: sem sincronizar, a tela mostra o total
      // novo, o servidor cobra o velho e o 409 repete em loop. Se a gravação
      // falhar, volta a sacola para não dessincronizar tela x pedido.
      if (currentOrderId && orderSavedRef.current) {
        await syncItemsToOrder(newItems);
      }
      toast({ title: "Item removido" });
    } catch (e) {
      console.error('Erro ao remover item do pedido:', e);
      setSessionItems(previousItems);
      sessionStorage.setItem('checkout_items', JSON.stringify(previousItems));
      toast({ title: "Não foi possível remover o item", description: "Confira sua conexão e tente de novo.", variant: "destructive" });
    } finally {
      setProcessing(false);
    }
  };

  const formatPrice = (val: number) => 
    new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(val || 0);

  const steps: Step[] = ['identificacao', 'entrega', 'pagamento'];

  // Selos de confiança exibidos logo abaixo do botão de pagamento.
  const trustSeals = (
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 w-full max-w-lg mx-auto">
      {[
        { icon: BadgeCheck, label: 'Pagamento pelo Mercado Pago' },
        { icon: Lock, label: 'Compra protegida (SSL)' },
        { icon: RefreshCw, label: 'Troca em até 7 dias' },
        { icon: Truck, label: 'Pedido com rastreio' },
      ].map(({ icon: Icon, label }) => (
        <div key={label} className="flex flex-col items-center gap-1.5 rounded-xl border border-primary/15 bg-secondary/30 px-2 py-3 text-center">
          <Icon className="h-5 w-5 text-emerald-700" />
          <span className="text-[11px] font-bold leading-tight text-primary">{label}</span>
        </div>
      ))}
    </div>
  );
  const currentIndex = steps.indexOf(currentStep);

  if (isCheckingSession) {
    return (
      <div className="h-screen flex flex-col items-center justify-center bg-white space-y-6">
        <Loader2 className="h-12 w-12 animate-spin text-accent" />
        <p className="text-[12px] font-bold uppercase tracking-[0.4em] text-primary/70 animate-pulse text-center px-6">Sincronizando sua sacola...</p>
      </div>
    );
  }

  if (sessionItems.length === 0) {
    return (
      <div className="h-screen flex flex-col items-center justify-center bg-white p-10 text-center space-y-8">
        <Package className="h-16 w-16 text-primary/70" />
        <div className="space-y-2">
            <h1 className="text-2xl font-headline font-bold text-primary">Sua sacola está vazia</h1>
            <p className="text-muted-foreground italic font-light">Selecione peças extraordinárias antes de finalizar sua compra.</p>
        </div>
        <Button onClick={() => router.push('/')} className="rounded-full h-14 px-10 bg-primary text-white w-full max-w-xs">Voltar para a Loja</Button>
      </div>
    );
  }

  // Aguardando a sessão (logada ou visitante automática) sem mostrar login.
  if (!user && !guestFailed) {
    return (
      <div className="h-screen flex flex-col items-center justify-center bg-white space-y-6">
        <Loader2 className="h-12 w-12 animate-spin text-accent" />
        <p className="text-[12px] font-bold uppercase tracking-[0.4em] text-primary/70 animate-pulse text-center px-6">Preparando seu checkout...</p>
      </div>
    );
  }

  // Fallback: só aparece se a entrada como visitante falhar.
  if (!user) {
    return (
      <div className="min-h-screen bg-secondary/40 flex flex-col items-center justify-center px-4 py-12 w-full overflow-x-hidden">
        <div className="w-full max-w-md space-y-8">
          <div className="text-center space-y-3">
            <div className="flex justify-center mb-4"><LogoMark /></div>
            <p className="text-[12px] font-bold uppercase tracking-[0.4em] text-primary/70">Para finalizar sua compra</p>
            <h1 className="text-3xl font-headline font-bold text-primary">Como prefere continuar?</h1>
            <p className="text-sm text-muted-foreground italic font-light">Compre sem cadastro ou entre na sua conta Toda Bela</p>
          </div>

          <div className="bg-white rounded-[2.5rem] p-6 md:p-8 shadow-sm space-y-6 w-full">
            <button
              onClick={handleGuest}
              disabled={authLoading}
              className="w-full h-14 flex items-center justify-center gap-3 bg-primary text-white rounded-full hover:bg-accent transition-all shadow-lg disabled:opacity-50"
            >
              {authLoading ? <Loader2 className="animate-spin h-4 w-4" /> : (
                <>
                  <span className="text-[12px] font-bold uppercase tracking-widest">Comprar sem criar conta</span>
                  <ChevronRight className="h-4 w-4" />
                </>
              )}
            </button>
            <p className="text-[12px] text-center text-primary/70 -mt-3">Só precisamos do seu e-mail para enviar o recibo.</p>

            <div className="flex items-center gap-3">
              <div className="h-px flex-1 bg-primary/5" />
              <span className="text-[12px] text-primary/70 uppercase font-bold">ou entre na sua conta</span>
              <div className="h-px flex-1 bg-primary/5" />
            </div>

            <button
              onClick={handleGoogleAuth}
              disabled={authLoading}
              className="w-full h-14 flex items-center justify-center gap-3 border border-primary/10 rounded-full hover:bg-secondary/30 transition-all disabled:opacity-50"
            >
              {authLoading ? <Loader2 className="animate-spin h-4 w-4" /> : (
                <>
                  <svg className="h-5 w-5" viewBox="0 0 24 24">
                    <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
                    <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
                    <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z"/>
                    <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
                  </svg>
                  <span className="text-[12px] font-bold uppercase tracking-widest text-primary">Continuar com Google</span>
                </>
              )}
            </button>

            <div className="flex items-center gap-3">
              <div className="h-px flex-1 bg-primary/5" />
              <span className="text-[12px] text-primary/70 uppercase font-bold">ou</span>
              <div className="h-px flex-1 bg-primary/5" />
            </div>

            {!authMode && (
              <div className="grid grid-cols-2 gap-3 w-full">
                <button onClick={() => setAuthMode('login')} className="h-12 rounded-full border border-primary/10 text-[12px] font-bold uppercase tracking-widest text-primary hover:bg-primary hover:text-white transition-all">
                  Entrar
                </button>
                <button onClick={() => setAuthMode('register')} className="h-12 rounded-full bg-primary text-white text-[12px] font-bold uppercase tracking-widest hover:bg-accent transition-all">
                  Criar Conta
                </button>
              </div>
            )}

            {authMode && (
              <form onSubmit={handleEmailAuth} className="space-y-4 w-full">
                {authMode === 'register' && (
                  <div className="space-y-1.5">
                    <Label className="text-[12px] font-bold uppercase text-primary/70 ml-1">Nome Completo</Label>
                    <Input value={authForm.nome} onChange={e => setAuthForm({...authForm, nome: e.target.value})} className="h-12 rounded-xl bg-white border border-primary/25 px-4 text-[15px] font-medium text-foreground" required />
                  </div>
                )}
                <div className="space-y-1.5">
                  <Label className="text-[12px] font-bold uppercase text-primary/70 ml-1">E-mail</Label>
                  <Input type="email" value={authForm.email} onChange={e => setAuthForm({...authForm, email: e.target.value})} className="h-12 rounded-xl bg-white border border-primary/25 px-4 text-[15px] font-medium text-foreground" required />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-[12px] font-bold uppercase text-primary/70 ml-1">Senha</Label>
                  <Input type="password" value={authForm.password} onChange={e => setAuthForm({...authForm, password: e.target.value})} className="h-12 rounded-xl bg-white border border-primary/25 px-4 text-[15px] font-medium text-foreground" required />
                </div>
                <Button disabled={authLoading} className="w-full h-12 rounded-full bg-primary text-white font-bold uppercase tracking-widest text-[12px] shadow-lg">
                  {authLoading ? <Loader2 className="animate-spin h-4 w-4" /> : authMode === 'register' ? 'Criar Minha Conta' : 'Entrar na Conta'}
                </Button>
                <button type="button" onClick={() => setAuthMode(null)} className="w-full text-center text-[12px] font-bold uppercase text-primary/70 hover:text-primary py-2">
                  Voltar para opções
                </button>
              </form>
            )}
          </div>

          <button onClick={() => router.back()} className="w-full text-center text-[12px] font-bold uppercase tracking-widest text-primary/70 hover:text-primary flex items-center justify-center gap-2 py-4">
            <ChevronLeft className="h-3 w-3" /> Voltar para a loja
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-secondary/40 selection:bg-accent/30 w-full overflow-x-hidden flex flex-col">
      <header className="bg-white border-b border-primary/5 sticky top-0 z-50 w-full shrink-0">
        <div className="w-full px-4 md:px-6 h-16 md:h-24 flex items-center justify-between gap-4">
          <div className="flex-1 flex items-center">
             <button onClick={() => router.back()} className="text-primary/70 hover:text-primary transition-colors flex items-center gap-1 md:gap-2 text-[12px] md:text-[12px] font-bold uppercase tracking-widest">
                <ChevronLeft className="h-4 w-4 shrink-0" /> <span className="hidden sm:inline">Voltar</span>
             </button>
          </div>
          
          <Link href="/" className="flex shrink-0"><LogoMark /></Link>

          <div className="flex-1" />
        </div>

        <div className="bg-secondary/40 py-2 md:py-3 w-full border-t border-primary/10">
            <div className="max-w-lg mx-auto flex items-center justify-between px-4">
                {[
                    { id: 'identificacao', label: 'Dados' },
                    { id: 'entrega', label: 'Entrega' },
                    { id: 'pagamento', label: 'Pagamento' }
                ].map((s, idx) => {
                    const isClickable = idx < currentIndex && !isPaymentConfirmed;
                    return (
                        <React.Fragment key={s.id}>
                            <button 
                                onClick={() => isClickable && setCurrentStep(s.id as Step)}
                                disabled={!isClickable && currentStep !== s.id}
                                className={cn(
                                    "flex items-center gap-1.5 md:gap-2 text-[11px] md:text-[12px] font-black uppercase tracking-wide transition-all focus:outline-none",
                                    currentStep === s.id ? "text-primary" : (isClickable ? "text-primary/70 hover:text-primary" : "text-primary/70"),
                                    !isClickable && currentStep !== s.id && "cursor-default"
                                )}
                            >
                                <span className={cn(
                                    "h-4 w-4 md:h-5 md:w-5 rounded-full flex items-center justify-center text-[12px] md:text-[12px] transition-colors",
                                    currentStep === s.id ? "bg-primary text-white" : (isClickable ? "bg-emerald-600 text-white" : "bg-primary/10 text-primary/60")
                                )}>{idx + 1}</span>
                                <span>{s.label}</span>
                            </button>
                            {idx < 2 && <ChevronRight className="h-3 w-3 text-primary/70" />}
                        </React.Fragment>
                    );
                })}
            </div>
        </div>

        {/* Resumo fixo no mobile: peça, frete, prazo e total sempre visíveis */}
        <div className="lg:hidden bg-primary text-white px-4 py-2.5">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[12px] font-bold truncate">
                {sessionItems[0]?.name}
                {sessionItems.length > 1 && ` + ${sessionItems.length - 1} ${sessionItems.length > 2 ? 'itens' : 'item'}`}
              </p>
              <p className="text-[11px] text-white/85 truncate">
                {[
                  sessionItems[0]?.selectedColor && `Cor: ${sessionItems[0].selectedColor}`,
                  sessionItems[0]?.selectedSize && `Tam: ${sessionItems[0].selectedSize}`,
                  shippingPrice === null
                    ? (freeEverywhere ? 'Frete grátis' : 'Frete a calcular')
                    : shippingPrice === 0 ? 'Frete grátis' : `Frete ${formatPrice(shippingPrice)}`,
                  findShippingOption(shippingSettings, selectedShippingId)?.days
                    ? deliveryEstimateText(findShippingOption(shippingSettings, selectedShippingId).days)
                    : null,
                ].filter(Boolean).join(' · ')}
              </p>
            </div>
            <div className="text-right shrink-0">
              <p className="text-[10px] font-bold uppercase tracking-widest text-white/70">Total</p>
              <p className="text-lg font-black leading-none">{formatPrice(totalGeral)}</p>
            </div>
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-6xl mx-auto px-4 py-6 md:py-12 overflow-x-hidden">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-start">
          
          <div className="lg:col-span-8 space-y-6">
            
            <Card className={cn(
              "rounded-[1.5rem] md:rounded-[2.5rem] border border-primary/15 shadow-md transition-all duration-500 w-full",
              currentStep === 'identificacao' ? "bg-white px-4 py-6 md:p-10 opacity-100" : "bg-white px-4 py-6 md:p-10 opacity-70 pointer-events-none"
            )}>
              <div className="flex items-center gap-3 md:gap-4 mb-6 md:mb-8">
                <span className="h-9 w-9 rounded-full bg-primary text-white flex items-center justify-center shrink-0"><User className="h-4 w-4" /></span>
                <h2 className="text-lg md:text-xl font-headline font-bold text-primary uppercase tracking-wide">Identificação</h2>
              </div>

              {currentStep === 'identificacao' && user?.isAnonymous && (
                <div className="mb-6">
                  {!authMode ? (
                    <p className="text-[13px] text-primary/70">
                      Comprando sem cadastro.{' '}
                      <button onClick={() => setAuthMode('login')} className="font-bold text-primary underline underline-offset-4 hover:text-accent">
                        Já tem conta? Entrar
                      </button>
                    </p>
                  ) : (
                    <form onSubmit={handleEmailAuth} className="space-y-3 rounded-2xl border border-primary/10 bg-secondary/10 p-4">
                      <p className="text-[12px] font-bold uppercase tracking-widest text-primary">Entrar na sua conta</p>
                      <Input type="email" placeholder="E-mail" value={authForm.email} onChange={e => setAuthForm({...authForm, email: e.target.value})} className="h-12 rounded-xl bg-white border-none px-4" required />
                      <Input type="password" placeholder="Senha" value={authForm.password} onChange={e => setAuthForm({...authForm, password: e.target.value})} className="h-12 rounded-xl bg-white border-none px-4" required />
                      <div className="flex flex-wrap items-center gap-3">
                        <Button disabled={authLoading} className="h-11 px-6 rounded-full bg-primary text-white font-bold uppercase tracking-widest text-[12px]">
                          {authLoading ? <Loader2 className="animate-spin h-4 w-4" /> : 'Entrar'}
                        </Button>
                        <button type="button" onClick={handleGoogleAuth} disabled={authLoading} className="h-11 px-5 rounded-full border border-primary/15 bg-white text-[12px] font-bold uppercase tracking-widest text-primary">
                          Continuar com Google
                        </button>
                        <button type="button" onClick={() => setAuthMode(null)} className="text-[12px] font-bold uppercase text-primary/70 hover:text-primary">
                          Continuar sem conta
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              )}

              {currentStep === 'identificacao' && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 md:gap-5 animate-in fade-in slide-in-from-bottom-2">
                  <div className="md:col-span-2 space-y-1.5">
                    <Label className="text-[12px] font-black uppercase tracking-wide text-primary ml-1">Nome Completo</Label>
                    <Input value={identificacao.nome} onChange={e => setIdentificacao({...identificacao, nome: e.target.value})} className="h-12 md:h-14 rounded-xl bg-white border border-primary/25 px-4 w-full text-[15px] font-medium text-foreground placeholder:text-primary/40" required />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-[12px] font-black uppercase tracking-wide text-primary ml-1">E-mail</Label>
                    <Input type="email" value={identificacao.email} onChange={e => setIdentificacao({...identificacao, email: e.target.value})} className="h-12 md:h-14 rounded-xl bg-white border border-primary/25 px-4 w-full text-[15px] font-medium text-foreground placeholder:text-primary/40" required />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-[12px] font-black uppercase tracking-wide text-primary ml-1">CPF</Label>
                    <Input value={identificacao.cpf} onChange={e => setIdentificacao({...identificacao, cpf: e.target.value})} className="h-12 md:h-14 rounded-xl bg-white border border-primary/25 px-4 w-full text-[15px] font-medium text-foreground placeholder:text-primary/40" placeholder="000.000.000-00" required />
                  </div>
                  <div className="md:col-span-2 space-y-1.5">
                    <Label className="text-[12px] font-black uppercase tracking-wide text-primary ml-1">Telefone / WhatsApp</Label>
                    <Input value={identificacao.telefone} onChange={e => setIdentificacao({...identificacao, telefone: e.target.value})} className="h-12 md:h-14 rounded-xl bg-white border border-primary/25 px-4 w-full text-[15px] font-medium text-foreground placeholder:text-primary/40" placeholder="(00) 00000-0000" required />
                  </div>
                  <div className="md:col-span-2 pt-2 md:pt-4">
                    <Button onClick={handleNextStep} className="w-full h-14 rounded-full bg-primary text-white font-black uppercase whitespace-normal tracking-normal md:tracking-widest text-[13px] shadow-lg">Continuar para Entrega</Button>
                  </div>
                </div>
              )}
            </Card>

            <Card className={cn(
              "rounded-[1.5rem] md:rounded-[2.5rem] border border-primary/15 shadow-md transition-all duration-500 w-full",
              currentStep === 'entrega' ? "bg-white px-4 py-6 md:p-10 opacity-100" : "bg-white px-4 py-6 md:p-10 opacity-70 pointer-events-none"
            )}>
              <div className="flex items-center gap-3 md:gap-4 mb-6 md:mb-8">
                <span className="h-9 w-9 rounded-full bg-primary text-white flex items-center justify-center shrink-0"><MapPin className="h-4 w-4" /></span>
                <h2 className="text-lg md:text-xl font-headline font-bold text-primary uppercase tracking-wide">Entrega</h2>
              </div>

              {currentStep === 'entrega' && (
                <div className="space-y-6 animate-in fade-in slide-in-from-bottom-2">
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4 md:gap-5">
                    <div className="space-y-1.5">
                      <Label className="text-[12px] font-black uppercase tracking-wide text-primary ml-1">CEP</Label>
                      <Input value={entrega.cep} onChange={e => handleCepSearch(e.target.value)} maxLength={9} className="h-12 md:h-14 rounded-xl bg-white border border-primary/25 px-4 w-full text-[15px] font-medium text-foreground placeholder:text-primary/40" />
                    </div>
                    <div className="md:col-span-2 space-y-1.5">
                      <Label className="text-[12px] font-black uppercase tracking-wide text-primary ml-1">Endereço</Label>
                      <Input value={entrega.endereco} onChange={e => setEntrega({...entrega, endereco: e.target.value})} className="h-12 md:h-14 rounded-xl bg-white border border-primary/25 px-4 w-full text-[15px] font-medium text-foreground placeholder:text-primary/40" />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-[12px] font-black uppercase tracking-wide text-primary ml-1">Número</Label>
                      <Input value={entrega.numero} onChange={e => setEntrega({...entrega, numero: e.target.value})} className="h-12 md:h-14 rounded-xl bg-white border border-primary/25 px-4 w-full text-[15px] font-medium text-foreground placeholder:text-primary/40" />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-[12px] font-black uppercase tracking-wide text-primary ml-1">Cidade</Label>
                      <Input value={entrega.city} onChange={e => setEntrega({...entrega, city: e.target.value})} className="h-12 md:h-14 rounded-xl bg-white border border-primary/25 px-4 w-full text-[15px] font-medium text-foreground placeholder:text-primary/40" />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-[12px] font-black uppercase tracking-wide text-primary ml-1">UF</Label>
                      <Input value={entrega.state} onChange={e => setEntrega({...entrega, state: e.target.value.toUpperCase()})} maxLength={2} className="h-12 md:h-14 rounded-xl bg-white border border-primary/25 px-4 w-full text-[15px] font-medium text-foreground placeholder:text-primary/40" />
                    </div>
                  </div>

                  <div className="space-y-3 pt-2">
                    <Label className="text-[12px] font-black uppercase text-primary tracking-widest ml-1">Opção de Envio</Label>
                    <div className="grid gap-3">
                      {shippingSettings?.options?.map((opt: any) => {
                        const finalPrice = calcShippingPrice(shippingSettings, opt, entrega.state, subtotal);
                        const isSelected = selectedShippingId === opt.id;

                        return (
                          <button
                            key={opt.id}
                            disabled={isProcessing}
                            onClick={() => setSelectedShippingId(opt.id)}
                            className={cn(
                              "p-4 rounded-xl border transition-all flex items-center justify-between group",
                              isSelected 
                                ? "border-2 border-primary bg-primary/5 shadow-md" 
                                : "border border-primary/25 bg-white hover:border-primary/60"
                            )}
                          >
                            <div className="flex items-center gap-3">
                              <div className={cn(
                                "h-10 w-10 rounded-lg flex items-center justify-center transition-colors",
                                isSelected ? "bg-primary text-white" : "bg-secondary text-primary/70"
                              )}>
                                <Truck className="h-5 w-5" />
                              </div>
                              <div className="text-left">
                                <p className={cn("text-[13px] font-black", isSelected ? "text-primary" : "text-primary/80")}>{opt.name}</p>
                                <p className="text-[12px] text-muted-foreground italic">{deliveryEstimateText(opt.days)}</p>
                              </div>
                            </div>
                            <span className={cn("text-[13px] font-black", finalPrice === 0 ? "text-emerald-700" : "text-primary")}>
                              {finalPrice === null ? 'Informe a UF' : finalPrice === 0 ? 'GRÁTIS' : formatPrice(finalPrice)}
                            </span>
                          </button>
                        );
                      })}
                      {!shippingSettings?.options?.length && (
                        <div className="p-4 text-center border-2 border-dashed border-primary/10 rounded-xl">
                          <p className="text-[12px] text-muted-foreground uppercase font-bold tracking-widest">Configure opções de frete no Admin</p>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="pt-2 md:pt-4 flex flex-col sm:flex-row gap-3">
                    <Button variant="outline" onClick={() => setCurrentStep('identificacao')} className="h-14 px-8 rounded-full border-primary/10 text-primary uppercase text-[12px] font-bold order-2 sm:order-1 w-full sm:w-auto">Voltar</Button>
                    <Button onClick={handleNextStep} disabled={isProcessing} className="flex-1 h-14 rounded-full bg-primary text-white font-black uppercase whitespace-normal tracking-normal md:tracking-widest text-[13px] order-1 sm:order-2 shadow-lg w-full">
                      {isProcessing ? <Loader2 className="animate-spin h-4 w-4" /> : 'Confirmar Entrega'}
                    </Button>
                  </div>
                </div>
              )}
            </Card>

            <Card className={cn(
              "rounded-[1.5rem] md:rounded-[2.5rem] border border-primary/15 shadow-md transition-all duration-500 w-full",
              currentStep === 'pagamento' ? "bg-white px-4 py-6 md:p-10 opacity-100" : "bg-white px-4 py-6 md:p-10 opacity-70 pointer-events-none"
            )}>
              <div className="flex items-center gap-3 md:gap-4 mb-6 md:mb-8">
                <span className="h-9 w-9 rounded-full bg-primary text-white flex items-center justify-center shrink-0"><CreditCard className="h-4 w-4" /></span>
                <h2 className="text-lg md:text-xl font-headline font-bold text-primary uppercase tracking-wide">Pagamento Seguro</h2>
              </div>

              {sessionItems.length >= 2 && (
                <div className="flex items-start gap-3 bg-accent/5 border border-accent/15 rounded-2xl p-4 mb-6">
                  <Package className="h-4 w-4 text-accent flex-shrink-0 mt-0.5" />
                  <p className="text-[12px] text-primary/70 leading-relaxed">
                    Seu pedido tem mais de um produto. Como trabalhamos com fornecedores parceiros, cada peça pode ser enviada separadamente e chegar em dias diferentes — fique tranquila, é normal!
                  </p>
                </div>
              )}

              {currentStep === 'pagamento' && (
                <div className="animate-in fade-in slide-in-from-bottom-2 space-y-6 w-full">

                  {!pixData && (
                    <>
                      <div className="grid grid-cols-3 gap-2 md:gap-3 px-1 items-stretch">
                        <button disabled={isProcessing} onClick={() => setPaymentMethod('pix')} className={cn("flex flex-col items-center gap-2 p-3 md:p-4 rounded-2xl border-2 transition-all text-[13px] font-black uppercase tracking-widest w-full", paymentMethod === 'pix' ? "border-primary bg-primary text-white shadow-md" : "border-primary/25 bg-white text-primary hover:border-primary/60")}>
                          <QrCode className="h-5 w-5" />
                          <span className="text-center">PIX</span>
                        </button>
                        <button disabled={isProcessing} onClick={() => setPaymentMethod('cartao')} className={cn("flex flex-col items-center gap-2 p-3 md:p-4 rounded-2xl border-2 transition-all text-[13px] font-black uppercase tracking-widest w-full", paymentMethod === 'cartao' ? "border-primary bg-primary text-white shadow-md" : "border-primary/25 bg-white text-primary hover:border-primary/60")}>
                          <CreditCard className="h-5 w-5" />
                          <span className="text-center">Cartão</span>
                        </button>
                        <button disabled={isProcessing} onClick={() => setPaymentMethod('boleto')} className={cn("flex flex-col items-center gap-2 p-3 md:p-4 rounded-2xl border-2 transition-all text-[13px] font-black uppercase tracking-widest w-full", paymentMethod === 'boleto' ? "border-primary bg-primary text-white shadow-md" : "border-primary/25 bg-white text-primary hover:border-primary/60")}>
                          <Package className="h-5 w-5" />
                          <span className="text-center">Boleto</span>
                        </button>
                      </div>

                      <a href={whatsappHref('Oi! Quero finalizar minha compra na Toda Bela.', storeSettings?.whatsapp)} target="_blank" rel="noopener noreferrer" className="block text-center text-[13px] font-bold text-green-700 underline underline-offset-4 py-2">
                        Prefere comprar pelo WhatsApp? Fale com a gente
                      </a>

                      {paymentMethod === 'pix' && (
                        <div className="flex flex-col items-center gap-6 py-6 md:py-8">
                          <div className="h-16 w-16 md:h-20 md:w-20 bg-primary/10 rounded-full flex items-center justify-center">
                            <QrCode className="h-8 w-8 md:h-10 md:w-10 text-primary" />
                          </div>
                          <div className="text-center space-y-2 px-4">
                            <p className="text-lg md:text-xl font-headline font-bold text-primary">Pague {formatPrice(totalGeral)} com Pix</p>
                            <p className="text-[13px] text-primary/80 leading-relaxed">Ao finalizar, geramos o QR Code e o código copia e cola para você pagar no app do seu banco. A aprovação é na hora e seu pedido entra em produção imediatamente.</p>
                          </div>
                          {isZeroTotal && (
                            <p className="text-[13px] text-red-700 font-bold leading-relaxed max-w-sm">
                              O cupom zerou o total e não há valor para cobrar no Pix. Remova o cupom no resumo para pagar normalmente ou fale com a gente no WhatsApp para concluir sem pagamento.
                            </p>
                          )}
                          <Button onClick={handlePixPayment} disabled={isProcessing || isZeroTotal} className="h-14 px-8 rounded-full bg-primary text-white font-black uppercase tracking-wide text-[13px] shadow-lg w-full max-w-sm hover:bg-primary/90 disabled:opacity-50">
                            {isProcessing ? <Loader2 className="animate-spin h-4 w-4" /> : `Pagar ${formatPrice(totalGeral)} no Pix`}
                          </Button>
                          {trustSeals}
                        </div>
                      )}

                      {paymentMethod === 'cartao' && (
                        <div className="rounded-2xl border border-primary/20 bg-white p-4 space-y-2">
                          <p className="text-[12px] font-bold uppercase tracking-widest text-primary">Parcelamento no cartão</p>
                          <p className="text-[13px] text-primary/80">
                            Parcele em até <strong>10x de {formatPrice(totalGeral / 10)}</strong> no cartão de crédito.
                            As opções de parcelas aparecem no formulário abaixo ao preencher os dados do cartão.
                            Cartão de débito? Pague no <strong>Pix</strong> acima — sai da mesma conta, à vista e aprova na hora.
                          </p>
                          <div className="flex flex-wrap gap-1.5">
                            {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(n => (
                              <span key={n} className="px-2 py-1 rounded-md border border-primary/25 bg-white text-[11px] font-bold text-primary">
                                {n}x {formatPrice(totalGeral / n)}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}

                      {(paymentMethod === 'cartao' || paymentMethod === 'boleto') && isZeroTotal && (
                        <p className="text-[13px] text-red-700 font-bold leading-relaxed text-center px-4 py-6">
                          O cupom zerou o total e não há valor para cobrar. Remova o cupom no resumo para pagar normalmente ou fale com a gente no WhatsApp para concluir sem pagamento.
                        </p>
                      )}
                      {(paymentMethod === 'cartao' || paymentMethod === 'boleto') && !isZeroTotal && (
                        <div className="min-h-[400px] w-full">
                          <p className="text-lg md:text-xl font-headline font-bold text-primary text-center pb-4">
                            Pagar {formatPrice(totalGeral)} no {paymentMethod === 'cartao' ? 'cartão' : 'boleto'}
                          </p>
                          {!isBrickReady && (
                            <div className="flex flex-col items-center justify-center py-20 space-y-4">
                              <Loader2 className="h-8 w-8 animate-spin text-accent/40" />
                              <p className="text-[12px] font-bold uppercase tracking-widest text-primary/70">Criptografando ambiente seguro...</p>
                            </div>
                          )}
                          <Payment
                            key={`brick-${paymentMethod}-${totalGeral}`}
                            initialization={paymentInitialization}
                            customization={{
                              paymentMethods: {
                                minInstallments: 1,
                                maxInstallments: 10,
                                // Só crédito no Brick: débito virtual (ex.: Caixa) caía no seletor de
                                // parcelas vazio e travava a cliente (17/12/2026). Débito = à vista,
                                // coberto pelo Pix com aprovação na hora.
                                creditCard: paymentMethod === 'cartao' ? 'all' : undefined,
                                ticket: paymentMethod === 'boleto' ? (['bolbradesco'] as any) : undefined,
                              },
                              visual: {
                                style: {
                                  theme: 'default' as const,
                                  customVariables: {
                                    formBackgroundColor: '#ffffff',
                                    baseColor: '#6E3C47',
                                    inputBackgroundColor: '#ffffff',
                                    buttonTextColor: '#ffffff',
                                    borderRadiusLarge: '24px',
                                  }
                                }
                              }
                            }}
                            onSubmit={handlePaymentSubmit}
                            onReady={() => setIsBrickReady(true)}
                            onError={(error: any) => {
                              console.error('Erro no Brick do Mercado Pago:', error);
                              toast({
                                title: "Erro no formulário de pagamento",
                                description: mpErrorMessage(error) || "Não foi possível carregar o formulário do cartão. Confira sua conexão, recarregue a página ou pague com Pix.",
                                variant: "destructive",
                              });
                            }}
                          />
                          <div className="pt-4">{trustSeals}</div>
                        </div>
                      )}
                    </>
                  )}

                  {pixData && (
                    <div className="flex flex-col items-center gap-6 py-4 animate-in zoom-in-95 w-full">
                      {isPaymentConfirmed ? (
                        <div className="flex flex-col items-center justify-center space-y-6 py-10 animate-in fade-in zoom-in-95">
                          <div className="h-24 w-24 bg-emerald-100 rounded-full flex items-center justify-center text-emerald-600 shadow-lg shadow-emerald-100/50">
                            <CheckCircle2 className="h-12 w-12" />
                          </div>
                          <div className="text-center space-y-2">
                             <h3 className="text-2xl font-headline font-bold text-primary">Pagamento Aprovado!</h3>
                             <p className="text-sm text-muted-foreground italic">Redirecionando para seus pedidos...</p>
                          </div>
                        </div>
                      ) : (
                        <>
                          <div className="bg-white p-4 md:p-5 rounded-3xl shadow-sm border border-primary/5">
                            <img src={`data:image/png;base64,${pixData.qr_code_base64}`} alt="QR Code PIX" className="w-52 h-56 md:w-64 md:h-64 max-w-full" />
                          </div>
                          <div className="w-full max-w-md space-y-4 px-4">
                            <p className="text-[12px] font-bold uppercase tracking-widest text-primary/70 text-center">PIX Copia e Cola</p>
                            <div className="flex flex-col sm:flex-row gap-3">
                              <div className="flex-1 bg-secondary/20 rounded-xl px-4 py-3.5 text-[12px] text-primary/70 font-mono truncate border border-primary/5">
                                {pixData.qr_code}
                              </div>
                              <button onClick={handleCopyPix} className="shrink-0 h-12 px-6 rounded-xl bg-primary text-white flex items-center justify-center gap-2 text-[12px] font-bold uppercase tracking-widest hover:bg-accent transition-all shadow-md w-full sm:w-auto">
                                {copied ? <CheckCircle2 className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                                {copied ? 'Copiado!' : 'Copiar Código'}
                              </button>
                            </div>
                            <p className="text-[12px] text-center text-muted-foreground uppercase tracking-widest opacity-60">
                              QR Code válido por 30 minutos • Pagamento instantâneo
                            </p>
                            <p className="text-[12px] text-center text-accent font-bold uppercase tracking-widest animate-pulse">
                              Aguardando confirmação do pagamento...
                            </p>
                          </div>
                        </>
                      )}
                    </div>
                  )}

                  {!pixData && (
                    <div className="flex items-start gap-3 rounded-2xl bg-secondary/20 border border-primary/5 p-4">
                      <ShieldCheck className="h-5 w-5 text-emerald-600 shrink-0 mt-0.5" />
                      <p className="text-[12px] text-primary/80 leading-relaxed">
                        Seus dados de pagamento vão direto e criptografados para o <strong>Mercado Pago</strong>. A Toda Bela não vê nem guarda o número do seu cartão.
                      </p>
                    </div>
                  )}

                  {/* Alterado para permitir trocar dados livremente no mobile.
                      Pagamento confirmado: sem voltar (não regravar pedido pago). */}
                  {!isPaymentConfirmed && (
                  <div className="pt-4 border-t border-primary/5 w-full">
                    <button disabled={isProcessing} onClick={() => setCurrentStep('entrega')} className="text-[12px] font-bold uppercase tracking-widest text-primary/70 hover:text-primary flex items-center gap-2 py-2 disabled:opacity-40">
                      <ChevronLeft className="h-3 w-3" /> Alterar Dados de Entrega
                    </button>
                  </div>
                  )}
                </div>
              )}
            </Card>
          </div>

          <aside className="lg:col-span-4 space-y-4 md:space-y-6 lg:sticky lg:top-24 w-full">
            <Card className="rounded-[1.5rem] md:rounded-[2.5rem] border border-primary/15 bg-white shadow-md p-6 md:p-8 space-y-6">
               <div className="flex items-center gap-3 text-primary border-b border-primary/10 pb-4">
                  <Package className="h-5 w-5" />
                  <h3 className="text-[13px] font-black uppercase tracking-[0.25em]">Resumo do pedido</h3>
               </div>
               <div className="space-y-4 max-h-[400px] overflow-y-auto no-scrollbar pr-1">
                  {sessionItems.map((item: any, i: number) => {
                    const imageUrl = getItemImageUrl(item.image);
                    return (
                      <div key={i} className="flex gap-4 items-center group relative">
                         <div className="w-12 aspect-[3/5] rounded-lg bg-secondary/30 overflow-hidden shrink-0 border border-primary/5 relative">
                            {imageUrl ? (
                              <img src={imageUrl} className="h-full w-full object-cover" alt={item.name} />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center text-primary/70">
                                <Package className="h-6 w-6" />
                              </div>
                            )}
                         </div>
                         <div className="flex-1 min-w-0">
                            <p className="text-[12px] font-bold text-primary uppercase truncate pr-4">{item.name}</p>
                            {(item.selectedColor || item.selectedSize) && (
                              <p className="text-[12px] text-primary/80 font-semibold truncate">
                                {[item.selectedColor && `Cor: ${item.selectedColor}`, item.selectedSize && `Tam: ${item.selectedSize}`].filter(Boolean).join(' · ')}
                              </p>
                            )}
                            <p className="text-[12px] text-muted-foreground italic truncate">{item.quantity}un • {formatPrice(item.price)}</p>
                         </div>
                         <div className="flex flex-col items-end gap-1 shrink-0">
                           <p className="text-[12px] font-bold text-primary whitespace-nowrap">{formatPrice(item.price * item.quantity)}</p>
                           <button
                             onClick={() => handleRemoveItem(i)}
                             disabled={!!pixData || isPaymentConfirmed || isProcessing}
                             aria-label={`Remover ${item.name}`}
                             title={pixData || isPaymentConfirmed ? "Itens travados após gerar o QR/pagar" : "Remover item"}
                             className="text-primary/70 hover:text-red-600 hover:bg-red-50 rounded-full h-10 w-10 flex items-center justify-center transition-colors disabled:opacity-30 disabled:pointer-events-none"
                           >
                             <Trash2 className="h-4 w-4" />
                           </button>
                         </div>
                      </div>
                    );
                  })}
               </div>

               {/* Seção de Cupom */}
               <div className="pt-4 border-t border-primary/5 space-y-3">
                  {!appliedCoupon && !showCoupon ? (
                    <button onClick={() => setShowCoupon(true)} className="flex items-center gap-2 text-[12px] font-bold uppercase tracking-widest text-primary/70 hover:text-primary underline underline-offset-4">
                      <Tag className="h-3 w-3" /> Tem um cupom?
                    </button>
                  ) : (
                  <>
                  <div className="flex items-center gap-2 text-accent">
                     <Tag className="h-3 w-3" />
                     <span className="text-[12px] font-bold uppercase tracking-widest">Cupom de Desconto</span>
                  </div>

                  {appliedCoupon ? (
                    <div className="flex items-center justify-between bg-emerald-50 p-3 rounded-xl border border-emerald-100 animate-in zoom-in-95">
                       <div className="flex items-center gap-2">
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                          <span className="text-[12px] font-black text-emerald-700 uppercase tracking-tight">CUPOM {appliedCoupon.code}</span>
                       </div>
                       <button
                        onClick={handleRemoveCoupon}
                        disabled={isPaymentConfirmed || isProcessing}
                        className="text-[12px] font-bold uppercase text-primary/70 hover:text-primary transition-colors flex items-center gap-1"
                       >
                         Remover <X className="h-3 w-3" />
                       </button>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <div className="flex gap-2">
                        <Input 
                          value={couponInput}
                          onChange={e => setCouponInput(e.target.value.toUpperCase())}
                          placeholder="CÓDIGO"
                          className="h-10 text-[12px] font-bold uppercase tracking-widest border-primary/10 rounded-xl bg-secondary/10"
                        />
                        <Button 
                          onClick={handleApplyCoupon}
                          disabled={couponLoading || isPaymentConfirmed || isProcessing || !couponInput.trim()}
                          variant="outline"
                          className="h-10 px-4 rounded-xl border-primary text-primary font-bold uppercase text-[12px] tracking-widest hover:bg-primary hover:text-white transition-all"
                        >
                          {couponLoading ? <Loader2 className="h-3 w-3 animate-spin" /> : 'APLICAR'}
                        </Button>
                      </div>
                      {couponError && (
                        <p className="text-[12px] text-red-500 font-bold uppercase tracking-tighter ml-1">{couponError}</p>
                      )}
                    </div>
                  )}
                  </>
                  )}
               </div>

               <div className="space-y-2.5 pt-4 border-t border-primary/5 w-full">
                  <div className="flex justify-between text-[13px] text-primary/80 uppercase font-bold tracking-tight"><span>Subtotal</span><span className="font-black text-primary">{formatPrice(subtotal)}</span></div>
                  
                  {appliedCoupon && (
                    <div className="flex justify-between text-[12px] text-emerald-600 uppercase font-black tracking-tight animate-in slide-in-from-top-2">
                      <span>Desconto ({appliedCoupon.code})</span>
                      <span>- {formatPrice(couponDiscount)}</span>
                    </div>
                  )}

                  {pixDiscount > 0 && (
                    <div className="flex justify-between text-[12px] text-emerald-600 uppercase font-black tracking-tight animate-in slide-in-from-top-2">
                      <span>Desconto Pix (10% OFF)</span>
                      <span>- {formatPrice(pixDiscount)}</span>
                    </div>
                  )}
                  {pixDiscountAll > 0 && paymentMethod !== 'pix' && currentStep === 'pagamento' && capCombinedDiscounts(subtotal, discount, pixDiscountAll).pixDiscount > 0 && (
                    <p className="text-[12px] text-emerald-700 font-bold">Pagando no Pix, você economiza {formatPrice(capCombinedDiscounts(subtotal, discount, pixDiscountAll).pixDiscount)} nesta compra.</p>
                  )}

                  <div className="flex justify-between text-[13px] text-primary/80 uppercase font-bold tracking-tight"><span>Envio</span><span className={freeEverywhere || shippingPrice === 0 ? 'text-emerald-700' : ''}>{shippingPrice === null ? (freeEverywhere ? 'Grátis para todo o Brasil' : 'A calcular') : shippingPrice === 0 ? 'Grátis' : formatPrice(shippingPrice)}</span></div>
                  {findShippingOption(shippingSettings, selectedShippingId)?.days && (
                    <p className="text-[12px] text-primary/70">Entrega estimada: {deliveryEstimateText(findShippingOption(shippingSettings, selectedShippingId).days)}</p>
                  )}
                  
                  <div className="flex justify-between items-end pt-4">
                    <span className="text-sm font-black uppercase text-primary tracking-wide shrink-0">Total</span>
                    <div className="text-right min-w-0">
                       <span className="text-3xl md:text-4xl font-headline font-bold text-primary leading-none block truncate">{formatPrice(totalGeral)}</span>
                       <span className="text-[12px] text-primary/80 font-semibold block mt-1">ou 10x de {formatPrice(cardTotal / 10)} no cartão</span>
                    </div>
                  </div>
               </div>
            </Card>

            {supportPhone && (
              <a href={`https://wa.me/${supportPhone.startsWith('55') ? supportPhone : '55' + supportPhone}`} target="_blank" rel="noopener noreferrer" className="flex items-center gap-3 p-4 bg-white rounded-2xl border border-primary/10 text-primary hover:bg-secondary/20 min-h-12">
                <Phone className="h-5 w-5 text-emerald-600 shrink-0" />
                <span className="text-[13px]">Dúvidas? Fale conosco no WhatsApp <strong>{storeSettings.whatsapp}</strong></span>
              </a>
            )}

            <div className="p-5 md:p-6 bg-white rounded-[1.5rem] md:rounded-[2rem] space-y-4 border border-primary/15 shadow-sm">
               <h4 className="text-[13px] font-black uppercase tracking-widest text-primary">Compra 100% segura</h4>
               <ul className="space-y-3 text-[13px] text-primary/80">
                  <li className="flex gap-3"><Lock className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" /><span><strong>Dados protegidos</strong> por criptografia SSL de ponta a ponta.</span></li>
                  <li className="flex gap-3"><BadgeCheck className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" /><span><strong>Pagamento pelo Mercado Pago</strong>: Pix, cartão em até 10x ou boleto.</span></li>
                  <li className="flex gap-3"><RefreshCw className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" /><span><strong>Troca ou devolução</strong> em até 7 dias após receber, como garante o Código do Consumidor.</span></li>
                  <li className="flex gap-3"><Truck className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" /><span><strong>Acompanhe a entrega</strong> com código de rastreio na sua área de pedidos.</span></li>
               </ul>
               <div className="flex flex-wrap gap-2 pt-3 border-t border-primary/5">
                  {['PIX', 'VISA', 'MASTERCARD', 'ELO', 'BOLETO'].map(m => (
                    <span key={m} className="px-2.5 py-1 rounded-md border border-primary/25 bg-white text-[11px] font-black tracking-wider text-primary">{m}</span>
                  ))}
               </div>
            </div>
          </aside>

        </div>
      </main>

      <footer className="py-10 border-t border-primary/10 bg-white w-full shrink-0">
        <div className="container mx-auto px-6 text-center space-y-3">
           <div className="flex justify-center mb-4"><LogoMark className="max-w-none" /></div>
           {(storeSettings?.legalName || storeSettings?.cnpj) && (
             <p className="text-[12px] font-semibold text-primary/80">
               {[storeSettings?.legalName, storeSettings?.cnpj && `CNPJ: ${storeSettings.cnpj}`].filter(Boolean).join(' • ')}
             </p>
           )}
           {supportPhone && (
             <p className="text-[12px] text-primary/80">
               Precisa de ajuda?{' '}
               <a href={`https://wa.me/${supportPhone.startsWith('55') ? supportPhone : '55' + supportPhone}`} target="_blank" rel="noopener noreferrer" className="font-bold text-primary underline underline-offset-4">
                 WhatsApp {storeSettings.whatsapp}
               </a>
             </p>
           )}
           <p className="text-[12px] font-black uppercase tracking-[0.25em] text-primary">Checkout protegido • Pagamento pelo Mercado Pago</p>
           <p className="text-[12px] text-primary/60 uppercase tracking-[0.25em]">© {new Date().getFullYear()} Toda Bela</p>
        </div>
      </footer>
    </div>
  );
}

export default function CheckoutPage() {
  return (
    <Suspense fallback={<div className="h-screen flex flex-col items-center justify-center bg-white space-y-4"><Loader2 className="animate-spin text-accent h-10 w-10" /><p className="text-[12px] font-bold uppercase tracking-widest text-primary/70">Preparando ambiente...</p></div>}>
      <CheckoutContent />
    </Suspense>
  );
}
