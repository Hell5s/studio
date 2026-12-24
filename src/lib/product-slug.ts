// Slug amigável do produto (/produto/<slug>).
//
// Links compartilhados e indexados usam o slug derivado do nome, mas a
// página canônica da loja é /products/<id>. Sem esta resolução, abrir o
// link amigável direto caía no 404 padrão do Next, em inglês e sem volta
// para a loja — cliente que recebe o link no WhatsApp/DM não compra.
// O cadastro também guarda um slug gerado no admin sem remover acentos
// ("Camélia" vira "cam-lia"), então os dois formatos precisam casar.

export function productSlug(value: unknown): string {
  return String(value ?? '')
    .toLowerCase()
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

// Formato antigo do admin (ProductForm): acento vira hífen.
function legacyAdminSlug(value: unknown): string {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function productSlugCandidates(product: any): string[] {
  const candidates = [
    productSlug(product?.slug),
    productSlug(product?.name),
    legacyAdminSlug(product?.slug),
    legacyAdminSlug(product?.name),
  ].filter(Boolean);
  return Array.from(new Set(candidates));
}

export function findProductBySlug<T extends { id?: unknown }>(
  products: T[],
  slug: string,
): T | null {
  const raw = String(slug ?? '').trim();
  if (!raw) return null;
  // Link com o próprio id também resolve, sem depender do nome.
  const byId = products.find((p) => String(p?.id ?? '') === raw);
  if (byId) return byId;

  const target = productSlug(raw);
  const legacyTarget = legacyAdminSlug(raw);
  if (!target && !legacyTarget) return null;
  return (
    products.find((p) => {
      const candidates = productSlugCandidates(p);
      return candidates.includes(target) || candidates.includes(legacyTarget);
    }) ?? null
  );
}
