import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  findProductBySlug,
  preservedSlugAliases,
  productSlug,
  productSlugAliases,
} from '../src/lib/product-slug';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

// Cadastro real conferido no Firestore público em 24/12/2026: o Amora
// não tem campo slug e o nome atual é outro. O link antigo, do nome
// anterior, caía no 404 mesmo com a peça publicada a R$ 159,90.
const catalogoReal = [
  {
    id: 'prod-1795069987736',
    name: 'Vestido Amora Soltinho Plus Size',
    price: 159.9,
    published: true,
  },
  { id: 'prod-camelia', name: 'Macaquinho Camélia Plus Size', published: true },
  { id: 'prod-outro', name: 'Vestido Plus Size de Alcinha soltinho', published: true },
];

const SLUG_LEGADO_AMORA =
  'vestido-feminino-plus-size-amora-elegante-ajuste-ao-corpo-e-alcas-delicadas';

test('slug legado do Amora resolve para a peça atual, sem campo slug no cadastro', () => {
  assert.equal(findProductBySlug(catalogoReal, SLUG_LEGADO_AMORA)?.id, 'prod-1795069987736');
  // Mesmo nome antigo no formato do admin antigo (acento vira hífen).
  assert.equal(
    findProductBySlug(
      catalogoReal,
      'vestido-feminino-plus-size-amora-elegante-ajuste-ao-corpo-e-al-as-delicadas',
    )?.id,
    'prod-1795069987736',
  );
});

test('slug legado não resolve se a peça não estiver publicada na lista', () => {
  const semAmora = catalogoReal.filter((p) => p.id !== 'prod-1795069987736');
  assert.equal(findProductBySlug(semAmora, SLUG_LEGADO_AMORA), null);
});

test('slugs atuais continuam resolvendo (nome, acento, admin antigo e id)', () => {
  assert.equal(
    findProductBySlug(catalogoReal, 'vestido-amora-soltinho-plus-size')?.id,
    'prod-1795069987736',
  );
  assert.equal(findProductBySlug(catalogoReal, 'macaquinho-camelia-plus-size')?.id, 'prod-camelia');
  assert.equal(findProductBySlug(catalogoReal, 'macaquinho-cam-lia-plus-size')?.id, 'prod-camelia');
  assert.equal(findProductBySlug(catalogoReal, 'prod-1795069987736')?.id, 'prod-1795069987736');
  assert.equal(productSlug('Vestido Amora Soltinho Plus Size'), 'vestido-amora-soltinho-plus-size');
});

test('slug parecido mas não exato não resolve para peça errada', () => {
  assert.equal(findProductBySlug(catalogoReal, 'vestido-amora'), null);
  assert.equal(findProductBySlug(catalogoReal, 'vestido-feminino-plus-size-amora'), null);
  assert.equal(findProductBySlug(catalogoReal, 'amora-elegante-ajuste-ao-corpo'), null);
  assert.equal(findProductBySlug(catalogoReal, ''), null);
  assert.equal(findProductBySlug(catalogoReal, 'nao-existe'), null);
});

test('alias gravado no cadastro resolve, nos formatos array e texto', () => {
  const catalogo = [
    { id: 'prod-a', name: 'Vestido Novo Plus Size', slugAliases: ['vestido-antigo-plus-size'] },
    { id: 'prod-b', name: 'Macaquinho Novo', previousSlugs: 'macaquinho-antigo, outro-antigo' },
  ];
  assert.equal(findProductBySlug(catalogo, 'vestido-antigo-plus-size')?.id, 'prod-a');
  assert.equal(findProductBySlug(catalogo, 'macaquinho-antigo')?.id, 'prod-b');
  assert.equal(findProductBySlug(catalogo, 'outro-antigo')?.id, 'prod-b');
});

test('slug atual vence alias legado de outra peça', () => {
  const catalogo = [
    { id: 'prod-dono-atual', name: 'Vestido Antigo Plus Size' },
    { id: 'prod-renomeada', name: 'Vestido Novo Plus Size', slugAliases: ['vestido-antigo-plus-size'] },
  ];
  assert.equal(findProductBySlug(catalogo, 'vestido-antigo-plus-size')?.id, 'prod-dono-atual');
});

