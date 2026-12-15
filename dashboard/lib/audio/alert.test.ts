import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ALERT_INTERVAL_MS, createAlertPlayer } from './alert';

/**
 * `HTMLAudioElement` no reproduce nada de verdad en jsdom (ni falla ni
 * resuelve `play()` de forma predecible), así que se reemplaza `Audio`
 * entero por un fake espiado: cada instancia creada por `createAlertPlayer`
 * queda registrada en `instances`, y el test controla si su `play()`
 * resuelve o rechaza. `vi.hoisted` porque `vi.stubGlobal` necesita la clase
 * ya construida antes de que corra el resto del módulo.
 */
const { instances, FakeAudio } = vi.hoisted(() => {
  const instances: Array<{
    src: string;
    currentTime: number;
    play: ReturnType<typeof vi.fn>;
    pause: ReturnType<typeof vi.fn>;
  }> = [];

  class FakeAudio {
    src: string;
    currentTime = 0;
    play = vi.fn(() => Promise.resolve(undefined));
    pause = vi.fn();

    constructor(src: string) {
      this.src = src;
      instances.push(this);
    }
  }

  return { instances, FakeAudio };
});

vi.stubGlobal('Audio', FakeAudio);

beforeEach(() => {
  instances.length = 0;
});

afterEach(() => {
  vi.useRealTimers();
});

describe('createAlertPlayer', () => {
  it('no está bloqueado antes de intentar unlock()', () => {
    const player = createAlertPlayer('/alerta-pedido.wav');
    expect(player.isBlocked()).toBe(false);
  });

  it('habilita el audio cuando play() resuelve', async () => {
    const player = createAlertPlayer('/alerta-pedido.wav');
    const audio = instances[0];
    audio.play.mockResolvedValueOnce(undefined);

    const result = await player.unlock();

    expect(result).toBe(true);
    expect(player.isBlocked()).toBe(false);
    // El toque de desbloqueo no debe dejar el audio sonando de arranque.
    expect(audio.pause).toHaveBeenCalled();
  });

  it('queda bloqueado cuando play() rechaza (autoplay)', async () => {
    const player = createAlertPlayer('/alerta-pedido.wav');
    const audio = instances[0];
    audio.play.mockRejectedValueOnce(new Error('NotAllowedError'));

    const result = await player.unlock();

    expect(result).toBe(false);
    expect(player.isBlocked()).toBe(true);
  });

  it('repite el sonido cada 10 segundos hasta que se lo corta', () => {
    vi.useFakeTimers();
    const player = createAlertPlayer('/alerta-pedido.wav');
    const audio = instances[0];

    player.start();
    // Suena una vez al arrancar: un pedido nuevo no espera los 10s del loop.
    expect(audio.play).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(ALERT_INTERVAL_MS);
    expect(audio.play).toHaveBeenCalledTimes(2);

    vi.advanceTimersByTime(ALERT_INTERVAL_MS);
    expect(audio.play).toHaveBeenCalledTimes(3);

    player.stop();
    vi.advanceTimersByTime(ALERT_INTERVAL_MS * 3);
    // Tras stop() el intervalo quedó limpiado: ningún play() más, por mucho
    // que avance el reloj.
    expect(audio.play).toHaveBeenCalledTimes(3);
  });

  it('start() llamado dos veces no duplica el intervalo', () => {
    vi.useFakeTimers();
    const player = createAlertPlayer('/alerta-pedido.wav');
    const audio = instances[0];

    player.start();
    player.start();
    audio.play.mockClear();

    vi.advanceTimersByTime(ALERT_INTERVAL_MS);
    expect(audio.play).toHaveBeenCalledTimes(1);
  });
});
