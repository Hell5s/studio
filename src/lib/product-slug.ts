// Slug amigável do produto (/produto/<slug>).
//
// Links compartilhados e indexados usam o slug derivado do nome, mas a
// página canônica da loja é /products/<id>. Sem esta resolução, abrir o
// link amigável direto caía no 404 padrão do Next, em inglês e sem volta
// para a loja — cliente que recebe o link no WhatsApp/DM não compra.
// O cadastro também guarda um slug gerado no admin sem remover acentos
// ("Camélia" vira "cam-lia"), então os dois formatos precisam casar.
//
// Produto renomeado: o slug do nome antigo continua circulando em link
// compartilhado/anúncio, mas o cadastro não guarda histórico (conferido
// em 24/12/2026: nenhum produto publicado tem campo slug, e o Amora
// virou "Vestido Amora Soltinho Plus Size"). Por isso a resolução tem
// camadas, sempre com match exato:
//   1. id do produto;
//   2. slug atual (campo slug ou derivado do nome atual);
//   3. reivindicações antigas: aliases gravados no cadastro
//      (slugAliases/previousSlugs/aliases) e o mapa de slugs legados
//      conhecidos abaixo, no mesmo nível.
// Slug atual vence reivindicação antiga de outra peça (link novo nunca
// é sequestrado). Duas reivindicações antigas distintas do mesmo slug
// (ex.: alias gravado numa peça e o legado do Amora em outra) são
// ambíguas e retornam null -> 404 em português, nunca a peça errada.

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

function slugForms(value: unknown): string[] {
  // Só string vira slug: alias malformado no cadastro ({}, número,
  // boolean, null) é ignorado, nunca coagido ("object-object", "123").
  if (typeof value !== 'string') return [];
  return Array.from(new Set([productSlug(value), legacyAdminSlug(value)].filter(Boolean)));
}

// Slugs de nomes antigos já compartilhados, apontando para o id canônico.
// Só resolve se a peça continuar publicada (o id precisa estar na lista
// recebida); peça despublicada/removida volta a cair no 404.
export const LEGACY_PRODUCT_SLUG_ALIASES: Record<string, string> = {
  // Nome antigo do Vestido Amora (hoje "Vestido Amora Soltinho Plus Size").
  'vestido-feminino-plus-size-amora-elegante-ajuste-ao-corpo-e-alcas-delicadas':
    'prod-1795069987736',
  // Mesmo nome no formato antigo do admin (acento vira hífen: "al-as").
  'vestido-feminino-plus-size-amora-elegante-ajuste-ao-corpo-e-al-as-delicadas':
    'prod-1795069987736',
};

export function productSlugCandidates(product: any): string[] {
  const candidates = [...slugForms(product?.slug), ...slugForms(product?.name)];
  return Array.from(new Set(candidates));
}

function rawSlugAliasEntries(product: any): string[] {
  const raw: unknown[] = [];
  for (const field of ['slugAliases', 'previousSlugs', 'aliases']) {
    const value = product?.[field];
    if (Array.isArray(value)) raw.push(...value);
    else if (typeof value === 'string') raw.push(...value.split(','));
  }
  return raw.filter((value): value is string => typeof value === 'string');
}

export function productSlugAliases(product: any): string[] {
  return Array.from(
    new Set(rawSlugAliasEntries(product).flatMap((value) => slugForms(value))),
  );
}

// O par de formas do mesmo alias acentuado, nesta ordem: a
// normalizada troca o acento pela letra ("camelia") e a do admin
// antigo troca por hífen ("cam-lia") — mesmo comprimento, e cada
// diferença é uma letra que recebe acento em nome português
// (vogal ou ç -> c) contra o hífen. Hífen contra qualquer outra
// letra ("abbcc" x "a-bcc") nunca é esse par: são slugs distintos.
function isAccentedSlugFormPair(normalized: string, legacy: string): boolean {
  if (normalized === legacy || normalized.length !== legacy.length) return false;
  let differs = false;
  for (let i = 0; i < normalized.length; i++) {
    if (normalized[i] === legacy[i]) continue;
    if (legacy[i] !== '-' || !/[aeiouc]/.test(normalized[i])) return false;
    differs = true;
  }
  return differs;
}

