import { render, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { server } from '../../test/msw/server';
import { clearSession, loadSession } from '../../lib/auth/session';
import type { GoogleIdentityServices } from '../../lib/auth/google';
import LoginPage from './page';

/**
 * `LoginPage` usa `useRouter()` de `next/navigation` para ir al dashboard
 * tras un login exitoso; ese hook exige un `AppRouterContext` montado, que
 * no existe en un `render()` de React Testing Library sin el framework
 * completo. Se reemplaza por un doble mínimo — ningún test de esta tarea
 * verifica a dónde navega, solo que la sesión se guarda y el error se
 * muestra.
 */
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

/**
 * Google Identity Services no corre en jsdom (carga un script externo real).
 * El límite de este test es el callback que GIS dispara con el `idToken`:
 * `window.google` acá es un doble de prueba que `renderGoogleSignInButton`
 * (lib/auth/google.ts) consume igual que al real `window.google` del
 * navegador — captura el callback que la pantalla de login registra y
 * `completeGoogleSignIn` lo dispara a mano, simulando el click real en el
 * botón de Google.
 */
type CapturedCallback = (response: { credential: string }) => void;

let capturedCallback: CapturedCallback | null = null;

beforeEach(() => {
  capturedCallback = null;
  // Cast explícito (Task 12): instalar `@types/google.maps` para
  // `zone-map.tsx` agrega la namespace ambiente `google.maps` al scope
  // global. Como `google.maps` tiene miembros con valor (clases como
  // `Map`), TypeScript suma `google` a `typeof globalThis`, y el tipo de
  // `window.google` pasa a ser la intersección `GoogleIdentityServices &
  // typeof google` — exige una propiedad `maps` que este doble de prueba de
  // Identity Services (sin Maps) no tiene ni necesita. Mismo cast que ya
  // usa el `afterEach` de acá abajo para `delete`.
  const fakeGoogleIdentityServices: GoogleIdentityServices = {
    accounts: {
      id: {
        initialize: (config) => {
          capturedCallback = config.callback;
        },
        renderButton: () => {},
      },
    },
  };
  window.google = fakeGoogleIdentityServices as unknown as typeof window.google;
});

afterEach(() => {
  clearSession();
  delete (window as { google?: unknown }).google;
});

async function completeGoogleSignIn(idToken: string): Promise<void> {
  await waitFor(() => expect(capturedCallback).not.toBeNull());
  capturedCallback?.({ credential: idToken });
}

function base64UrlEncode(input: string): string {
  const base64 = typeof btoa === 'function' ? btoa(input) : Buffer.from(input, 'utf-8').toString('base64');
  return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * JWT sintácticamente válido pero inventado: 3 partes separadas por '.',
 * con un payload en base64url que trae un `exp` numérico real (segundos
 * Unix, 1 hora adelante por default). La firma (`sig`) es cualquier cosa —
 * `decodeJwtExpiryMs` (lib/auth/google.ts) no la verifica, solo lee `exp`
 * del payload; verificarla es trabajo del backend en cada request. Esto
 * reemplaza al literal `'jwt'` que tenía el brief: ese literal no es un JWT
 * (no tiene 3 partes), y usarlo dependía del respaldo silencioso que esta
 * misma tarea sacó de `decodeJwtExpiryMs` — ver el reporte de la tarea.
 */
function fakeJwt(expSeconds = Math.floor(Date.now() / 1000) + 3600): string {
  const header = base64UrlEncode(JSON.stringify({ alg: 'none', typ: 'JWT' }));
  const payload = base64UrlEncode(JSON.stringify({ exp: expSeconds }));
  return `${header}.${payload}.sig`;
}

describe('LoginPage', () => {
  it('cambia el idToken de Google por una sesión y guarda el rol', async () => {
    server.use(
      http.post('*/auth/google', () =>
        HttpResponse.json({ accessToken: fakeJwt(), user: { id: 'u1', role: 'admin', email: 'a@b.c', name: 'Ana' } })),
    );
    render(<LoginPage />);
    await completeGoogleSignIn('id-token-de-google');
    await waitFor(() => expect(loadSession()?.user.role).toBe('admin'));
  });

  it('un email que no está en la lista blanca entra como customer y ve un mensaje, no el dashboard', async () => {
    server.use(
      http.post('*/auth/google', () =>
        HttpResponse.json({ accessToken: fakeJwt(), user: { id: 'u9', role: 'customer', email: 'x@y.z', name: 'X' } })),
    );
    render(<LoginPage />);
    await completeGoogleSignIn('id-token-de-google');
    expect(await screen.findByText(/no tenés acceso/i)).toBeInTheDocument();
    expect(loadSession()).toBeNull();
  });

  it('un error al cambiar el token muestra un mensaje, sin guardar sesión', async () => {
    server.use(http.post('*/auth/google', () => new HttpResponse(null, { status: 401 })));
    render(<LoginPage />);
    await completeGoogleSignIn('id-token-de-google');
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(loadSession()).toBeNull();
  });

  it('un accessToken que no es un JWT real muestra error y no guarda sesión', async () => {
    server.use(
      http.post('*/auth/google', () =>
        HttpResponse.json({ accessToken: 'not-a-jwt', user: { id: 'u5', role: 'admin', email: 'z@z.z', name: 'Z' } })),
    );
    render(<LoginPage />);
    await completeGoogleSignIn('id-token-de-google');
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(loadSession()).toBeNull();
  });
});
