export type SurfaceVariant = 'chrome' | 'raised' | 'sunken' | 'scrim';

export const SURFACE_CHROME = 'bg-[var(--surface-chrome)] border border-[var(--border-glass)] shadow-[var(--shadow-floating)] backdrop-blur-[var(--blur-chrome)]';
export const SURFACE_RAISED = 'bg-[var(--surface-raised)] border border-[var(--border-glass)] shadow-[var(--shadow-raised)]';
// `--shadow-sunken` (inset): le da profundidad a la columna sin que se vea
// como otra tarjeta flotante — es el hueco donde las tarjetas se apoyan.
export const SURFACE_SUNKEN = 'bg-[var(--surface-sunken)] shadow-[var(--shadow-sunken)]';
// Revisión final (Minor 8): SIN `border` a propósito. `SURFACE_SCRIM` solo
// se usa como telón de fondo a pantalla completa (`assign-rider-dialog.tsx`,
// y ahora `order-detail.tsx`) — un `border` ahí se ve como un marco de
// vidrio de 1px pegado al borde mismo del viewport, que nadie pidió. El
// panel interior que se apoya sobre este telón (`SURFACE_CHROME`/
// `SURFACE_RAISED`) ya trae su propio borde donde corresponde.
export const SURFACE_SCRIM = 'bg-[var(--surface-scrim)] backdrop-blur-[var(--blur-chrome)]';

// Vidrio premium (Task 2, paleta esmeralda/oliva): dos niveles nuevos de la
// jerarquía de vidrio de tres pisos definida en tokens.css. "chrome" es el
// shell (sidebar/topbar) — el más translúcido y con más blur; "card" son las
// tarjetas de contenido, un escalón más opaco y con menos blur. El tercer
// nivel, `--surface-glass-inset`, no tiene constante propia todavía: ninguna
// tarea de este plan lo consume como clase Tailwind por ahora.
//
// `bg-[image:...]` fuerza a Tailwind a tratar el valor como background-image
// (no background-color): --surface-glass-chrome/-card son gradientes, no
// colores sólidos como --surface-chrome/-raised/-sunken/-scrim de arriba.
export const SURFACE_GLASS_CHROME =
  'bg-[image:var(--surface-glass-chrome)] border border-[var(--border-glass)] border-t-[var(--border-glass-top)] shadow-[var(--shadow-floating)] backdrop-blur-[var(--blur-chrome)] backdrop-saturate-150';
export const SURFACE_GLASS_CARD =
  'bg-[image:var(--surface-glass-card)] border border-[var(--border-glass)] border-t-[var(--border-glass-top)] shadow-[var(--shadow-raised)] backdrop-blur-[var(--blur-card)] backdrop-saturate-125';

const SURFACE_CLASSES: Record<SurfaceVariant, string> = {
  chrome: SURFACE_CHROME,
  raised: SURFACE_RAISED,
  sunken: SURFACE_SUNKEN,
  scrim: SURFACE_SCRIM,
};

export function surfaceClass(variant: SurfaceVariant): string {
  return SURFACE_CLASSES[variant];
}
