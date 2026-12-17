// Cálculo de valores do pedido, compartilhado entre o checkout (navegador) e as rotas
// de pagamento (servidor). O servidor sempre recalcula com estas mesmas funções,
// então o que a cliente vê é o que ela paga.

export const SOUTH_SOUTHEAST_UFS = ['SP', 'RJ', 'MG', 'ES', 'PR', 'SC', 'RS'];

export const VALID_UFS = [
  'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA',
  'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO',
];

// Os valores salvos no painel às vezes chegam como texto ("12,50"), então normaliza tudo.
export function toNumber(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value === 'string') {
    const n = parseFloat(value.replace(',', '.'));
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

export function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

export function isValidUf(state: string | undefined | null): boolean {
  return !!state && VALID_UFS.includes(state.trim().toUpperCase());
}

export function isSouthSoutheast(state: string | undefined | null): boolean {
  return !!state && SOUTH_SOUTHEAST_UFS.includes(state.trim().toUpperCase());
}

export function findShippingOption(settings: any, optionId?: string | null, optionName?: string | null) {
  const options: any[] = settings?.options || [];
  return (
    options.find(o => optionId && o.id === optionId) ||
    options.find(o => optionName && o.name?.trim() === optionName.trim()) ||
    options[0] ||
    null
  );
}

// Limite de frete grátis da região. 0 ou vazio = sem frete grátis naquela região.
export function freeShippingThreshold(settings: any, state: string): number {
  return isSouthSoutheast(state)
    ? toNumber(settings?.freeShippingThreshold)
    : toNumber(settings?.freeShippingThresholdOthers);
}

// Preço do frete de uma opção para o estado informado. Retorna null sem UF válida,
// para o checkout nunca tratar "estado desconhecido" como frete grátis.
export function calcShippingPrice(settings: any, option: any, state: string, subtotal: number): number | null {
  if (!option || !isValidUf(state)) return null;
  const threshold = freeShippingThreshold(settings, state);
  if (threshold > 0 && subtotal >= threshold) return 0;
  const base = isSouthSoutheast(state) ? option.priceSoutheastSouth : option.priceOtherRegions;
  return roundMoney(toNumber(base));
}

// Data de hoje no fuso de Brasília como AAAAMMDD, para comparar com a validade do cupom.
function todayNumberBR(): number {
  const [d, m, y] = new Date()
    .toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })
    .split('/')
    .map(Number);
  return y * 10000 + m * 100 + d;
}

export type CouponResult =
  | { valid: true; discount: number }
  | { valid: false; message: string };

export function calcCouponDiscount(coupon: any, subtotal: number): CouponResult {
  if (!coupon || coupon.active !== true) {
    return { valid: false, message: 'Cupom inválido ou inativo.' };
  }

  if (coupon.expiresAt) {
    const [expY, expM, expD] = String(coupon.expiresAt).split('-').map(Number);
    if (todayNumberBR() > expY * 10000 + expM * 100 + expD) {
      return { valid: false, message: 'Este cupom expirou.' };
    }
  }

  const minOrder = toNumber(coupon.minOrder);
  if (minOrder && subtotal < minOrder) {
    return { valid: false, message: `Este cupom exige pedido mínimo de R$ ${minOrder.toFixed(2)}.` };
  }

  const value = toNumber(coupon.value);
  // Cupom gravado com valor zero/negativo (ex.: erro no painel) não é desconto:
  // sem esta trava, o desconto negativo AUMENTARIA o total cobrado da cliente.
  if (!(value > 0) || !(subtotal > 0)) {
    return { valid: false, message: 'Cupom inválido ou inativo.' };
  }
  const raw = coupon.type === 'percentage' ? subtotal * (value / 100) : value;
  return { valid: true, discount: Math.min(subtotal, Math.max(0, roundMoney(raw))) };
}

