// Marcação em lote de produtos/cores/tamanhos esgotados na Toda Bela.
//
// NÃO roda sozinho contra produção: por padrão é dry-run (só mostra o que
// mudaria). Para aplicar de verdade, passe --apply explicitamente.
//
// Uso:
//   GOOGLE_APPLICATION_CREDENTIALS=/caminho/service-account.json \
//     npx tsx scripts/marcar-esgotados.ts scripts/esgotados.json          # dry-run
//   GOOGLE_APPLICATION_CREDENTIALS=/caminho/service-account.json \
//     npx tsx scripts/marcar-esgotados.ts scripts/esgotados.json --apply  # grava
//
// Formato do JSON (array, ou { "products": [...] }). Cada item identifica o
// produto por "id" (preferido) ou "name" (nome exato, sem diferenciar caixa):
//
//   [
//     { "id": "prod-123", "soldOutColors": ["Vinho"], "soldOutSizes": ["G3"] },
//     { "name": "Macaquinho Veneza", "soldOut": true },
//     { "id": "prod-456", "clear": true }
//   ]
//
// Campos por item:
//   soldOutColors  cores a marcar esgotadas (variations[].soldOut = true).
//                  Se a cor ainda não tiver variação cadastrada, cria uma com
//                  a foto principal do produto e avisa no relatório.
//   soldOutSizes   tamanhos a marcar esgotados (soldOutSizes). Tamanho que o
//                  produto não tem é ignorado com aviso.
//   soldOut        true = produto totalmente esgotado (stock = 0).
//   stock          define o stock diretamente (ex.: voltar para 10).
//   clear          true = limpa cores/tamanhos esgotados (não mexe no stock).
//
// As marcações são acumulativas (união com o que já está no produto), exceto
// "clear". Nada é apagado das listas de cores/tamanhos.
import { readFileSync } from 'node:fs';
import { applicationDefault, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

const PROJECT_ID = 'studio-6696860128-c7a6f';

type Entry = {
  id?: string;
  name?: string;
  soldOutColors?: string[];
  soldOutSizes?: string[];
  soldOut?: boolean;
  stock?: number;
  clear?: boolean;
};

const norm = (v: unknown) => String(v ?? '').trim().toLowerCase();

function parseArgs() {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const file = args.find((a) => !a.startsWith('--'));
  if (!file) {
    console.error('Uso: npx tsx scripts/marcar-esgotados.ts <arquivo.json> [--apply]');
    process.exit(1);
  }
  return { file, apply };
}

function loadEntries(file: string): Entry[] {
  const raw = JSON.parse(readFileSync(file, 'utf8'));
  const list = Array.isArray(raw) ? raw : raw?.products;
  if (!Array.isArray(list)) throw new Error('JSON precisa ser um array ou { "products": [...] }.');
  return list;
}

async function main() {
  const { file, apply } = parseArgs();
  const entries = loadEntries(file);
  if (!process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    throw new Error('Defina GOOGLE_APPLICATION_CREDENTIALS com o caminho do JSON da service account.');
  }

  initializeApp({ credential: applicationDefault(), projectId: PROJECT_ID });
  const db = getFirestore();

  const snap = await db.collection('products').get();
  const byId = new Map(snap.docs.map((d) => [d.id, d]));
  const byName = new Map<string, typeof snap.docs>();
  for (const d of snap.docs) {
    const key = norm(d.data().name);
    byName.set(key, [...(byName.get(key) ?? []), d]);
  }

  console.log(apply ? 'MODO APPLY: gravando no Firestore.' : 'DRY-RUN: nada será gravado (use --apply para gravar).');
  let changed = 0;
  let problems = 0;

  for (const entry of entries) {
    const label = entry.id ?? entry.name ?? '(sem id/nome)';
    let docSnap = entry.id ? byId.get(entry.id) : undefined;
    if (!docSnap && entry.name) {
      const matches = byName.get(norm(entry.name)) ?? [];
      if (matches.length === 1) docSnap = matches[0];
      else if (matches.length > 1) {
        console.log(`✗ ${label}: nome ambíguo (${matches.length} produtos), use o id.`);
        problems++;
        continue;
      }
    }
    if (!docSnap) {
      console.log(`✗ ${label}: produto não encontrado.`);
      problems++;
      continue;
    }

    const product = docSnap.data();
    const update: Record<string, unknown> = {};
    const notes: string[] = [];

    if (entry.clear) {
      update.variations = (Array.isArray(product.variations) ? product.variations : []).map(
        (v: any) => ({ ...v, soldOut: false })
      );
      update.soldOutSizes = [];
      notes.push('limpa cores/tamanhos esgotados');
    }

    if (entry.soldOutColors?.length) {
      const variations = Array.isArray(update.variations)
        ? [...(update.variations as any[])]
        : Array.isArray(product.variations)
          ? product.variations.map((v: any) => ({ ...v }))
          : [];
      for (const color of entry.soldOutColors) {
        const idx = variations.findIndex((v: any) => norm(v?.color) === norm(color));
        if (idx >= 0) {
          variations[idx] = { ...variations[idx], soldOut: true };
        } else {
          variations.push({ color, image: product.image ?? '', soldOut: true });
          notes.push(`cor "${color}" sem variação cadastrada: criada com a foto principal`);
        }
      }
      update.variations = variations;
      notes.push(`cores esgotadas: ${entry.soldOutColors.join(', ')}`);
    }

    if (entry.soldOutSizes?.length) {
      const sizes: string[] = Array.isArray(product.sizes) ? product.sizes : [];
      const current: string[] = entry.clear
        ? []
        : Array.isArray(product.soldOutSizes)
          ? product.soldOutSizes
          : [];
      const merged = [...current];
      for (const size of entry.soldOutSizes) {
        const real = sizes.find((s) => norm(s) === norm(size));
        if (!real) {
          notes.push(`tamanho "${size}" não existe no produto: ignorado`);
          problems++;
        } else if (!merged.some((s) => norm(s) === norm(real))) {
          merged.push(real);
        }
      }
      update.soldOutSizes = merged;
      notes.push(`tamanhos esgotados: ${merged.join(', ') || '(nenhum)'}`);
    }

    if (entry.soldOut === true) {
      update.stock = 0;
      notes.push('produto totalmente esgotado (stock = 0)');
    }
    if (typeof entry.stock === 'number') {
      update.stock = entry.stock;
      notes.push(`stock = ${entry.stock}`);
    }

    if (Object.keys(update).length === 0) {
      console.log(`- ${product.name} (${docSnap.id}): nada para fazer.`);
      continue;
    }

    console.log(`${apply ? '✓' : '→'} ${product.name} (${docSnap.id}): ${notes.join('; ')}`);
    if (apply) await docSnap.ref.update(update);
    changed++;
  }

  console.log(
    `\n${changed} produto(s) ${apply ? 'atualizados' : 'seriam atualizados'}, ${problems} problema(s)/aviso(s).`
  );
  if (!apply && changed > 0) console.log('Confira a lista e rode de novo com --apply para gravar.');
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
