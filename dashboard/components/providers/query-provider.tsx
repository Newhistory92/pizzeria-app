'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';

/**
 * Monta el `QueryClient` compartido de React Query para todo el dashboard.
 *
 * `retry: false` y `refetchOnWindowFocus: false`: el refresco de los datos
 * de pedidos no lo maneja React Query por su cuenta (polling/focus), sino
 * el hook de la Task 4, que escucha el socket de tiempo real y decide él
 * mismo cuándo invalidar — dejar las defaults de React Query encendidas acá
 * duplicaría ese mecanismo con reintentos y refetchs que compiten con el
 * socket.
 *
 * El `QueryClient` se crea una única vez vía `useState(() => ...)`, nunca en
 * el cuerpo del componente: crearlo inline en cada render perdería la
 * identidad del cliente (y con ella, toda la caché) en cada re-render de
 * `RootLayout`.
 */
export function QueryProvider({ children }: { children: ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            retry: false,
            refetchOnWindowFocus: false,
          },
        },
      }),
  );

  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}
