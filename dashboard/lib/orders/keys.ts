/**
 * Clave única de React Query para el estado de la tienda (abierto/cerrado,
 * aceptando pedidos). Vive en su propio módulo, separado de `use-*.ts`,
 * porque la consume más de un dominio: el header de `/cocina`
 * (`kitchen-header.tsx`) y la pantalla de Configuración del local
 * (`lib/config/use-config.ts`, Task 8+) tienen que compartir EXACTAMENTE
 * esta clave — si cada uno declarara la suya (aunque el array fuera
 * idéntico en contenido), pausar/reanudar desde un lado no invalidaría la
 * caché del otro y las dos pantallas mostrarían estados distintos hasta un
 * reload manual.
 */
export const STORE_STATUS_KEY = ['store-status'] as const;
