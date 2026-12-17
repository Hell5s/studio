"use client";

import React, { useMemo, useState } from 'react';
import { Ruler } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { sizeLabel } from './utils';
import { extractMeasureLines, isCompleteChart, parseSizeChart } from '@/lib/size-guide';
import { referenceChart, sizeEquivalence } from '@/lib/size-reference';

// Linhas de medidas empilhadas por tamanho: cada medida com seu rótulo, quebrando
// só nos espaços. Sem colunas estreitas, nada corta nem rola de lado em nenhuma largura.
function MeasureRows({ rows }: { rows: { size: string; items: [string, string][] }[] }) {
  return (
    <div className="divide-y divide-primary/5">
      {rows.map(row => (
        <div key={row.size} className="flex gap-3 py-2 text-xs">
          <span className="w-10 shrink-0 font-bold text-primary">{sizeLabel(row.size)}</span>
          <span className="flex min-w-0 flex-wrap gap-x-3 gap-y-1 text-primary/80">
            {row.items.map(([label, value]) => (
              <span key={label} className="max-w-full break-words">
                <span className="font-bold uppercase tracking-wide text-muted-foreground">{label}</span> {value}
              </span>
            ))}
          </span>
        </div>
      ))}
    </div>
  );
}

// Guia de medidas da página do produto: tabela montada a partir da descrição quando ela
// traz as medidas completas; senão, o trecho original com as medidas; e sempre o "como se medir".
export function SizeGuide({ description, sizes }: { description?: string; sizes?: string[] }) {
  const [open, setOpen] = useState(false);
  const chart = useMemo(() => parseSizeChart(description, sizes), [description, sizes]);
  const reference = useMemo(() => referenceChart(sizes), [sizes]);
  const excerpt = useMemo(() => (isCompleteChart(chart) ? [] : extractMeasureLines(description)), [chart, description]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-widest text-primary hover:text-primary underline underline-offset-4 min-h-[44px]"
      >
        <Ruler className="h-4 w-4" /> Guia de medidas
      </button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto rounded-[1.5rem] p-6 md:p-8">
          <DialogTitle className="font-headline text-2xl text-primary">Guia de medidas</DialogTitle>
          <DialogDescription className="text-sm text-gray-700">
            {isCompleteChart(chart)
              ? 'Medidas da peça. Compare com uma roupa sua que veste bem.'
              : 'Medidas de referência do corpo para ajudar a escolher o tamanho.'}
          </DialogDescription>

          {isCompleteChart(chart) ? (
            <div>
              <MeasureRows rows={chart.sizes.map(size => ({ size, items: chart.measures.map(m => [m, chart.values[size][m]] as [string, string]) }))} />
              {chart.sizes.some(s => Object.values(chart.values[s]).some(v => v.includes(' a '))) && (
                <p className="pt-2 text-sm text-gray-700 italic">Quando aparecem dois números, o primeiro é a medida da peça sem esticar e o segundo, esticada.</p>
              )}
            </div>
          ) : excerpt.length > 0 ? (
            <div className="rounded-xl bg-secondary/20 p-4 space-y-1 text-xs text-primary/80">
              {excerpt.map((line, i) => <p key={i}>{line.replace(/\*\*/g, '').replace(/^[✔✅•*\-\s]+/, '')}</p>)}
            </div>
          ) : reference.length === 0 && (
            <p className="rounded-xl bg-secondary/20 p-4 text-xs text-primary/80">
              Esta peça ainda não tem a tabela de medidas cadastrada. Fale com a gente antes de comprar, que ajudamos você a escolher o tamanho.
            </p>
          )}

          {!isCompleteChart(chart) && reference.length > 0 && (
            <div>
              <p className="pb-1 text-xs font-bold uppercase tracking-widest text-accent">Medidas do corpo (referência)</p>
              <MeasureRows rows={reference.map(r => ({ size: r.size, items: [['Busto', r.busto], ['Cintura', r.cintura], ['Quadril', r.quadril]] as [string, string][] }))} />
              <p className="pt-2 text-sm text-gray-700 italic">Medidas do corpo, não da peça. A modelagem pode variar; em dúvida, fale com a gente antes de comprar.</p>
            </div>
          )}

          <div className="space-y-2 pt-2">
            <p className="text-xs font-bold uppercase tracking-widest text-accent">Como se medir</p>
            <ul className="text-xs text-primary/80 space-y-1.5 list-disc pl-4">
              <li><b>Busto:</b> passe a fita na parte mais cheia do busto, sem apertar.</li>
              <li><b>Cintura:</b> na parte mais fina do tronco, um pouco acima do umbigo.</li>
              <li><b>Quadril:</b> na parte mais larga do quadril, com os pés juntos.</li>
              <li>Entre dois tamanhos, prefira o maior para peças sem elastano.</li>
            </ul>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

// Medidas abertas na página (sem clique): equivalência de grade + tabela da peça
// quando a descrição traz as medidas; senão, referência do corpo rotulada como tal.
export function SizeMeasuresOpen({ description, sizes }: { description?: string; sizes?: string[] }) {
  const chart = useMemo(() => parseSizeChart(description, sizes), [description, sizes]);
  const reference = useMemo(() => referenceChart(sizes), [sizes]);
  const equivalence = useMemo(() => sizeEquivalence(sizes), [sizes]);
  const desc = description || '';
  const stretch = /elastano|lastex/i.test(desc) && !/(sem|não|nao)\b[^.;]{0,20}?\b(elastano|lastex)/i.test(desc);

  if (!equivalence.length && !isCompleteChart(chart) && !reference.length) return null;
  return (
    <div className="rounded-xl border border-primary/10 bg-secondary/10 p-4 space-y-3">
      <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-widest text-primary">
        <Ruler className="h-4 w-4" /> Medidas e tamanhos
      </p>
      {equivalence.length > 0 && (
        <p className="text-xs text-primary/80">
          <span className="font-bold">Equivalência:</span>{' '}
          {equivalence.map(e => `${sizeLabel(e.size)} veste ${e.manequim}`).join(' · ')}
        </p>
      )}
      {isCompleteChart(chart) ? (
        <div>
          <MeasureRows rows={chart.sizes.map(size => ({ size, items: chart.measures.map(m => [m, chart.values[size][m]] as [string, string]) }))} />
          <p className="pt-1 text-xs text-gray-700 italic">Medidas da peça em cm. Compare com uma roupa sua que veste bem.</p>
        </div>
      ) : reference.length > 0 && (
        <div>
          <MeasureRows rows={reference.map(r => ({ size: r.size, items: [['Busto', r.busto], ['Cintura', r.cintura], ['Quadril', r.quadril]] as [string, string][] }))} />
          <p className="pt-1 text-xs text-gray-700 italic">Medidas do corpo (referência), não da peça. Em dúvida, chama no WhatsApp que a gente ajuda.</p>
        </div>
      )}
      {stretch && (
        <p className="text-xs text-primary/80">Caimento: o tecido tem elasticidade, então a peça acompanha o corpo sem apertar.</p>
      )}
    </div>
  );
}
