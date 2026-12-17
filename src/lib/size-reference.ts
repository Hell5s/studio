// Tabela de referência do corpo (busto, cintura, quadril em cm) por manequim. Serve para as
// peças que não trazem a tabela própria na descrição; as medidas da peça podem variar.
const BODY: Record<number, [number, number, number]> = {
  36: [84, 66, 92], 38: [88, 70, 96], 40: [92, 74, 100], 42: [96, 78, 104],
  44: [100, 82, 108], 46: [104, 86, 112], 48: [108, 90, 116], 50: [112, 94, 120],
  52: [116, 98, 124], 54: [120, 102, 128], 56: [124, 106, 132], 58: [128, 110, 136],
  60: [132, 114, 140], 62: [136, 118, 144], 64: [140, 122, 148], 66: [144, 126, 152],
  68: [148, 130, 156], 70: [152, 134, 160],
};

// Letras da loja -> manequins que elas cobrem.
const LETTERS: Record<string, [number, number]> = {
  P: [36, 38], M: [40, 42], G: [44, 44], GG: [46, 46],
  G1: [48, 50], G2: [52, 54], G3: [56, 58], G4: [60, 62], G5: [64, 66], G6: [68, 70],
};

export type ReferenceRow = { size: string; busto: string; cintura: string; quadril: string };

function manequins(size: string): [number, number] | null {
  const nums = (size.match(/\d{2}/g) || []).map(Number).filter(n => BODY[n]);
  if (nums.length) return [Math.min(...nums), Math.max(...nums)];
  const letter = size.trim().toUpperCase().match(/^(P|M|GG|G\d?)$/);
  return letter ? LETTERS[letter[1]] ?? null : null;
}

const span = (lo: number, hi: number) => (lo === hi ? `${lo} cm` : `${lo} a ${hi} cm`);

export function referenceChart(sizes: string[] | undefined): ReferenceRow[] {
  if (!Array.isArray(sizes)) return [];
  const rows: ReferenceRow[] = [];
  for (const size of sizes) {
    const m = manequins(size);
    if (!m) continue;
    const a = BODY[m[0]], b = BODY[m[1]];
    rows.push({ size, busto: span(a[0], b[0]), cintura: span(a[1], b[1]), quadril: span(a[2], b[2]) });
  }
  return rows;
}

// Equivalência letra -> manequim, da mesma tabela de referência acima.
export function sizeEquivalence(sizes: string[] | undefined): { size: string; manequim: string }[] {
  if (!Array.isArray(sizes)) return [];
  const rows: { size: string; manequim: string }[] = [];
  for (const size of sizes) {
    const letter = size.trim().toUpperCase().match(/^(P|M|GG|G\d?)$/);
    if (!letter) continue;
    const m = LETTERS[letter[1]];
    if (!m) continue;
    rows.push({ size, manequim: m[0] === m[1] ? `${m[0]}` : `${m[0]}–${m[1]}` });
  }
  return rows;
}
