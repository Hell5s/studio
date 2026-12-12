"use client";

import React from 'react';
import { cn } from '@/lib/utils';

// Selo "Esgotado" sobre a foto, no espírito do da Shopee (círculo escuro,
// texto branco), com a cor escura da marca. Não bloqueia o clique no card.
export function SoldOutBadge({ className }: { className?: string }) {
  return (
    <span
      aria-label="Produto esgotado"
      className={cn(
        "pointer-events-none absolute left-1/2 top-1/2 z-20 flex aspect-square w-24 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-black/70 text-center text-sm font-bold text-white shadow-lg backdrop-blur-[2px] md:w-28 md:text-base",
        className
      )}
    >
      Esgotado
    </span>
  );
}
