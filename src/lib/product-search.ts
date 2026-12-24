// Busca interna da loja.
//
// A cliente procura pelo que viu no criativo: nome da peça ("Marrant") ou
// cor ("branco", "amora branco"). Antes a busca olhava só nome/categoria,
// então "branco" retornava 0 mesmo com dezenas de peças brancas compráveis.
// Agora entram nome, categoria(s), coleção, SKU, tamanhos disponíveis e
// cores disponíveis — cor esgotada não entra, para a busca não anunciar
// como achável uma cor que não dá para comprar. Cada palavra da busca
// precisa casar em algum campo ("vestido branco" acha vestido com cor
// branca disponível, não qualquer vestido nem qualquer peça branca).
import { productVariations } from './product-variations';

export const normalizeSearchText = (value: unknown) =>
  String(value ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

const normKey = (v: unknown) => normalizeSearchText(v);

export function productSearchText(product: any): string {
  const availableColors = productVariations(product)
    .filter((v: any) => v?.soldOut !== true)
    .map((v: any) => v?.color)
    .filter(Boolean);
  const soldOutSizes = new Set(
    (Array.isArray(product?.soldOutSizes) ? product.soldOutSizes : []).map(normKey),
  );
  const availableSizes = (Array.isArray(product?.sizes) ? product.sizes : [])
    .filter((s: any) => s && !soldOutSizes.has(normKey(s)));

  return normalizeSearchText([
    product?.name,
    product?.category,
    ...(Array.isArray(product?.categories) ? product.categories : []),
    product?.collection,
    product?.sku,
    ...availableColors,
    ...availableSizes,
  ].filter(Boolean).join(' '));
}

export function productMatchesSearch(product: any, query: string): boolean {
  const tokens = normalizeSearchText(query).split(' ').filter(Boolean);
  if (tokens.length === 0) return true;
  const haystack = productSearchText(product);
  return tokens.every((token) => haystack.includes(token));
}