test('match ambíguo cai no 404, nunca na primeira peça', () => {
  const duplicadoAtual = [
    { id: 'prod-1', name: 'Vestido Igual Plus Size' },
    { id: 'prod-2', name: 'Vestido Igual Plus Size' },
  ];
  assert.equal(findProductBySlug(duplicadoAtual, 'vestido-igual-plus-size'), null);

  const duplicadoAlias = [
    { id: 'prod-1', name: 'Vestido Um', slugAliases: ['vestido-antigo'] },
    { id: 'prod-2', name: 'Vestido Dois', slugAliases: ['vestido-antigo'] },
  ];
  assert.equal(findProductBySlug(duplicadoAlias, 'vestido-antigo'), null);
});

test('renomear preserva o slug anterior como alias, sem duplicar o atual', () => {
  const anterior = {
    id: 'prod-1795069987736',
    name: 'Vestido Feminino Plus Size Amora Elegante Ajuste ao Corpo e Alças Delicadas',
    slug: SLUG_LEGADO_AMORA,
    slugAliases: ['alias-mais-velho'],
  };
  const aliases = preservedSlugAliases(anterior, 'Vestido Amora Soltinho Plus Size');
  // Nome e slug derivado são uma reivindicação só: grava o nome lógico
  // acentuado e o slug legado resolve pela expansão na resolução.
  assert.ok(
    aliases.includes(
      'vestido-feminino-plus-size-amora-elegante-ajuste-ao-corpo-e-alças-delicadas',
    ),
  );
  assert.ok(productSlugAliases({ slugAliases: aliases }).includes(SLUG_LEGADO_AMORA));
  assert.ok(aliases.includes('alias-mais-velho'));
  assert.ok(!aliases.includes('vestido-amora-soltinho-plus-size'));

  // Sem troca de nome, nada novo entra e alias antigo é mantido.
  assert.deepEqual(
    preservedSlugAliases(
      { id: 'prod-1795069987736', name: 'Vestido Amora Soltinho Plus Size', slugAliases: [SLUG_LEGADO_AMORA] },
      'Vestido Amora Soltinho Plus Size',
    ),
    [SLUG_LEGADO_AMORA],
  );
  // Produto novo: nenhum alias.
  assert.deepEqual(preservedSlugAliases({}, 'Vestido Novo'), []);
});

test('admin grava slug do nome atual e preserva alias ao renomear', () => {
  const form = read('src/components/admin/ProductForm.tsx');
  assert.match(form, /slug: productSlug\(formData\.name\)/);
  // Só edição real (initialData com id) preserva; cópia sem id nasce sem alias.
  assert.match(
    form,
    /slugAliases: initialData\?\.id \? preservedSlugAliases\(initialData, formData\.name\) : \[\],/,
  );
  // Campos antigos espalhados do initialData não vazam para a cópia.
  assert.match(form, /previousSlugs: \[\],/);
  assert.match(form, /aliases: \[\],/);

  const edit = read('src/components/admin/EditProductDialog.tsx');
  assert.match(edit, /slug: productSlug\(formData\.name\)/);
  assert.match(
    edit,
    /slugAliases: product\?\.id \? preservedSlugAliases\(product, formData\.name\) : \[\],/,
  );
  assert.match(edit, /previousSlugs: \[\],/);
  assert.match(edit, /aliases: \[\],/);
});