// Classificação da resposta de /api/cupons/validar para revalidação: erro
// transitório (rede, 5xx/408/429, corpo ilegível) NÃO é cupom inválido e
// não pode remover o desconto já aplicado — só resposta definitiva
// (HTTP ok com valid:false) remove. Antes, um 500 da rota devolvia
// {valid:false} e a revalidação apagava o cupom da cliente em silêncio.
export type CouponValidationOutcome =
  | { kind: 'valid'; discount: number }
  | { kind: 'invalid'; message: string }
  | { kind: 'transient' };

export function classifyCouponValidation(status: number, data: any): CouponValidationOutcome {
  if (status >= 500 || status === 408 || status === 429) return { kind: 'transient' };
  if (!data || typeof data.valid !== 'boolean') return { kind: 'transient' };
  if (data.valid) {
    const discount = toNumber(data.discount);
    return discount > 0 ? { kind: 'valid', discount } : { kind: 'transient' };
  }
  // 4xx sem ser a resposta definitiva da rota (ex.: subtotal inválido no
  // pedido) também não prova que o cupom morreu: mantém o desconto e quem
  // decide de verdade é o servidor na hora de cobrar.
  if (status !== 200) return { kind: 'transient' };
  return { kind: 'invalid', message: String(data.message || 'Este cupom não é mais válido.') };
}

// Teto conjunto cupom + Pix: a soma dos descontos nunca passa do subtotal dos
// produtos. Sem o teto, cupom de 100% + desconto Pix comia o frete (e podia
// zerar o total). O cupom entra primeiro; o Pix desconta só o que sobrou do
// subtotal. Não muda percentual, elegibilidade nem valor de nenhum desconto
// fora desse caso de sobreposição.
export function capCombinedDiscounts(
  subtotal: number,
  couponDiscount: number,
  pixDiscount: number,
): { couponDiscount: number; pixDiscount: number; totalDiscount: number } {
  const base = Math.max(0, roundMoney(toNumber(subtotal)));
  const coupon = Math.min(base, Math.max(0, roundMoney(toNumber(couponDiscount))));
  const pix = Math.min(base - coupon, Math.max(0, roundMoney(toNumber(pixDiscount))));
  return { couponDiscount: coupon, pixDiscount: pix, totalDiscount: roundMoney(coupon + pix) };
}

export function calcOrderTotal(subtotal: number, discount: number, shipping: number): number {
  // Desconto (cupom, Pix ou a soma) limitado ao subtotal: nunca come o frete
  // nem vira acréscimo se vier negativo de algum cadastro errado.
  const cappedDiscount = Math.min(
    Math.max(0, toNumber(subtotal)),
    Math.max(0, toNumber(discount)),
  );
  return Math.max(0, roundMoney(toNumber(subtotal) - cappedDiscount + Math.max(0, toNumber(shipping))));
}

// Desconto no Pix aprovado pelo dono em 16/12/2026: 10% somente nos produtos
// com custo confirmado (Camélia e Glamour). Para desligar, esvaziar a lista;
// para expandir, adicionar o ID do produto após auditar custo e frete dele.
export const PIX_DISCOUNT_RATE = 0.1;
export const PIX_DISCOUNT_PRODUCT_IDS: string[] = [
  'prod-1790817093360', // Macaquinho Plus Size Camélia — R$ 149,90 → R$ 134,91 no Pix
  'prod-1795059753930', // Vestido Glamour Canelado Plus Size — R$ 169,90 → R$ 152,91 no Pix
];

export function hasPixDiscount(productId: string | undefined | null): boolean {
  return !!productId && PIX_DISCOUNT_PRODUCT_IDS.includes(String(productId));
}

// Preço de uma unidade no Pix, arredondado em centavos. É o valor exibido na
// página do produto e a base do desconto no carrinho/checkout/servidor.
export function pixUnitPrice(price: number): number {
  return roundMoney(toNumber(price) * (1 - PIX_DISCOUNT_RATE));
}

export type PixDiscountItem = {
  productId?: string | null;
  id?: string | null;
  price?: unknown;
  quantity?: unknown;
};

