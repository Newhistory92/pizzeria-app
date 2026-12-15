import { act, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ALERT_INTERVAL_MS } from '../../lib/audio/alert';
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

  it('deja de sonar cuando no quedan pedidos sin acusar (pendingCount pasa a 0)', async () => {
    mockPlayer.unlock.mockResolvedValue(true);
    const { rerender } = render(<NewOrderAlert pendingCount={1} acknowledged={false} onAcknowledge={vi.fn()} />);

    activar();
    await waitFor(() => expect(mockPlayer.start).toHaveBeenCalled());

    rerender(<NewOrderAlert pendingCount={0} acknowledged={false} onAcknowledge={vi.fn()} />);

    await waitFor(() => expect(mockPlayer.stop).toHaveBeenCalled());
  });

  it('vuelve a leer isBlocked() en cada tick del loop y muestra la advertencia si el audio se bloquea después del unlock() inicial', async () => {
    vi.useFakeTimers();
    try {
      mockPlayer.unlock.mockResolvedValue(true);
      mockPlayer.isBlocked.mockReturnValue(false);

      render(<NewOrderAlert pendingCount={1} acknowledged={false} onAcknowledge={vi.fn()} />);

      await act(async () => {
        activar();
        // Deja resolver la promesa de unlock() (microtask, no depende del reloj falso).
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(mockPlayer.start).toHaveBeenCalled();
      expect(screen.queryByText('El sonido está bloqueado', { exact: false })).not.toBeInTheDocument();

      // El audio recién se bloquea en un play() posterior del loop, ya
      // pasado el unlock() inicial — esto es lo que alert.ts haría solo si
      // ese play() rechaza.
      mockPlayer.isBlocked.mockReturnValue(true);

      await act(async () => {
        vi.advanceTimersByTime(ALERT_INTERVAL_MS);
        await Promise.resolve();
      });

      expect(screen.getByText('El sonido está bloqueado', { exact: false })).toBeInTheDocument();
      // La detección fue por sondeo de isBlocked(), no por un segundo toque.
      expect(mockPlayer.unlock).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
