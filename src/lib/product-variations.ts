// Variações de cor do produto, com uma regra única para a loja inteira.
//
// Cadastro com a mesma cor duas vezes (ex.: Amora com dois botões "Preto",
// o segundo com foto do vestido vermelho) confunde a cliente e pode gerar
// pedido da cor errada: o pedido guarda só o nome da cor, então duas opções
// com o mesmo nome são indistinguíveis na separação. Por isso a loja exibe
// uma opção por nome de cor, preferindo a variação comprável quando uma das
// duplicadas está esgotada. Nenhuma cor nova é anunciada: a duplicada some,
// não ganha outro nome.

const normColorKey = (v: unknown) =>
  String(v ?? '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');

export function dedupeVariations(variations: any[]): any[] {
  const out: any[] = [];
  const indexByColor = new Map<string, number>();
  for (const variation of variations || []) {
    const key = normColorKey(variation?.color);
    // Sem nome de cor não há como dizer que é duplicada: mantém.
    if (!key) {
      out.push(variation);
      continue;
    }
    const existingIndex = indexByColor.get(key);
    if (existingIndex === undefined) {
      indexByColor.set(key, out.length);
      out.push(variation);
      continue;
    }
    // Duplicada: só troca a exibida se a atual está esgotada e a outra não,
    // para nunca esconder a única opção comprável daquela cor.
    if (out[existingIndex]?.soldOut === true && variation?.soldOut !== true) {
      out[existingIndex] = variation;
    }
  }
  return out;
}

export function productVariations(product: any): any[] {
  if (Array.isArray(product?.variations) && product.variations.length > 0) {
    return dedupeVariations(product.variations);
  }
  if (Array.isArray(product?.colors)) {
    return dedupeVariations(product.colors.map((c: string) => ({ color: c, image: product.image })));
  }
  return [];
}

const variationImages = (variation: any): string[] => {
  const urls: string[] = [];
  if (typeof variation?.image === 'string' && variation.image) urls.push(variation.image);
  if (Array.isArray(variation?.images)) {
    for (const img of variation.images) {
      const url = typeof img === 'string' ? img : img?.url || img?.originalUrl;
      if (typeof url === 'string' && url) urls.push(url);
    }
  }
  return urls;
};

// Fotos da galeria sem as fotos exclusivas das variações duplicadas que a
// loja não exibe (ex.: o vestido vermelho rotulado "Preto" no Amora não pode
// continuar aparecendo na galeria como se fosse uma cor comprável).
export function visibleProductImages(product: any): any[] {
  const images = Array.isArray(product?.images) && product.images.length > 0
    ? product.images
    : Array.isArray(product?.gallery) && product.gallery.length > 0
      ? product.gallery
      : product?.image
        ? [product.image]
        : [];
  if (!Array.isArray(product?.variations) || product.variations.length === 0) return images;

  const kept = productVariations(product);
  if (kept.length === product.variations.length) return images;

  const keptUrls = new Set(kept.flatMap(variationImages));
  const droppedUrls = new Set(
    product.variations
      .filter((v: any) => !kept.includes(v))
      .flatMap(variationImages)
      .filter((url: string) => !keptUrls.has(url)),
  );
  if (droppedUrls.size === 0) return images;

  const filtered = images.filter((img: any) => {
    const url = typeof img === 'string' ? img : img?.url || img?.originalUrl;
    return !(typeof url === 'string' && droppedUrls.has(url));
  });
  return filtered.length > 0 ? filtered : images;
}
