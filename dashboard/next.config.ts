import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /*
   * Sin Cache Components / Partial Prerendering: las tareas siguientes
   * (cliente de API, auth, kanban) hacen fetch de datos dinámicos fuera de
   * Suspense, y ese modo exige adoptar el modelo de Cache Components en
   * todo el árbol. No lo necesitamos para este dashboard.
   */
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