test('caminho vivo de criar/editar (AddProductDialog) grava slug e preserva alias da edição', () => {
  // AdminDashboard cria e ProductManagement edita pelo AddProductDialog;
  // EditProductDialog é código morto e não cobre o caminho real.
  assert.match(read('src/components/admin/AdminDashboard.tsx'), /<AddProductDialog /);
  assert.match(
    read('src/components/admin/ProductManagement.tsx'),
    /<AddProductDialog\s+product=\{editingProduct\}/,
  );
  const source = read('src/components/admin/AddProductDialog.tsx');
  // No payload, depois do spread do formulário: slug do nome atual e
  // aliases preservados só na edição real (isEdit = product com id).
  // Duplicar passa product sem id: a cópia nasce sem alias do original.
  assert.match(
    source,
    /\.\.\.formData,[\s\S]*?slug: productSlug\(formData\.name\),\s*\n\s*slugAliases: isEdit \? preservedSlugAliases\(product, formData\.name\) : \[\],/,
  );
  assert.match(source, /previousSlugs: \[\],/);
  assert.match(source, /aliases: \[\],/);
  // Duplicar já sai sem slug/aliases do original no ProductManagement.
  const management = read('src/components/admin/ProductManagement.tsx');
  assert.match(management, /id: undefined,/);
  assert.match(management, /slug: undefined,/);
  assert.match(management, /slugAliases: \[\],/);
  assert.match(management, /previousSlugs: \[\],/);
  assert.match(management, /aliases: \[\],/);
});

test('preserva slug anterior mesmo sem o slug derivado mudar', () => {
  // Slug customizado no cadastro, edição sem renomear: o slug gravado
  // passa a ser o derivado do nome, então o customizado vira alias.
  assert.deepEqual(
    preservedSlugAliases(
      { id: 'prod-1795069987736', name: 'Vestido Amora Soltinho Plus Size', slug: 'amora-promocao' },
      'Vestido Amora Soltinho Plus Size',
    ),
    ['amora-promocao'],
  );

  // Renomear só o acento: o derivado não muda, mas a forma legada do
  // admin antigo (acento vira hífen) deixa de ser slug atual. O alias
  // gravado é o lógico acentuado, sem expandir formas no cadastro; as
  // formas (normalizada e legada) são geradas na resolução.
  const soAcento = preservedSlugAliases(
    { id: 'prod-camelia', name: 'Macaquinho Camélia Plus Size' },
    'Macaquinho Camelia Plus Size',
  );
  assert.deepEqual(soAcento, ['macaquinho-camélia-plus-size']);
  assert.ok(productSlugAliases({ slugAliases: soAcento }).includes('macaquinho-cam-lia-plus-size'));
  assert.equal(
    findProductBySlug(
      [{ id: 'prod-camelia', name: 'Macaquinho Camelia Plus Size', slugAliases: soAcento }],
      'macaquinho-cam-lia-plus-size',
    )?.id,
    'prod-camelia',
  );

  // Cadastro anterior sem name, só com slug: o slug antigo é preservado
  // como alias lógico e resolve nas duas formas.
  const semNome = preservedSlugAliases({ id: 'prod-sem-nome', slug: 'Vestido Camélia Antigo' }, 'Vestido Novo');
  assert.deepEqual(semNome, ['vestido-camélia-antigo']);
  assert.deepEqual(productSlugAliases({ slugAliases: semNome }), [
    'vestido-camelia-antigo',
    'vestido-cam-lia-antigo',
  ]);
});

test('teto de 50 aliases mantém os mais recentes, nunca descarta o recém-aposentado', () => {
  const antigos = Array.from({ length: 50 }, (_, i) => `alias-${i}`);
  const aliases = preservedSlugAliases(
    { id: 'prod-antigo', name: 'Vestido Antigo', slugAliases: antigos },
    'Vestido Novo',
  );
  assert.equal(aliases.length, 50);
  assert.ok(aliases.includes('vestido-antigo'));
  assert.ok(aliases.includes('alias-49'));
  assert.ok(!aliases.includes('alias-0'));

  // Recém-aposentado que já estava na lista (renomeou de volta e de novo)
  // conta como recente: não cai fora pelo teto.
  const deVolta = preservedSlugAliases(
    {
      id: 'prod-camelia-antigo',
      name: 'Vestido Camélia Antigo',
      slugAliases: ['vestido-camelia-antigo', ...antigos.slice(1)],
    },
    'Vestido Novo',
  );
  // 51 aliases lógicos distintos (50 antigos + o nome recém-aposentado
  // acentuado): o teto descarta só o mais velho, e as duas formas do
  // aposentado continuam resolvendo a partir do alias lógico.
  assert.equal(deVolta.length, 50);
  assert.ok(!deVolta.includes('vestido-camelia-antigo'));
  assert.ok(deVolta.includes('vestido-camélia-antigo'));
  assert.ok(productSlugAliases({ slugAliases: deVolta }).includes('vestido-camelia-antigo'));
  assert.ok(productSlugAliases({ slugAliases: deVolta }).includes('vestido-cam-lia-antigo'));
  assert.ok(deVolta.includes('alias-1'));
});

