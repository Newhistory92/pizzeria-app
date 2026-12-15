import { apiFetch } from '../api/client';
import type { Session, SessionUser } from './session';

/**
 * Subconjunto de Google Identity Services (GIS) que este módulo usa. GIS se
 * carga en el navegador vía <script src="https://accounts.google.com/gsi/client">;
 * en los tests, `window.google` es un doble que el propio test file arma
 * (ver app/login/login.test.tsx) — GIS no corre en jsdom porque depende de
 * un script externo real y de la ventana de Google, así que el límite de
 * prueba es el callback que GIS dispara, no la carga del script en sí.
 */
export interface GoogleCredentialResponse {
  credential: string;
}

export interface GoogleIdentityServices {
  accounts: {
    id: {
      initialize(config: {
        client_id: string;
        callback: (response: GoogleCredentialResponse) => void;
      }): void;
      renderButton(parent: HTMLElement, options: Record<string, unknown>): void;
    };
  };
}

declare global {
  interface Window {
    google?: GoogleIdentityServices;
  }
}

const GIS_SCRIPT_SRC = 'https://accounts.google.com/gsi/client';

let scriptPromise: Promise<void> | null = null;

/**
 * Carga el script de GIS una sola vez (idempotente). No hace nada si
 * `window.google` ya existe — ya sea porque el script real ya cargó, o
 * porque un test lo inyectó a mano.
 */
function loadGoogleIdentityServices(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.resolve();
  }
  if (window.google?.accounts?.id) {
    return Promise.resolve();
  }
  if (scriptPromise) {
    return scriptPromise;
  }
  scriptPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = GIS_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      scriptPromise = null;
      reject(new Error('No se pudo cargar el inicio de sesión de Google'));
    };
    document.head.appendChild(script);
  });
  return scriptPromise;
}

/**
 * Inicializa GIS y pinta el botón oficial dentro de `container`.
 * `onCredential` recibe el `idToken` crudo que la pantalla de login cambia
 * por una sesión propia vía `exchangeGoogleToken`.
 */
export async function renderGoogleSignInButton(
  container: HTMLElement,
  onCredential: (idToken: string) => void,
): Promise<void> {
  await loadGoogleIdentityServices();
  const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID ?? '';
  window.google?.accounts.id.initialize({
    client_id: clientId,
    callback: (response) => onCredential(response.credential),
  });
  window.google?.accounts.id.renderButton(container, {
    theme: 'filled_black',
    size: 'large',
    shape: 'pill',
    text: 'continue_with',
    logo_alignment: 'center',
  });
}

interface GoogleLoginResponse {
  accessToken: string;
  user: SessionUser;
}

/**
 * Decodifica (sin verificar firma — no hace falta para leer un claim
 * público, y el backend es quien valida el token en cada request) el
 * payload de un JWT y devuelve su `exp` en milisegundos. Un JWT estándar
 * tiene 3 partes separadas por '.'; el payload es la del medio, en
 * base64url. `exp` viene en segundos Unix, por eso se multiplica por 1000.
 *
 * Lanza si el token no tiene la forma de un JWT, si el payload no es JSON
 * válido, o si no trae un `exp` numérico — a propósito, no hay respaldo
 * silencioso acá. Un `accessToken` que no decodifica es una falla real de
 * integración (el backend cambió el formato del token, o algo lo corrompió
 * en el camino) y tiene que aparecer como el error de login existente
 * (`EXCHANGE_FAILED_MESSAGE` en `app/login/page.tsx`, que envuelve a
 * `exchangeGoogleToken` en un `try/catch`), nunca como un login "exitoso"
 * con una expiración inventada.
 */
function decodeJwtExpiryMs(token: string): number {
  const parts = token.split('.');
  if (parts.length !== 3 || !parts[1]) {
    throw new Error('El accessToken no tiene la forma de un JWT (se esperaban 3 partes separadas por ".")');
  }
  const decoded = JSON.parse(base64UrlDecode(parts[1])) as { exp?: unknown };
  if (typeof decoded.exp !== 'number') {
    throw new Error('El JWT no trae un claim "exp" numérico');
  }
  return decoded.exp * 1000;
}

function base64UrlDecode(segment: string): string {
  const base64 = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padLength = (4 - (base64.length % 4)) % 4;
  const padded = base64 + '='.repeat(padLength);
  if (typeof atob === 'function') {
    return atob(padded);
  }
  return Buffer.from(padded, 'base64').toString('utf-8');
}

/**
 * Cambia el `idToken` de Google por una sesión propia, vía `POST /auth/google`.
 *
 * El backend real (`backend/src/modules/auth/auth.service.ts`) devuelve
 * `{ accessToken, user }` — sin `expiresAt`. `expiresAt` lo calculamos acá,
 * del `exp` del JWT (`decodeJwtExpiryMs`), nunca lo esperamos del body.
 */
export async function exchangeGoogleToken(idToken: string): Promise<Session> {
  const result = await apiFetch<GoogleLoginResponse>('/auth/google', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idToken }),
  });

  return {
    accessToken: result.accessToken,
    expiresAt: decodeJwtExpiryMs(result.accessToken),
    user: result.user,
  };
}
