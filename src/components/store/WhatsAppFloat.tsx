"use client";

import { usePathname } from 'next/navigation';
import { MessageCircle } from 'lucide-react';
import { doc } from 'firebase/firestore';
import { useFirestore, useDoc, useMemoFirebase } from '@/firebase';
import { whatsappHref } from '@/lib/whatsapp';

const MESSAGE = 'Oi! Vim pelo site da Toda Bela e quero ajuda pra escolher meu tamanho 💖';

export function WhatsAppFloat() {
  const pathname = usePathname();
  const db = useFirestore();
  const ref = useMemoFirebase(() => doc(db, 'settings', 'store'), [db]);
  const { data: settings } = useDoc(ref);

  if (pathname?.startsWith('/admin')) return null;
  return (
    <a
      href={whatsappHref(MESSAGE, (settings as any)?.whatsapp)}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="Falar no WhatsApp da Toda Bela"
      className={`fixed ${pathname?.startsWith("/products/") ? "bottom-24 lg:bottom-4" : "bottom-4"} right-4 z-50 h-14 w-14 rounded-full bg-[#25D366] text-white shadow-xl flex items-center justify-center hover:scale-105 transition-transform`}
    >
      <MessageCircle className="h-7 w-7" />
    </a>
  );
}