test('alias malformado não é coagido: só string vira alias', () => {
  const produto = {
    id: 'prod-malformado',
    name: 'Vestido Novo',
    slugAliases: [{}, 123, true, null, undefined, ['aninhado'], 'vestido-antigo'],
  };
  assert.deepEqual(productSlugAliases(produto), ['vestido-antigo']);
  assert.equal(findProductBySlug([produto], 'object-object'), null);
  assert.equal(findProductBySlug([produto], '123'), null);
  assert.equal(findProductBySlug([produto], 'true'), null);
  assert.equal(findProductBySlug([produto], 'vestido-antigo')?.id, 'prod-malformado');
  assert.deepEqual(
    preservedSlugAliases({ id: 'prod-malformado', name: 'Vestido Antigo', slugAliases: [{}, 42] }, 'Vestido Novo'),
    ['vestido-antigo'],
  );
});

test('duplicar produto não herda slug nem aliases do original', () => {
  const original = {
    id: 'prod-1795069987736',
    name: 'Vestido Amora Soltinho Plus Size',
    slug: 'vestido-amora-soltinho-plus-size',
    slugAliases: [SLUG_LEGADO_AMORA],
    previousSlugs: ['amora-antigo'],
  };
  // ProductManagement duplica com {...p, id: undefined, name: "(Cópia)"}
  // e o AddProductDialog salva como produto novo (sem id = sem edição).
  const copia = { ...original, id: undefined, name: `${original.name} (Cópia)` };
  assert.deepEqual(preservedSlugAliases(copia, copia.name), []);
  // Sem id, com id vazio ou cadastro novo: nada a preservar.
  assert.deepEqual(preservedSlugAliases({ ...original, id: '' }, copia.name), []);
  assert.deepEqual(
    preservedSlugAliases({ name: original.name, slugAliases: [SLUG_LEGADO_AMORA] }, copia.name),
    [],
  );
  // Edição real do mesmo produto continua preservando.
  assert.ok(
    preservedSlugAliases(original, 'Vestido Amora Novo').includes(SLUG_LEGADO_AMORA),
  );

  // Cópia salva como o payload grava: slug do nome dela, aliases vazios.
  // O legado continua do original; se o original despublicar, cai no
  // 404 — a cópia nunca sequestra o link antigo.
  const copiaSalva = {
    id: 'prod-copia',
    name: copia.name,
    slug: productSlug(copia.name),
    slugAliases: preservedSlugAliases(copia, copia.name),
  };
  assert.equal(
    findProductBySlug([original, copiaSalva], SLUG_LEGADO_AMORA)?.id,
    'prod-1795069987736',
  );
  assert.equal(findProductBySlug([copiaSalva], SLUG_LEGADO_AMORA), null);
  assert.equal(
    findProductBySlug([original, copiaSalva], 'vestido-amora-soltinho-plus-size')?.id,
    'prod-1795069987736',
  );
});