// Desconto total do Pix, item a item: só os produtos elegíveis entram, pelo
// preço unitário informado (no servidor, sempre o preço do banco). Carrinho
// misto desconta só os elegíveis; os demais entram pelo preço cheio.
export function calcPixDiscount(items: PixDiscountItem[]): number {
  let total = 0;
  for (const item of items || []) {
    if (!hasPixDiscount(item.productId || item.id)) continue;
    const price = toNumber(item.price);
    const quantity = Math.floor(Number(item.quantity)) || 0;
    if (price <= 0 || quantity < 1) continue;
    total += (price - pixUnitPrice(price)) * quantity;
  }
  return roundMoney(total);
}

export const formatBRL = (value: number) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value);

// CEP informado na página do produto, reaproveitado no checkout.
export const CEP_STORAGE_KEY = 'toda_bela_cep';

// Texto da regra de frete grátis exatamente como o checkout aplica (0 = sem frete
// grátis na região). Usado na barra do topo e na página do produto para a mensagem
// nunca contradizer o valor cobrado no carrinho.
export function freeShippingRule(settings: any): string {
  const opts: any[] = settings?.options || [];
  // Frete grátis via preço 0 em todas as opções e regiões, sem depender de limite.
  if (opts.length > 0 && opts.every(o => toNumber(o.priceSoutheastSouth) === 0 && toNumber(o.priceOtherRegions) === 0)) {
    return 'Frete grátis para todo o Brasil.';
  }
  const se = toNumber(settings?.freeShippingThreshold);
  const others = toNumber(settings?.freeShippingThresholdOthers);
  if (!se && !others) return 'Frete calculado pelo seu CEP, sem frete grátis no momento.';
  if (se && others && se === others) return `Frete grátis em compras a partir de ${formatBRL(se)} para todo o Brasil.`;
  const parts = [];
  if (se) parts.push(`${formatBRL(se)} no Sul e Sudeste`);
  if (others) parts.push(`${formatBRL(others)} nas demais regiões`);
  return `Frete grátis a partir de ${parts.join(' e ')}.`;
}

// Feriados nacionais fixos (mês-dia). Feriados móveis (Carnaval, Sexta-feira
// Santa, Corpus Christi) ficam fora por ora, decisão do dono.
const NATIONAL_HOLIDAYS = new Set([
  '01-01', '04-21', '05-01', '09-07', '10-12',
  '11-02', '11-15', '11-20', '12-25',
]);

// Soma dias úteis (sáb/dom e feriados nacionais fixos não contam).
export function addBusinessDays(from: Date, days: number): Date {
  const d = new Date(from);
  while (days > 0) {
    d.setDate(d.getDate() + 1);
    const key = `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    if (d.getDay() !== 0 && d.getDay() !== 6 && !NATIONAL_HOLIDAYS.has(key)) days--;
  }
  return d;
}

// "3-5 dias úteis" -> [3, 5]; "até 10 dias" -> [10, 10]
export function parseDays(text: string | undefined): [number, number] | null {
  const nums = (text || '').match(/\d+/g)?.map(Number);
  if (!nums?.length) return null;
  return [Math.min(...nums), Math.max(...nums)];
}

export const fmtDate = (d: Date) => d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });

// Prazo de uma opção de envio com unidade e datas estimadas, igual na página do
// produto, no carrinho e no checkout. Usa a mesma regra de cálculo existente
// (dias úteis a partir de hoje); só a exibição fica clara.
export function deliveryEstimateText(days: string | undefined): string {
  const range = parseDays(days);
  if (!range) return days || '';
  const [min, max] = range;
  const from = fmtDate(addBusinessDays(new Date(), min));
  const to = fmtDate(addBusinessDays(new Date(), max));
  const label = min === max ? `${min} dias úteis` : `${min} a ${max} dias úteis`;
  return min === max
    ? `${label} · chega até ${to}`
    : `${label} · chega entre ${from} e ${to}`;
}

// Número do pedido aleatório (antes era o fim do horário, fácil de adivinhar).
export function generateOrderId(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(10);
  crypto.getRandomValues(bytes);
  return 'PED-' + Array.from(bytes, b => alphabet[b % alphabet.length]).join('');
}
