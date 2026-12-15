import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NewOrderAlert } from './new-order-alert';

/**
 * `alert.ts` se mockea entero: este componente no controla si `play()`
 * resuelve o rechaza (eso ya lo prueba `alert.test.ts`), sólo que llama a
 * `start()`/`stop()`/`unlock()` en el momento correcto.
 */
const { mockPlayer } = vi.hoisted(() => ({
  mockPlayer: {
    unlock: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
    isBlocked: vi.fn(() => false),
  },
}));

vi.mock('../../lib/audio/alert', () => ({
  createAlertPlayer: vi.fn(() => mockPlayer),
  ALERT_INTERVAL_MS: 10_000,
}));

beforeEach(() => {
  mockPlayer.unlock.mockReset();
  mockPlayer.start.mockReset();
  mockPlayer.stop.mockReset();
  mockPlayer.isBlocked.mockReset();
  mockPlayer.isBlocked.mockReturnValue(false);
});

function activar() {
  screen.getByRole('button', { name: 'Activar sonido' }).click();
}

describe('NewOrderAlert', () => {
  it('pide un toque para activar el sonido antes de sonar', () => {
    render(<NewOrderAlert pendingCount={1} acknowledged={false} onAcknowledge={vi.fn()} />);

    expect(screen.getByText('Tocá para activar el sonido')).toBeInTheDocument();
    // Ni siquiera arranca el loop por debajo mientras espera el toque.
    expect(mockPlayer.start).not.toHaveBeenCalled();
  });

  it('suena mientras haya pedidos sin acusar', async () => {
    mockPlayer.unlock.mockResolvedValue(true);
    render(<NewOrderAlert pendingCount={2} acknowledged={false} onAcknowledge={vi.fn()} />);

    activar();

    await waitFor(() => expect(mockPlayer.start).toHaveBeenCalled());
  });

  it('deja de sonar al acusar', async () => {
    mockPlayer.unlock.mockResolvedValue(true);
    const { rerender } = render(<NewOrderAlert pendingCount={1} acknowledged={false} onAcknowledge={vi.fn()} />);

    activar();
    await waitFor(() => expect(mockPlayer.start).toHaveBeenCalled());

    rerender(<NewOrderAlert pendingCount={1} acknowledged onAcknowledge={vi.fn()} />);

    await waitFor(() => expect(mockPlayer.stop).toHaveBeenCalled());
  });

  it('muestra una advertencia persistente si el audio está bloqueado', async () => {
    mockPlayer.unlock.mockResolvedValue(false);
    mockPlayer.isBlocked.mockReturnValue(true);
    render(<NewOrderAlert pendingCount={1} acknowledged={false} onAcknowledge={vi.fn()} />);

    activar();

    await screen.findByText('El sonido está bloqueado', { exact: false });

    // No es un toast que se autodescarta: sigue ahí después de que pase el tiempo.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.getByText('El sonido está bloqueado', { exact: false })).toBeInTheDocument();
  });

  it('no suena si no hay pedidos sin acusar', async () => {
    mockPlayer.unlock.mockResolvedValue(true);
    render(<NewOrderAlert pendingCount={0} acknowledged={false} onAcknowledge={vi.fn()} />);

    activar();

    await waitFor(() => expect(mockPlayer.unlock).toHaveBeenCalled());
    expect(mockPlayer.start).not.toHaveBeenCalled();
  });
});