test('alias de outra peça não sequestra o slug legado do Amora: ambíguo cai no 404', () => {
  const amora = catalogoReal[0];
  const outra = {
    id: 'prod-outra',
    name: 'Vestido Outra Plus Size',
    slugAliases: [SLUG_LEGADO_AMORA],
  };
  // Duas reivindicações antigas do mesmo slug (alias gravado x mapa
  // legado): 404, nunca a peça errada — nem a outra, nem chute no Amora.
  assert.equal(findProductBySlug([amora, outra], SLUG_LEGADO_AMORA), null);
  const outraFormaLegada = {
    ...outra,
    slugAliases: [
      'vestido-feminino-plus-size-amora-elegante-ajuste-ao-corpo-e-al-as-delicadas',
    ],
  };
  assert.equal(
    findProductBySlug([amora, outraFormaLegada], SLUG_LEGADO_AMORA),
    null,
  );
  // Amora despublicado e alias de outra peça: o link era do Amora,
  // não vira da outra — continua 404.
  assert.equal(findProductBySlug([outra], SLUG_LEGADO_AMORA), null);
  // Alias no próprio Amora é a mesma reivindicação: resolve nele.
  const amoraComAlias = { ...amora, slugAliases: [SLUG_LEGADO_AMORA] };
  assert.equal(
    findProductBySlug([amoraComAlias], SLUG_LEGADO_AMORA)?.id,
    'prod-1795069987736',
  );
  // Slug atual continua vencendo reivindicação antiga (alias e legado).
  const donaAtual = {
    id: 'prod-dona-atual',
    name: 'Vestido Feminino Plus Size Amora Elegante Ajuste ao Corpo e Alças Delicadas',
  };
  assert.equal(
    findProductBySlug([amora, outra, donaAtual], SLUG_LEGADO_AMORA)?.id,
    'prod-dona-atual',
  );
});

test('teto de 50 conta aliases, não formas: salvar sem renomear não descarta antigo', () => {
  const acentuados = Array.from({ length: 50 }, (_, i) => `vestido-camélia-${i}`);
  const anterior = {
    id: 'prod-camelia',
    name: 'Macaquinho Camélia Plus Size',
    slugAliases: acentuados,
  };
  // Cada alias acentuado é gravado uma vez, como alias lógico: as 50
  // reivindicações sobrevivem ao save sem renomear e as 100 formas
  // (camelia/cam-lia) são geradas na resolução, não no cadastro.
  const salvos = preservedSlugAliases(anterior, 'Macaquinho Camélia Plus Size');
  assert.equal(salvos.length, 50);
  assert.ok(salvos.includes('vestido-camélia-0'));
  assert.ok(salvos.includes('vestido-camélia-49'));
  const formas = productSlugAliases({ slugAliases: salvos });
  assert.equal(formas.length, 100);
  for (const forma of [
    'vestido-camelia-0',
    'vestido-cam-lia-0',
    'vestido-camelia-49',
    'vestido-cam-lia-49',
  ]) {
    assert.ok(formas.includes(forma), forma);
  }
  // Salvar de novo sobre o cadastro já salvo é idempotente exato.
  const salvosDeNovo = preservedSlugAliases(
    { ...anterior, slug: productSlug('Macaquinho Camélia Plus Size'), slugAliases: salvos },
    'Macaquinho Camélia Plus Size',
  );
  assert.deepEqual(salvosDeNovo, salvos);

  // Renomear com o teto cheio descarta só o alias lógico mais velho
  // (as duas formas dele), mantendo os outros 49 e o recém-aposentado.
  const renomeado = preservedSlugAliases(anterior, 'Macaquinho Novo Plus Size');
  assert.equal(renomeado.length, 50);
  assert.ok(!renomeado.includes('vestido-camélia-0'));
  assert.ok(renomeado.includes('vestido-camélia-1'));
  assert.ok(renomeado.includes('macaquinho-camélia-plus-size'));
  const formasRenomeado = productSlugAliases({ slugAliases: renomeado });
  assert.ok(!formasRenomeado.includes('vestido-camelia-0'));
  assert.ok(!formasRenomeado.includes('vestido-cam-lia-0'));
  assert.ok(formasRenomeado.includes('vestido-camelia-1'));
  assert.ok(formasRenomeado.includes('vestido-cam-lia-1'));
  assert.ok(formasRenomeado.includes('macaquinho-camelia-plus-size'));
  assert.ok(formasRenomeado.includes('macaquinho-cam-lia-plus-size'));
});

