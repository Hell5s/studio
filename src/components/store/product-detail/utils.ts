import { toNumber } from '@/lib/pricing';

export const MAX_INSTALLMENTS = 10;
export const DEFAULT_LOW_STOCK = 5;

export const formatBRL = (value: number) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value);

// "10x de R$ X sem juros" (parcelas arredondadas para cima, a última absorve a diferença).
export function installmentText(price: number, max = MAX_INSTALLMENTS): string {
  if (!(price > 0)) return '';
  return `${max}x de ${formatBRL(Math.ceil(Math.round(price * 100) / max) / 100)} sem juros`;
}

const SIZE_ALIASES: Record<string, string> = {
  PP: 'PP', P: 'P', M: 'M', G: 'G', GG: 'GG', XG: 'XG', XGG: 'XGG', EG: 'EG', EGG: 'EGG',
  PEQUENO: 'P', MEDIO: 'M', MÉDIO: 'M', GRANDE: 'G', 'EXTRA GRANDE': 'GG', UNICO: 'Único', ÚNICO: 'Único', U: 'Único',
};

// Só para exibição: o valor salvo no carrinho continua sendo o original do cadastro.
export function sizeLabel(size: string): string {
  const key = String(size).trim().toUpperCase().replace(/\s+/g, ' ');
  return SIZE_ALIASES[key] ?? String(size).trim();
}

// ---- Esgotado (estilo Shopee) ----
// Campos novos, retrocompatíveis: `variations[].soldOut` marca a cor esgotada e
// `soldOutSizes` lista os tamanhos esgotados. Produto sem esses campos = tudo
// disponível. Totalmente esgotado é derivado: stock <= 0, ou todas as cores
// esgotadas, ou todos os tamanhos esgotados.
const normKey = (v: any) => String(v ?? '').trim().toLowerCase();

export function productVariations(product: any): any[] {
  if (Array.isArray(product?.variations) && product.variations.length > 0) return product.variations;
  if (Array.isArray(product?.colors)) return product.colors.map((c: string) => ({ color: c, image: product.image }));
  return [];
}

export function isColorSoldOut(product: any, colorOrVariation: any): boolean {
  if (colorOrVariation && typeof colorOrVariation === 'object') return colorOrVariation.soldOut === true;
  const variation = (Array.isArray(product?.variations) ? product.variations : [])
    .find((v: any) => normKey(v?.color) === normKey(colorOrVariation));
  return variation?.soldOut === true;
}

export function isSizeSoldOut(product: any, size: any): boolean {
  if (!Array.isArray(product?.soldOutSizes)) return false;
  return product.soldOutSizes.some((s: any) => normKey(s) === normKey(size));
}

export function isSoldOut(product: any): boolean {
  if (!product) return false;
  if (product.stock !== undefined && product.stock !== null && product.stock !== '' && toNumber(product.stock) <= 0) return true;
  const variations = productVariations(product);
  if (variations.length > 0 && variations.every((v: any) => v?.soldOut === true)) return true;
  const sizes = Array.isArray(product.sizes) ? product.sizes.filter(Boolean) : [];
  if (sizes.length > 0 && sizes.every((s: any) => isSizeSoldOut(product, s))) return true;
  return false;
}

export function lowStockCount(product: any): number | null {
  if (product?.stock === undefined || product?.stock === null || product?.stock === '') return null;
  const stock = toNumber(product.stock);
  const limit = product.lowStockThreshold !== undefined ? toNumber(product.lowStockThreshold) : DEFAULT_LOW_STOCK;
  return stock > 0 && stock <= limit ? stock : null;
}

export function toDate(v: any): Date | null {
  const d = v?.toDate ? v.toDate() : typeof v?.seconds === 'number' ? new Date(v.seconds * 1000) : v ? new Date(v) : null;
  return d && !isNaN(d.getTime()) ? d : null;
}

// Fim da promoção (campo opcional do produto); só devolve se ainda não passou.
export function promoEnd(product: any): Date | null {
  const d = toDate(product?.promoEndsAt ?? product?.saleEndsAt ?? product?.promoEnd);
  return d && d.getTime() > Date.now() ? d : null;
}

// Prazo de entrega: implementação única em @/lib/pricing (produto, carrinho e checkout).
export { addBusinessDays, parseDays, fmtDate } from '@/lib/pricing';
