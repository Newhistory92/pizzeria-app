'use client';

import { useCallback, useEffect, useState } from 'react';

/** Clave documentada en el plan (tarea 5) — valor verbatim. */
const STORAGE_KEY = 'dashboard.sidebar.collapsed';

export interface UseSidebarCollapsedResult {
  collapsed: boolean;
  toggle(): void;
}

function hasLocalStorage(): boolean {
  return typeof localStorage !== 'undefined';
}

/**
 * Lee el valor guardado. Cualquier excepción (modo privado de Safari/Firefox,
 * donde `localStorage` existe pero tirar en cada acceso) se trata como "no
 * hay nada guardado" en vez de propagar — mismo criterio que
 * `lib/auth/session.ts`: `localStorage` roto nunca rompe la pantalla.
 */
function readStoredCollapsed(): boolean {
  if (!hasLocalStorage()) {
    return false;
  }
  try {
    return localStorage.getItem(STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

/** Mismo criterio que `readStoredCollapsed`: una excepción al escribir se ignora, no rompe el toggle en memoria. */
function writeStoredCollapsed(collapsed: boolean): void {
  if (!hasLocalStorage()) {
    return;
  }
  try {
    localStorage.setItem(STORAGE_KEY, collapsed ? 'true' : 'false');
  } catch {
    // Sin persistencia en este navegador/modo — el estado en memoria sigue
    // funcionando para el resto de la sesión.
  }
}

/**
 * Estado colapsado/expandido del sidebar, persistido en `localStorage`.
 *
 * El estado inicial es siempre `false` (expandido) — igual en servidor y
 * cliente — porque leer `localStorage` durante el render desincroniza la
 * hidratación de Next (mismo patrón que `SessionGate`/`evaluateSession` en
 * `components/session/session-gate.tsx`). La lectura real del valor
 * guardado corre recién dentro de un `useEffect`, que solo se ejecuta en el
 * cliente después del primer pintado.
 */
export function useSidebarCollapsed(): UseSidebarCollapsedResult {
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    setCollapsed(readStoredCollapsed());
  }, []);

  const toggle = useCallback(() => {
    setCollapsed((prev) => {
      const next = !prev;
      writeStoredCollapsed(next);
      return next;
    });
  }, []);

  return { collapsed, toggle };
}