test('alias parecido de outra peça não derruba o legado exato do Amora', () => {
  const amora = catalogoReal[0];
  // Parecido não é ambíguo: ele-ante/delic-das/fem-nino são outros
  // slugs (hífen onde o legado tem letra), não as formas do mapa
  // (alcas/al-as). Só alias exato numa das duas formas conflita.
  const parecidos = [
    'vestido-feminino-plus-size-amora-ele-ante-ajuste-ao-corpo-e-alcas-delicadas',
    'vestido-feminino-plus-size-amora-elegante-ajuste-ao-corpo-e-alcas-delic-das',
    'vestido-fem-nino-plus-size-amora-elegante-ajuste-ao-corpo-e-alcas-delicadas',
  ];
  for (const parecido of parecidos) {
    const outra = {
      id: 'prod-outra',
      name: 'Vestido Outra Plus Size',
      slugAliases: [parecido],
    };
    assert.equal(findProductBySlug([amora, outra], SLUG_LEGADO_AMORA)?.id, amora.id, parecido);
    assert.equal(
      findProductBySlug(
        [amora, outra],
        'vestido-feminino-plus-size-amora-elegante-ajuste-ao-corpo-e-al-as-delicadas',
      )?.id,
      amora.id,
      parecido,
    );
    // O slug parecido em si é da outra peça: resolve nela, exato.
    assert.equal(findProductBySlug([amora, outra], parecido)?.id, 'prod-outra', parecido);
  }

  // Alias gravado com o acento cru expande nas duas formas exatas do
  // mapa (alcas/al-as) e continua conflitando: ambíguo cai no 404.
  const outraAcentoCru = {
    id: 'prod-outra',
    name: 'Vestido Outra Plus Size',
    slugAliases: [
      'Vestido Feminino Plus Size Amora Elegante Ajuste ao Corpo e Alças Delicadas',
    ],
  };
  assert.equal(findProductBySlug([amora, outraAcentoCru], SLUG_LEGADO_AMORA), null);
});

test('teto de 50 não funde aliases distintos hífen×letra', () => {
  // a-b-c, aab-c e a-bbc são três aliases distintos: hífen×letra não
  // os torna formas do mesmo alias acentuado. Contar os três como um
  // fazia o teto devolver 51 em vez de descartar o mais velho.
  const antigos = [
    'a-b-c',
    'aab-c',
    'a-bbc',
    ...Array.from({ length: 47 }, (_, i) => `alias-${i + 3}`),
  ];
  const aliases = preservedSlugAliases(
    { id: 'prod-antigo', name: 'Vestido Antigo', slugAliases: antigos },
    'Vestido Novo',
  );
  assert.equal(aliases.length, 50);
  assert.ok(!aliases.includes('a-b-c'));
  assert.ok(aliases.includes('aab-c'));
  assert.ok(aliases.includes('a-bbc'));
  assert.ok(aliases.includes('vestido-antigo'));

  // Nem adjacente na ordem do par gravado: "b" não é letra acentuada
  // em nome português, então abbcc/a-bcc nunca são o par
  // normalizada/legada de um mesmo alias acentuado.
  const comB = preservedSlugAliases(
    {
      id: 'prod-antigo',
      name: 'Vestido Antigo',
      slugAliases: [
        'abbcc',
        'a-bcc',
        ...Array.from({ length: 48 }, (_, i) => `alias-${i}`),
      ],
    },
    'Vestido Novo',
  );
  assert.equal(comB.length, 50);
  assert.ok(!comB.includes('abbcc'));
  assert.ok(comB.includes('a-bcc'));
  assert.ok(comB.includes('vestido-antigo'));
});

// Re-salvar o cadastro já salvo (nome atual, slug derivado dele e os
// aliases gravados) sem renomear: tem que devolver exatamente os
// mesmos aliases, repetidas vezes — nunca descartar forma no teto.
function assertIdempotenteSemRenomear(id: string, nomeAtual: string, salvos: string[]) {
  let atuais = salvos;
  for (let i = 0; i < 3; i++) {
    const deNovo = preservedSlugAliases(
      { id, name: nomeAtual, slug: productSlug(nomeAtual), slugAliases: atuais },
      nomeAtual,
    );
    assert.deepEqual(deNovo, salvos);
    atuais = deNovo;
  }
}

