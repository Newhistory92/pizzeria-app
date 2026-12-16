/**
 * Alerta sonora de pedido nuevo (Task 6 del spec): lo más importante de la
 * pantalla, y lo que más fácil se hace mal — un "ping" silencioso es un
 * pedido perdido. Módulo sin React: `NewOrderAlert` (el componente) sólo
 * decide CUÁNDO llamar a `start()`/`stop()`/`unlock()`; el play/loop/unlock
 * en sí viven acá.
 */

/** Cada cuánto se repite el sonido mientras el pedido siga sin acusar. */
export const ALERT_INTERVAL_MS = 10_000;

export interface AlertPlayer {
  /**
   * Se llama desde el gesto del usuario (el toque inicial que pide
   * `NewOrderAlert`) — los navegadores bloquean el autoplay sin esto.
   * Intenta reproducir y pausa inmediatamente si lo logra, así el toque no
   * deja sonando el audio de arranque. Devuelve si quedó habilitado.
   */
  unlock(): Promise<boolean>;
  /** Arranca el loop: suena una vez ya mismo (un pedido nuevo no espera los 10s) y después cada `ALERT_INTERVAL_MS`. Llamar de nuevo sin `stop()` de por medio no duplica el intervalo. */
  start(): void;
  /** Corta el loop. No vuelve a sonar hasta el próximo `start()`. */
  stop(): void;
  /**
   * Si el último intento de reproducir (el de `unlock()`, o el del loop)
   * terminó rechazado — nunca se asume habilitado por default: arranca en
   * `false` porque todavía no se intentó nada, no porque se haya confirmado
   * que el audio suena.
   */
  isBlocked(): boolean;
}

/**
 * Crea un reproductor de la alerta en `src`. Un `HTMLAudioElement` por
 * instancia — nada de pool ni de Web Audio API, el archivo es un beep de
 * ~1s y esto no necesita más.
 */
export function createAlertPlayer(src: string): AlertPlayer {
  const audio = new Audio(src);
  let blocked = false;
  let intervalId: ReturnType<typeof setInterval> | null = null;

  /** Dispara una reproducción y actualiza `blocked` según el resultado real — nunca se asume que sonó. */
  function play(): void {
    audio.currentTime = 0;
    audio.play().then(
      () => {
        blocked = false;
      },
      () => {
        blocked = true;
      },
    );
  }

  async function unlock(): Promise<boolean> {
    try {
      await audio.play();
      audio.pause();
      audio.currentTime = 0;
      blocked = false;
      return true;
    } catch {
      blocked = true;
      return false;
    }
  }

  function start(): void {
    if (intervalId !== null) {
      return;
    }
    play();
    intervalId = setInterval(play, ALERT_INTERVAL_MS);
  }

  function stop(): void {
    if (intervalId !== null) {
      clearInterval(intervalId);
      intervalId = null;
    }
  }

  function isBlocked(): boolean {
    return blocked;
  }

  return { unlock, start, stop, isBlocked };
}
