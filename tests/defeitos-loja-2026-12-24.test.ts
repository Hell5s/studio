import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { findProductBySlug, productSlug } from '../src/lib/product-slug';
import { searchColorImage } from '../src/lib/product-search';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

// (a) Link amigável /produto/<slug> resolve para o produto canônico.
const catalogo = [
  {
    id: 'prod-1795069987736',
    name: 'Vestido Feminino Plus Size Amora Elegante Ajuste ao Corpo e Alças Delicadas',
    slug: 'vestido-feminino-plus-size-amora-elegante-ajuste-ao-corpo-e-alcas-delicadas',
  },
  { id: 'prod-camelia', name: 'Macaquinho Camélia Plus Size' },
  { id: 'prod-sem-slug', name: 'Conjunto Marrakech Vermelho' },
];

test('slug amigável do Amora (link compartilhado) acha o produto', () => {
  const found = findProductBySlug(
    catalogo,
    'vestido-feminino-plus-size-amora-elegante-ajuste-ao-corpo-e-alcas-delicadas',
  );
  assert.equal(found?.id, 'prod-1795069987736');
});

test('slug derivado do nome, com e sem acento, e formato antigo do admin', () => {
  assert.equal(productSlug('Macaquinho Camélia Plus Size'), 'macaquinho-camelia-plus-size');
  assert.equal(findProductBySlug(catalogo, 'macaquinho-camelia-plus-size')?.id, 'prod-camelia');
  // Admin antigo gerava "cam-lia" (acento vira hífen): link velho também resolve.
  assert.equal(findProductBySlug(catalogo, 'macaquinho-cam-lia-plus-size')?.id, 'prod-camelia');
  assert.equal(findProductBySlug(catalogo, 'conjunto-marrakech-vermelho')?.id, 'prod-sem-slug');
  assert.equal(findProductBySlug(catalogo, 'prod-sem-slug')?.id, 'prod-sem-slug');
  assert.equal(findProductBySlug(catalogo, 'nao-existe'), null);
  assert.equal(findProductBySlug(catalogo, ''), null);
});

test('rota /produto/[slug] redireciona e 404 é em português com volta pra loja', () => {
  const route = read('src/app/produto/[slug]/page.tsx');
  assert.match(route, /findProductBySlug/);
  assert.match(route, /redirect\(`\/products\/\$\{product\.id\}`\)/);
  assert.match(route, /notFound\(\)/);

  const notFound = read('src/app/not-found.tsx');
  assert.match(notFound, /Essa página não existe mais/);
  assert.match(notFound, /href="\/"/);
  assert.match(notFound, /href="\/produtos"/);
  assert.match(notFound, /action="\/produtos" method="get"/);
  assert.match(notFound, /name="q"/);
  assert.match(notFound, /whatsappHref/);
  assert.doesNotMatch(notFound, /Page Not Found/);
});

// (b) Busca por cor fixa a foto da cor buscada no card.
const amora = {
  id: 'prod-1795069987736',
  name: 'Vestido Amora Soltinho Plus Size',
  variations: [
    { color: 'Amarelo', image: 'https://exemplo/amarelo.webp' },
    { color: 'Preto', image: 'https://exemplo/preto.webp' },
    { color: 'Verde', image: 'https://exemplo/verde.webp' },
    { color: 'Branco', image: 'https://exemplo/branco.webp' },
    { color: 'Rosa', image: 'https://exemplo/rosa.webp', soldOut: true },
  ],
};

test('busca "branco" fixa a foto branca, não gira outras cores', () => {
  assert.equal(searchColorImage(amora, 'branco'), 'https://exemplo/branco.webp');
  assert.equal(searchColorImage(amora, 'vestido branco'), 'https://exemplo/branco.webp');
  assert.equal(searchColorImage(amora, 'amora branco'), 'https://exemplo/branco.webp');
});

test('cor esgotada ou sem cor na busca não fixa foto', () => {
  assert.equal(searchColorImage(amora, 'rosa'), null);
  assert.equal(searchColorImage(amora, 'amora'), null);
  assert.equal(searchColorImage(amora, ''), null);
});

test('cor composta mais específica vence a genérica', () => {
  const peca = {
    variations: [
      { color: 'Verde', image: 'https://exemplo/verde.webp' },
      { color: 'Verde militar', image: 'https://exemplo/verde-militar.webp' },
    ],
  };
  assert.equal(searchColorImage(peca, 'verde militar'), 'https://exemplo/verde-militar.webp');
  assert.equal(searchColorImage(peca, 'verde'), 'https://exemplo/verde.webp');
});

test('cor composta buscada pela metade também fixa a foto', () => {
  // Cores reais do Marrant: sem verde/azul puros, só compostos.
  const marrant = {
    variations: [
      { color: 'Azul marinho', image: 'https://exemplo/azul-marinho.webp' },
      { color: 'Verde militar', image: 'https://exemplo/verde-militar.webp' },
      { color: 'Preto', image: 'https://exemplo/preto.webp' },
    ],
  };
  assert.equal(searchColorImage(marrant, 'azul'), 'https://exemplo/azul-marinho.webp');
  assert.equal(searchColorImage(marrant, 'marinho'), 'https://exemplo/azul-marinho.webp');
  assert.equal(searchColorImage(marrant, 'verde'), 'https://exemplo/verde-militar.webp');
  assert.equal(searchColorImage(marrant, 'militar'), 'https://exemplo/verde-militar.webp');
  assert.equal(searchColorImage(marrant, 'preto'), 'https://exemplo/preto.webp');
});

test('card com foto fixada não monta galeria girando e contagem usa a mesma lista', () => {
  const card = read('src/components/store/ProductCard.tsx');
  assert.match(card, /pinnedImage/);
  assert.match(card, /if \(pinnedUrl\) return \[pinnedUrl\]/);

  const produtos = read('src/app/produtos/page.tsx');
  assert.match(produtos, /searchColorImage\(product, searchQuery\)/);
  assert.match(produtos, /filteredAndSortedProducts\.length === 1/);
  assert.match(produtos, /produtos encontrados/);
  // Contagem visível também no celular (antes era hidden sm:block).
  assert.doesNotMatch(produtos, /hidden sm:block/);
  // Durante o carregamento não afirma "0 produtos encontrados".
  assert.match(produtos, /isLoading\s*\n?\s*\? 'Carregando produtos…'/);
});

// (d) Rodapé: endereço/horário só se cadastrados; e-mail sem corte mobile.
test('rodapé exibe endereço e horário só quando cadastrados, e-mail quebra', () => {
  const footer = read('src/components/store/Footer.tsx');
  assert.match(footer, /settings\?\.address\?\.trim\(\)/);
  assert.match(footer, /settings\?\.businessHours\?\.trim\(\)/);
  assert.match(footer, /Horário de atendimento/);
  assert.match(footer, /col-span-2 md:col-span-1/);
  assert.match(footer, /break-all/);
});

// (e) Calculador de frete abre vazio, sem CEP restaurado de outra sessão.
test('calculador de frete não pré-preenche CEP salvo', () => {
  const calc = read('src/components/store/product-detail/ShippingCalculator.tsx');
  assert.doesNotMatch(calc, /localStorage\.getItem/);
  assert.doesNotMatch(calc, /01310/);
  assert.match(calc, /useState\(''\)/);
  assert.match(calc, /Digite seu CEP/);
});