test('teto: acentuados distintos com a mesma forma normalizada contam dois (caso A)', () => {
  // cámelia e camélia são aliases distintos que compartilham a forma
  // normalizada "camelia" (legadas c-melia e cam-lia). Fundir os dois
  // num grupo de 3 formas contava um só no teto e o re-save sem
  // renomear descartava o alias mais velho.
  const noTeto = preservedSlugAliases(
    {
      id: 'prod-camelia',
      name: 'Vestido Novo',
      slugAliases: [...Array.from({ length: 48 }, (_, i) => `alias-${i}`), 'cámelia', 'camélia'],
    },
    'Vestido Novo',
  );
  assert.equal(noTeto.length, 50);
  assert.ok(noTeto.includes('alias-0'));
  assert.ok(noTeto.includes('cámelia'));
  assert.ok(noTeto.includes('camélia'));
  assertIdempotenteSemRenomear('prod-camelia', 'Vestido Novo', noTeto);

  // Um acima do teto: descarta só o mais velho já no primeiro save,
  // nunca um segundo alias no re-save sem renomear.
  const acimaDoTeto = preservedSlugAliases(
    {
      id: 'prod-camelia',
      name: 'Vestido Novo',
      slugAliases: [...Array.from({ length: 49 }, (_, i) => `alias-${i}`), 'cámelia', 'camélia'],
    },
    'Vestido Novo',
  );
  assert.equal(acimaDoTeto.length, 50);
  assert.ok(!acimaDoTeto.includes('alias-0'));
  assert.ok(acimaDoTeto.includes('alias-1'));
  assert.ok(acimaDoTeto.includes('cámelia'));
  assert.ok(acimaDoTeto.includes('camélia'));
  const formas = productSlugAliases({ slugAliases: acimaDoTeto });
  for (const forma of ['camelia', 'c-melia', 'cam-lia']) assert.ok(formas.includes(forma), forma);
  assertIdempotenteSemRenomear('prod-camelia', 'Vestido Novo', acimaDoTeto);

  // Na resolução os dois continuam distintos: cada forma legada é da
  // sua peça e a normalizada compartilhada é ambígua.
  const catalogo = [
    { id: 'prod-a', name: 'Vestido A', slugAliases: ['cámelia'] },
    { id: 'prod-b', name: 'Vestido B', slugAliases: ['camélia'] },
  ];
  assert.equal(findProductBySlug(catalogo, 'c-melia')?.id, 'prod-a');
  assert.equal(findProductBySlug(catalogo, 'cam-lia')?.id, 'prod-b');
  assert.equal(findProductBySlug(catalogo, 'camelia'), null);
});

test('teto: nome Camélia e slug Cámelia são dois aposentados distintos (caso B)', () => {
  // Renomear aposenta nome e slug customizado: são dois aliases
  // lógicos (camélia e cámelia), não um grupo fundido de 3 formas.
  const renomeado = preservedSlugAliases(
    {
      id: 'prod-camelia',
      name: 'Camélia',
      slug: 'Cámelia',
      slugAliases: Array.from({ length: 49 }, (_, i) => `alias-${i}`),
    },
    'Vestido Novo',
  );
  assert.equal(renomeado.length, 50);
  assert.ok(!renomeado.includes('alias-0'));
  assert.ok(renomeado.includes('alias-1'));
  assert.ok(renomeado.includes('camélia'));
  assert.ok(renomeado.includes('cámelia'));
  assertIdempotenteSemRenomear('prod-camelia', 'Vestido Novo', renomeado);

  // Sem renomear, só o slug customizado aposenta (a forma legada
  // c-melia não é atual): entra como um alias lógico e o re-save
  // sobre o cadastro salvo não descarta nada.
  const semRenomear = preservedSlugAliases(
    {
      id: 'prod-camelia',
      name: 'Camélia',
      slug: 'Cámelia',
      slugAliases: Array.from({ length: 49 }, (_, i) => `alias-${i}`),
    },
    'Camélia',
  );
  assert.equal(semRenomear.length, 50);
  assert.ok(semRenomear.includes('alias-0'));
  assert.ok(semRenomear.includes('cámelia'));
  assert.ok(productSlugAliases({ slugAliases: semRenomear }).includes('c-melia'));
  assertIdempotenteSemRenomear('prod-camelia', 'Camélia', semRenomear);
});

