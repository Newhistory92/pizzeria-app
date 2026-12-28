/**
 * Paleta de marca de la vitrina (pizzeria-app). Valores exactos del plan — no
 * los redondees ni los reemplaces por un color "parecido" de otra librería.
 */
export const colors = {
  terracota: '#A01005',
  ambar: '#F99F24',
  oliva: '#2F4B0E',
  crema: '#F4DCAE',
  doradoTostado: '#EEBF79',
} as const;

/**
 * Oliva aclarada para texto de algo deshabilitado sobre crema (5.14:1). Es un
 * color sólido a propósito: bajar la opacidad del oliva a 0.5 daba 2.37:1.
 */
export const disabledTextOnCrema = '#4D6126';

/**
 * Los ejemplos dentro de los campos ("ej. Casa") iban en `oliva`, el mismo
 * color que el texto que escribe la persona: se leían como algo ya cargado en
 * el campo y no como una ayuda. Este oliva aclarado los distingue sin bajar
 * del mínimo de contraste (5.14:1 sobre crema, igual que `disabledTextOnCrema`
 * — es el mismo valor, con otro nombre porque un ejemplo no es algo
 * deshabilitado).
 */
export const placeholderTextOnCrema = '#4D6126';

export type ColorName = keyof typeof colors;

/**
 * Pares texto/fondo verificados en >= 4.5:1 (WCAG AA) sobre la paleta de arriba
 * (contraste calculado con la fórmula de luminancia relativa de WCAG 2.x):
 *
 * - terracota sobre crema   -> 6.11:1
 * - oliva sobre crema       -> 7.36:1
 * - crema sobre terracota   -> 6.11:1
 * - crema sobre oliva       -> 7.36:1
 * - oliva sobre ámbar       -> 4.69:1
 * - oliva sobre dorado tostado -> 5.80:1
 *
 * Ámbar y dorado tostado tienen luminancia media: funcionan como FONDO con
 * texto oscuro (oliva) encima, pero nunca como color de texto chico — por eso
 * no aparecen como valores en este mapa.
 */
export const textOnBackground = {
  onCrema: colors.terracota,
  onTerracota: colors.crema,
  onOliva: colors.crema,
  onAmbar: colors.oliva,
  onDoradoTostado: colors.oliva,
} as const;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 16,
  lg: 24,
  xl: 32,
} as const;

/** En tablet y web el contenido no se estira: las fotos van a todo el ancho. */
export const maxContentWidth = 560;

export const radii = {
  sm: 8,
  md: 12,
  lg: 20,
  full: 999,
} as const;
