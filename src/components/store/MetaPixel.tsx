"use client";

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { CONSENT_EVENT, ensurePixel, isDenied, trackEvent } from '@/lib/metaPixel';

const PIXEL_ID = process.env.NEXT_PUBLIC_META_PIXEL_ID;

export function MetaPixel() {
  const pathname = usePathname();

  // PageView por navegação (não depende do consent, então não duplica ao aceitar)
  useEffect(() => {
    if (!PIXEL_ID || isDenied()) return;
    ensurePixel();
    trackEvent('PageView');
  }, [pathname]);

  useEffect(() => {
    const sync = () => {
      const w = window as any;
      if (isDenied()) {
        if (typeof w.fbq === 'function') w.fbq('consent', 'revoke');
      } else if (typeof w.fbq === 'function') {
        w.fbq('consent', 'grant');
      } else if (PIXEL_ID) {
        ensurePixel();
        trackEvent('PageView');
      }
    };
    window.addEventListener(CONSENT_EVENT, sync);
    return () => window.removeEventListener(CONSENT_EVENT, sync);
  }, []);

  return null;
}