test('teto: slug derivado do nome anterior é a mesma reivindicação, conta um', () => {
  // Cadastro normal: slug gravado é o derivado do nome. Renomear
  // aposenta uma reivindicação só (o nome acentuado, cujas formas
  // cobrem o slug), não duas — senão o teto descartaria alias antigo
  // à toa no rename.
  const renomeado = preservedSlugAliases(
    {
      id: 'prod-camelia',
      name: 'Macaquinho Camélia Plus Size',
      slug: 'macaquinho-camelia-plus-size',
      slugAliases: Array.from({ length: 49 }, (_, i) => `alias-${i}`),
    },
    'Macaquinho Novo Plus Size',
  );
  assert.equal(renomeado.length, 50);
  assert.ok(renomeado.includes('alias-0'));
  assert.ok(renomeado.includes('macaquinho-camélia-plus-size'));
  assert.ok(!renomeado.includes('macaquinho-camelia-plus-size'));
  assertIdempotenteSemRenomear('prod-camelia', 'Macaquinho Novo Plus Size', renomeado);
});

test('migração: lista já expandida em formas volta a alias lógico sem perder forma', () => {
  // Save da versão anterior gravava as duas formas de cada alias
  // acentuado (100 entradas para 50 aliases). Re-salvar sem renomear
  // não pode descartar metade no teto: o par adjacente
  // (normalizada, legada) volta a ser um alias lógico acentuado e o
  // conjunto de formas que resolve é exatamente o mesmo.
  const expandidos = Array.from({ length: 50 }, (_, i) => [
    `vestido-camelia-${i}`,
    `vestido-cam-lia-${i}`,
  ]).flat();
  const migrados = preservedSlugAliases(
    { id: 'prod-camelia', name: 'Macaquinho Camélia Plus Size', slugAliases: expandidos },
    'Macaquinho Camélia Plus Size',
  );
  assert.equal(migrados.length, 50);
  assert.ok(migrados.includes('vestido-camélia-0'));
  assert.ok(migrados.includes('vestido-camélia-49'));
  assert.deepEqual(
    [...productSlugAliases({ slugAliases: migrados })].sort(),
    [...expandidos].sort(),
  );
  assertIdempotenteSemRenomear('prod-camelia', 'Macaquinho Camélia Plus Size', migrados);

  // Grupo fundido de 3 formas gravado pela versão anterior, nas duas
  // ordens possíveis: migra sem perder nenhuma das três formas e o
  // re-save não descarta alias no teto.
  for (const trio of [
    ['camelia', 'cam-lia', 'c-melia'],
    ['camelia', 'c-melia', 'cam-lia'],
  ]) {
    const salvos = preservedSlugAliases(
      {
        id: 'prod-camelia',
        name: 'Vestido Novo',
        slugAliases: [...Array.from({ length: 48 }, (_, i) => `alias-${i}`), ...trio],
      },
      'Vestido Novo',
    );
    assert.equal(salvos.length, 50, trio.join(','));
    assert.ok(salvos.includes('alias-0'), trio.join(','));
    const formas = productSlugAliases({ slugAliases: salvos });
    for (const forma of trio) assert.ok(formas.includes(forma), forma);
    assertIdempotenteSemRenomear('prod-camelia', 'Vestido Novo', salvos);
  }
});

test('preservedSlugAliases é idempotente em lista mista no teto', () => {
  const salvos = preservedSlugAliases(
    {
      id: 'prod-misto',
      name: 'Vestido Novo',
      slugAliases: [
        ...Array.from({ length: 44 }, (_, i) => `alias-${i}`),
        'cámelia',
        'camélia',
        'abbcc',
        'a-bcc',
        'vestido-camelia',
        'vestido-cam-lia',
      ],
    },
    'Vestido Novo',
  );
  assert.equal(salvos.length, 49);
  assertIdempotenteSemRenomear('prod-misto', 'Vestido Novo', salvos);
});

test('rota /produto/[slug] continua redirecionando para o canônico ou 404', () => {
  const route = read('src/app/produto/[slug]/page.tsx');
  assert.match(route, /findProductBySlug\(products, decoded\)/);
  assert.match(route, /redirect\(`\/products\/\$\{product\.id\}`\)/);
  assert.match(route, /notFound\(\)/);
});
