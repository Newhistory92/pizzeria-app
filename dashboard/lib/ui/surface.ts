export type SurfaceVariant = 'chrome' | 'raised' | 'sunken' | 'scrim';

const SURFACE_BASE = 'rounded-[var(--radius-lg)]';

export const SURFACE_CHROME = `${SURFACE_BASE} bg-[var(--surface-chrome)] border border-[var(--border-glass)] shadow-[var(--shadow-floating)] backdrop-blur-[var(--blur-chrome)]`;
export const SURFACE_RAISED = `${SURFACE_BASE} bg-[var(--surface-raised)] border border-[var(--border-glass)] shadow-[var(--shadow-raised)]`;
export const SURFACE_SUNKEN = `${SURFACE_BASE} bg-[var(--surface-sunken)]`;
export const SURFACE_SCRIM = `${SURFACE_BASE} bg-[var(--surface-scrim)] border border-[var(--border-glass)] backdrop-blur-[var(--blur-chrome)]`;

const SURFACE_CLASSES: Record<SurfaceVariant, string> = {
  chrome: SURFACE_CHROME,
  raised: SURFACE_RAISED,
  sunken: SURFACE_SUNKEN,
  scrim: SURFACE_SCRIM,
};

export function surfaceClass(variant: SurfaceVariant): string {
  return SURFACE_CLASSES[variant];
}
