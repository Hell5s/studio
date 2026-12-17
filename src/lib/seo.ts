// SEO server-side: lê produtos/categorias públicos do Firestore via REST
// (mesma leitura pública que a loja faz no navegador, sem chave nem segredo)
// para gerar sitemap, metadata e JSON-LD com dados reais do cadastro.
import { toNumber } from './pricing';

export const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || 'https://www.todabelaoficial.com.br';
export const SITE_NAME = 'Toda Bela';
export const SITE_TITLE = 'Toda Bela | Moda Plus Size Feminina';
export const SITE_DESCRIPTION =
  'Moda plus size feminina com caimento pensado para o seu corpo: vestidos, macaquinhos, conjuntos e mais. Frete grátis para todo o Brasil, em até 10x sem juros.';

const FIRESTORE_PROJECT = 'studio-6696860128-c7a6f';
const FIRESTORE_BASE = `https://firestore.googleapis.com/v1/projects/${FIRESTORE_PROJECT}/databases/(default)/documents`;

// Slug dos links do site (home/produtos): minúsculo, hífen, sem acento.
// A página de categoria normaliza os dois lados, então casa com o cadastro.
export function categorySlug(name: string): string {
  return String(name || '')
    .toLowerCase()
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ç/g, 'c')
    .replace(/\s+/g, '-');
}

export function cleanText(value: unknown, max = 300): string {
  const text = String(value ?? '').replace(/\*\*/g, '').replace(/^#+\s*/gm, '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1).trim()}…` : text;
}

// Decodifica um valor no formato REST do Firestore para JS comum.
function decodeValue(value: any): any {
  if (!value || typeof value !== 'object') return undefined;
  if ('stringValue' in value) return value.stringValue;
  if ('integerValue' in value) return Number(value.integerValue);
  if ('doubleValue' in value) return value.doubleValue;
  if ('booleanValue' in value) return value.booleanValue;
  if ('timestampValue' in value) return value.timestampValue;
  if ('nullValue' in value) return null;
  if ('arrayValue' in value) return (value.arrayValue.values || []).map(decodeValue);
  if ('mapValue' in value) return decodeFields(value.mapValue.fields || {});
  return undefined;
}

function decodeFields(fields: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [key, value] of Object.entries(fields)) out[key] = decodeValue(value);
  return out;
}

function decodeDoc(doc: any): Record<string, any> {
  const id = String(doc?.name || '').split('/').pop() || '';
  return { id, ...decodeFields(doc?.fields || {}), _updateTime: doc?.updateTime };
}

async function fetchCollection(name: string, strict = false): Promise<Record<string, any>[]> {
  const docs: Record<string, any>[] = [];
  let pageToken = '';
  try {
    for (let page = 0; page < 10; page++) {
      const url = `${FIRESTORE_BASE}/${name}?pageSize=300${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`;
      const res = await fetch(url, { next: { revalidate: 3600 }, signal: AbortSignal.timeout(5000) });
      if (!res.ok) { if (strict) throw new Error(`Firestore ${name}: HTTP ${res.status}`); return docs; }
      const data: any = await res.json();
      for (const doc of data.documents || []) docs.push(decodeDoc(doc));
      pageToken = data.nextPageToken || '';
      if (!pageToken) break;
    }
  } catch (error) {
    if (strict) throw error;
    return docs;
  }
  return docs;
}

export async function getPublishedProducts(strict = false): Promise<Record<string, any>[]> {
  const products = await fetchCollection('products', strict);
  // Mesma regra da loja: despublicado some do catálogo.
  return products.filter((p) => p.id && p.name && p.published !== false);
}

export async function getCategories(strict = false): Promise<Record<string, any>[]> {
  const categories = await fetchCollection('categories', strict);
  return categories.filter((c) => c.name);
}

// Mesma derivação de esgotado da página do produto.
export function isProductSoldOut(product: any): boolean {
  if (!product) return false;
  if (product.stock !== undefined && product.stock !== null && product.stock !== '' && toNumber(product.stock) <= 0) return true;
  const variations = Array.isArray(product.variations) && product.variations.length > 0
    ? product.variations
    : Array.isArray(product.colors)
      ? product.colors.map((color: string) => ({ color }))
      : [];
  if (variations.length > 0 && variations.every((v: any) => v?.soldOut === true)) return true;
  const sizes = Array.isArray(product.sizes) ? product.sizes.filter(Boolean) : [];
  const soldOutSizes = Array.isArray(product.soldOutSizes) ? product.soldOutSizes : [];
  if (sizes.length > 0 && sizes.every((s: any) => soldOutSizes.some((x: any) => String(x).trim().toLowerCase() === String(s).trim().toLowerCase()))) return true;
  return false;
}

export function productDescription(product: any): string {
  const price = toNumber(product?.price);
  const priceTail = price > 0
    ? ` Por ${price.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} em até 10x, frete grátis.`
    : ' Frete grátis para todo o Brasil.';
  // Tamanhos entram um a um só enquanto o rabo couber (rótulo é texto livre
  // no cadastro e pode ser longo); total nunca passa de 160.
  const sizeList = (Array.isArray(product?.sizes) ? product.sizes : []).filter(Boolean).map(String);
  let sizesTail = '';
  for (const size of sizeList.slice(0, 6)) {
    const candidate = sizesTail ? `${sizesTail.slice(0, -1)}, ${size}.` : ` Tamanhos: ${size}.`;
    if (candidate.length + priceTail.length > 110) break;
    sizesTail = candidate;
  }
  const tail = `${sizesTail}${priceTail}`;
  const room = Math.max(20, 160 - tail.length);
  let base = cleanText(product?.description || product?.longDescription, 1000)
    || `${product?.name} na Toda Bela, moda plus size feminina.`;
  if (base.length > room) {
    base = base.slice(0, Math.max(1, room - 1)).replace(/\s+\S*$/, '').trim() || base.slice(0, Math.max(1, room - 1));
    if (!/[.!?]$/.test(base)) base += '…';
  }
  return `${base}${tail}`.slice(0, 160);
}
