import { test } from 'node:test';
import assert from 'node:assert/strict';
import { productMatchesSearch } from '../src/lib/product-search';
import { productVariations, visibleProductImages } from '../src/lib/product-variations';

// Cadastro real do Amora em 23/12/2026: dois "Preto", o segundo com foto do
// vestido vermelho (imagem45), sem soldOut.
const amora = {
  id: 'prod-1795069987736',
  name: 'Vestido Amora Soltinho Plus Size',
  categories: ['Vestidos', 'Natal e Ano Novo'],
  sizes: ['GG', 'G1', 'G2', 'G3'],
  image: 'https://exemplo/imagem42-foto1.webp',
  images: [
    'https://exemplo/imagem42-foto1.webp',
    'https://exemplo/imagem43-foto1.webp',
    'https://exemplo/imagem45-foto1.webp',
    'https://exemplo/imagem45-foto2.webp',
    'https://exemplo/imagem47-foto1.webp',
  ],
  variations: [
    { color: 'Amarelo', image: 'https://exemplo/imagem42-foto1.webp', images: ['https://exemplo/imagem42-foto1.webp'] },
    { color: 'Preto', image: 'https://exemplo/imagem43-foto1.webp', images: ['https://exemplo/imagem43-foto1.webp'] },
    { color: 'Verde', image: 'https://exemplo/imagem44-foto1.webp', images: ['https://exemplo/imagem44-foto1.webp'] },
    { color: 'Preto', image: 'https://exemplo/imagem45-foto1.webp', images: ['https://exemplo/imagem45-foto1.webp', 'https://exemplo/imagem45-foto2.webp'] },
    { color: 'Branco', image: 'https://exemplo/imagem47-foto1.webp', images: ['https://exemplo/imagem47-foto1.webp'] },
    { color: 'Rosa', image: 'https://exemplo/imagem46-foto1.webp', images: ['https://exemplo/imagem46-foto1.webp'] },
  ],
};

// Marrant: vermelho/amarelo esgotados, demais cores compráveis, G1-G3.
const marrant = {
  id: 'prod-1790830432040',
  name: 'Vestido Feminino Plus Size Marrant Alfaiataria',
  categories: ['Plus Size', 'Vestidos', 'Natal e Ano Novo'],
  sizes: ['G1', 'G2', 'G3'],
  variations: [
    { color: 'Vermelho', soldOut: true },
    { color: 'Amarelo', soldOut: true },
    { color: 'Azul marinho' },
    { color: 'Caramelo' },
    { color: 'Verde militar' },
    { color: 'Preto' },
    { color: 'Laranja' },
  ],
};

test('busca acha peça pelo nome do criativo, sem caixa/acento', () => {
  assert.equal(productMatchesSearch(marrant, 'Marrant'), true);
  assert.equal(productMatchesSearch(marrant, 'marrant alfaiataria'), true);
  assert.equal(productMatchesSearch(amora, 'Marrant'), false);
});

test('busca acha pela cor disponível (termo do criativo branco)', () => {
  assert.equal(productMatchesSearch(amora, 'branco'), true);
  assert.equal(productMatchesSearch(amora, 'amora branco'), true);
  assert.equal(productMatchesSearch(amora, 'vestido branco'), true);
  assert.equal(productMatchesSearch(marrant, 'branco'), false);
});

test('busca não anuncia cor esgotada nem tamanho esgotado', () => {
  assert.equal(productMatchesSearch(marrant, 'vermelho'), false);
  assert.equal(productMatchesSearch(marrant, 'verde militar'), true);
  const mayfair = {
    name: 'Conjunto Mayfair Plus Size',
    sizes: ['GG', 'G1', 'G2', 'G3'],
    soldOutSizes: ['GG', 'G2'],
    variations: [{ color: 'Branco' }, { color: 'Preto', soldOut: true }],
  };
  assert.equal(productMatchesSearch(mayfair, 'mayfair branco g1'), true);
  assert.equal(productMatchesSearch(mayfair, 'mayfair g2'), false);
  assert.equal(productMatchesSearch(mayfair, 'preto'), false);
});

test('Amora exibe uma opção por cor, sem o segundo "Preto" da foto vermelha', () => {
  const colors = productVariations(amora).map((v: any) => v.color);
  assert.deepEqual(colors, ['Amarelo', 'Preto', 'Verde', 'Branco', 'Rosa']);
  const preto = productVariations(amora).find((v: any) => v.color === 'Preto');
  assert.match(preto.image, /imagem43/);
});

test('galeria do Amora não mostra as fotos exclusivas da variação duplicada', () => {
  const images = visibleProductImages(amora);
  assert.equal(images.some((u: string) => u.includes('imagem45')), false);
  assert.equal(images.length, 3);
});

test('duplicada esgotada não esconde a comprável, e vice-versa', () => {
  const firstSoldOut = {
    variations: [
      { color: 'Preto', soldOut: true, image: 'a.webp' },
      { color: ' preto ', image: 'b.webp' },
    ],
  };
  assert.deepEqual(productVariations(firstSoldOut).map((v: any) => v.image), ['b.webp']);
  const secondSoldOut = {
    variations: [
      { color: 'Preto', image: 'a.webp' },
      { color: 'PRETO', soldOut: true, image: 'b.webp' },
    ],
  };
  assert.deepEqual(productVariations(secondSoldOut).map((v: any) => v.image), ['a.webp']);
});