// Alias lógico gravado no cadastro: uma entrada por reivindicação,
// com o acento preservado ("camélia", "cámelia"), sem expandir as
// formas. As formas (normalizada e legada) são geradas na resolução,
// em productSlugAliases/slugForms. Expandir no armazenamento perdia a
// fronteira entre aliases: cámelia e camélia compartilham a forma
// normalizada "camelia" e fundiam num grupo só de 3 formas, que o
// re-save reagrupava diferente e descartava alias no teto. Como
// entrada lógica, cada um conta um e nada se funde.
function logicalSlugAlias(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value
    .toLowerCase()
    .replace(/[^a-z0-9\u00df\u00e0-\u00f6\u00f8-\u00ff\u0100-\u024f\u0300-\u036f]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function isPlainSlugForm(value: string): boolean {
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
}

// Migração de lista já expandida pela versão anterior: o par adjacente
// (normalizada, legada) volta a ser o alias lógico acentuado que o
// gerou. O acento exato não importa para a resolução — qualquer um
// sobre a mesma letra expande nas mesmas duas formas — então usa-se o
// agudo (ç para c). Nenhuma forma se perde: a expansão do lógico é
// exatamente o par. Grupo fundido de 3 formas (camelia/cam-lia/c-melia
// ou camelia/c-melia/cam-lia) migra para o par + a forma restante,
// também sem perder forma. Par adjacente é indistinguível de dois
// aliases literais nessa ordem; como as formas que resolvem são as
// mesmas, ele conta como o alias lógico único que o gerou.
const ACCENTED_LETTER: Record<string, string> = {
  a: 'á',
  e: 'é',
  i: 'í',
  o: 'ó',
  u: 'ú',
  c: 'ç',
};

function collapseExpandedFormPairs(entries: string[]): string[] {
  const collapsed: string[] = [];
  for (let i = 0; i < entries.length; i++) {
    const [normalized, legacy] = [entries[i], entries[i + 1]];
    if (
      legacy !== undefined &&
      isPlainSlugForm(normalized) &&
      isPlainSlugForm(legacy) &&
      isAccentedSlugFormPair(normalized, legacy)
    ) {
      collapsed.push(
        [...normalized]
          .map((char, index) => (legacy[index] === '-' && char !== '-' ? ACCENTED_LETTER[char] : char))
          .join(''),
      );
      i++;
    } else {
      collapsed.push(normalized);
    }
  }
  return collapsed;
}

// Forma canônica da lista gravada: sem duplicata exata (a ocorrência
// mais recente manda na posição) e sem par expandido adjacente.
// Colapsar pode criar duplicata e deduplicar pode aproximar um par,
// então repete até estabilizar — rodada que muda encolhe a lista,
// logo termina. O resultado é ponto fixo: re-salvar sem renomear devolve
// exatamente a mesma lista, também no teto.
function canonicalSlugAliases(entries: string[]): string[] {
  let current = entries;
  for (;;) {
    const collapsed = collapseExpandedFormPairs(current);
    // A ocorrência mais recente é a que conta para o teto, então
    // deduplica mantendo a última posição de cada entrada.
    const lastOccurrence = new Map<string, number>();
    collapsed.forEach((entry, index) => lastOccurrence.set(entry, index));
    const next = collapsed.filter((entry, index) => lastOccurrence.get(entry) === index);
    if (next.length === current.length && next.every((entry, index) => entry === current[index])) {
      return next;
    }
    current = next;
  }
}

// Ao salvar no admin, o slug gravado passa a ser o derivado do nome
// atual. Toda reivindicação anterior (aliases gravados, nome e campo
// slug) que não seja só forma atual vira alias lógico gravado no
// cadastro, para o link já compartilhado não quebrar — vale também
// sem renomear (slug customizado), renomeando só o acento (a forma
// legada deixa de ser atual) e cadastro anterior sem name, só com slug.
// Nome e slug anteriores sem contenção de formas são entradas
// distintas mesmo compartilhando a normalizada (Camélia + Cámelia
// contam dois no teto).
//
// Só edição real preserva: sem id não há cadastro anterior. Duplicar
// produto passa a cópia sem id (name "(Cópia)") pelo mesmo formulário;
// preservar ali faria a cópia herdar slug e aliases do original,
// quebrando o legado por ambiguidade e sequestrando o link antigo se
// o original despublicar. Cópia e produto novo nascem sem alias.
//
// O teto de 50 conta aliases lógicos, um por entrada gravada, e
// descarta os mais velhos; nome/slug recém-aposentados entram no fim
// (mais recentes), nunca caem fora pelo teto no save que os aposenta.
export function preservedSlugAliases(previous: any, nextName: unknown): string[] {
  if (!previous?.id) return [];
  const current = new Set(slugForms(nextName));
  const isOnlyCurrent = (entry: string) =>
    slugForms(entry).every((form) => current.has(form));

  const entries: string[] = [];
  for (const raw of rawSlugAliasEntries(previous)) {
    const entry = logicalSlugAlias(raw);
    if (entry && !isOnlyCurrent(entry)) entries.push(entry);
  }
  // Nome e slug anteriores aposentam juntos no fim. Quando um é só
  // representação do outro (slug derivado do nome, ou nome sem acento
  // de slug acentuado), as formas de um estão contidas nas do outro e
  // é uma reivindicação só: fica a entrada que cobre todas as formas.
  // Sem contenção (Camélia + Cámelia), são dois aliases distintos.
  const retired = [previous?.name, previous?.slug]
    .map((value) => logicalSlugAlias(value))
    .filter((entry) => entry && !isOnlyCurrent(entry));
  if (retired.length === 2) {
    const [nameForms, previousSlugForms] = retired.map((entry) => slugForms(entry));
    const contained = (forms: string[], others: string[]) =>
      forms.every((form) => others.includes(form));
    if (contained(previousSlugForms, nameForms)) retired.pop();
    else if (contained(nameForms, previousSlugForms)) retired.shift();
  }
  entries.push(...retired);

  return canonicalSlugAliases(entries).slice(-50);
}

function uniqueMatch<T extends { id?: unknown }>(matches: T[]): T | null {
  const distinct = new Map<string, T>();
  for (const match of matches) distinct.set(String(match?.id ?? ''), match);
  // Ambíguo: duas peças distintas casam o mesmo slug. Melhor 404 do
  // que mandar a cliente para a peça errada.
  return distinct.size === 1 ? [...distinct.values()][0] : null;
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
  const wanted = new Set([target, legacyTarget].filter(Boolean));

  const currentMatches = products.filter((p) =>
    productSlugCandidates(p).some((c) => wanted.has(c)),
  );
  if (currentMatches.length > 0) return uniqueMatch(currentMatches);

  // Reivindicações antigas no mesmo nível: alias gravado e mapa
  // legado. Se apontam para peças distintas, o slug é ambíguo e cai
  // no 404 — alias de outra peça não sequestra o legado do Amora, e
  // o legado não vira da outra se o Amora despublicar. Alias gravado
  // no próprio dono do legado é a mesma reivindicação e resolve nele.
  const legacyId =
    LEGACY_PRODUCT_SLUG_ALIASES[target] ?? LEGACY_PRODUCT_SLUG_ALIASES[legacyTarget];
  // A reivindicação sobre o legado vale só nas duas formas exatas do
  // mapa (alcas/al-as): alias gravado só na forma legada também
  // conflita com o pedido na forma normalizada, e vice-versa; alias
  // gravado com o acento cru expande nas duas formas em slugForms.
  // Alias parecido (ele-ante, delic-das, fem-nino) é outro slug, não
  // ambíguo: não derruba o legado exato para o 404.
  const legacyForms = legacyId
    ? Object.keys(LEGACY_PRODUCT_SLUG_ALIASES).filter(
        (key) => LEGACY_PRODUCT_SLUG_ALIASES[key] === legacyId,
      )
    : [];
  const aliasMatches = products.filter((p) =>
    productSlugAliases(p).some((c) => wanted.has(c) || legacyForms.includes(c)),
  );
  const oldClaimants = new Set(aliasMatches.map((p) => String(p?.id ?? '')));
  if (legacyId) oldClaimants.add(legacyId);
  if (oldClaimants.size > 1) return null;
  if (aliasMatches.length > 0) return uniqueMatch(aliasMatches);
  if (legacyId) {
    return products.find((p) => String(p?.id ?? '') === legacyId) ?? null;
  }
  return null;
}
