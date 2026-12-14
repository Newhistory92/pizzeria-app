import { render, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { server } from '../../test/msw/server';
import { clearSession, loadSession } from '../../lib/auth/session';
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
  window.google = {
    accounts: {
      id: {
        initialize: (config) => {
          capturedCallback = config.callback;
        },
        renderButton: () => {},
      },
    },
  };
});

afterEach(() => {
  clearSession();
  delete (window as { google?: unknown }).google;
});

async function completeGoogleSignIn(idToken: string): Promise<void> {
  await waitFor(() => expect(capturedCallback).not.toBeNull());
  capturedCallback?.({ credential: idToken });
}

describe('LoginPage', () => {
  it('cambia el idToken de Google por una sesión y guarda el rol', async () => {
    server.use(
      http.post('*/auth/google', () =>
        HttpResponse.json({ accessToken: 'jwt', user: { id: 'u1', role: 'admin', email: 'a@b.c', name: 'Ana' } })),
    );
    render(<LoginPage />);
    await completeGoogleSignIn('id-token-de-google');
    await waitFor(() => expect(loadSession()?.user.role).toBe('admin'));
  });

  it('un email que no está en la lista blanca entra como customer y ve un mensaje, no el dashboard', async () => {
    server.use(
      http.post('*/auth/google', () =>
        HttpResponse.json({ accessToken: 'jwt', user: { id: 'u9', role: 'customer', email: 'x@y.z', name: 'X' } })),
    );
    render(<LoginPage />);
    await completeGoogleSignIn('id-token-de-google');
    expect(await screen.findByText(/no tenés acceso/i)).toBeInTheDocument();
  });

  it('un error al cambiar el token muestra un mensaje, sin guardar sesión', async () => {
    server.use(http.post('*/auth/google', () => new HttpResponse(null, { status: 401 })));
    render(<LoginPage />);
    await completeGoogleSignIn('id-token-de-google');
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(loadSession()).toBeNull();
  });
});
