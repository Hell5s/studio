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

const variationImageUrl = (variation: any): string | null => {
  if (typeof variation?.image === 'string' && variation.image) return variation.image;
  if (Array.isArray(variation?.images)) {
    for (const img of variation.images) {
      const url = typeof img === 'string' ? img : img?.url || img?.originalUrl;
      if (typeof url === 'string' && url) return url;
    }
  }
  return null;
};

// Foto da cor buscada, para o card da busca não girar fotos de outras
// cores: quem busca "branco" tem que ver a peça branca, não amarela,
// vermelha ou verde passando no card. Só cor disponível entra. Cor
// composta buscada pela metade também fixa ("azul" acha "Azul marinho",
// "verde" acha "Verde militar"), senão o card volta a girar outras cores;
// match completo vence o parcial e, entre completos, o mais específico
// vence ("verde militar" fixa o militar, não o verde puro). Sem cor na
// busca ou sem foto da variação, retorna null e o card segue o normal.
export function searchColorImage(product: any, query: string): string | null {
  const queryTokens = new Set(normalizeSearchText(query).split(' ').filter(Boolean));
  if (queryTokens.size === 0) return null;

  let best: { complete: boolean; matched: number; image: string } | null = null;
  for (const variation of productVariations(product)) {
    if (variation?.soldOut === true) continue;
    const colorTokens = normalizeSearchText(variation?.color).split(' ').filter(Boolean);
    if (colorTokens.length === 0) continue;
    const matched = colorTokens.filter((token) => queryTokens.has(token)).length;
    if (matched === 0) continue;
    const image = variationImageUrl(variation);
    if (!image) continue;
    const complete = matched === colorTokens.length;
    if (
      !best ||
      (complete && !best.complete) ||
      (complete === best.complete && matched > best.matched)
    ) {
      best = { complete, matched, image };
    }
  }
  return best?.image ?? null;
}
