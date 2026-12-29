import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /*
   * Sin Cache Components / Partial Prerendering: las tareas siguientes
   * (cliente de API, auth, kanban) hacen fetch de datos dinámicos fuera de
   * Suspense, y ese modo exige adoptar el modelo de Cache Components en
   * todo el árbol. No lo necesitamos para este dashboard.
   */
  /*
   * Export estático: todas las rutas son estáticas (sin segmentos
   * dinámicos) y los datos se piden del lado del cliente contra
   * NEXT_PUBLIC_API_URL (ver lib/api/client.ts) — no hay Route Handlers,
   * Server Actions ni cookies/headers del lado del servidor. Esto permite
   * alojar el dashboard como HTML/CSS/JS estático en Cloudflare Pages, sin
   * necesidad de un adaptador ni de un runtime de servidor.
   */
  output: "export",
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
