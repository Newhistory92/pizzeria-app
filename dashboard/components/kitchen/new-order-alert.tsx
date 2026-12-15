'use client';

import { useEffect, useRef, useState } from 'react';
import { ALERT_INTERVAL_MS, createAlertPlayer, type AlertPlayer } from '../../lib/audio/alert';

/** Servido desde `dashboard/public/` — ver Step 3 del brief de la Task 6. */
const ALERT_SRC = '/alerta-pedido.wav';

interface NewOrderAlertProps {
  /** Pedidos nuevos (en `pending_acceptance`) todavía sin acusar. */
  pendingCount: number;
  /** Si cocina ya acusó recibo del/los pedido(s) nuevo(s) pendiente(s). Lo decide quien monta este componente (Task 10), no esta pieza. */
  acknowledged: boolean;
  /** Pedido explícito de cocina de "ya lo vi" — silencia la alerta de este lado; quien la monta decide qué hacer con el pedido en sí. */
  onAcknowledge: () => void;
}

/**
 * Alerta sonora de pedido nuevo. Antes de que suene nada pide un toque
 * (los navegadores bloquean el autoplay sin un gesto del usuario previo) y,
 * si aun con el toque el audio queda bloqueado, muestra una advertencia que
 * se queda en pantalla — nunca un toast que se va solo: un "ping" silencioso
 * es un pedido perdido, así que hay que dejar bien claro que no está
 * sonando.
 *
 * El loop en sí (cada cuánto suena, cuándo arranca/para) vive en
 * `createAlertPlayer` (`lib/audio/alert.ts`); acá sólo se decide CUÁNDO
 * llamar a `start()`/`stop()`.
 */
export function NewOrderAlert({ pendingCount, acknowledged, onAcknowledge }: NewOrderAlertProps) {
  const playerRef = useRef<AlertPlayer | null>(null);
  const [ready, setReady] = useState(false);
  const [blocked, setBlocked] = useState(false);

  function getPlayer(): AlertPlayer {
    if (!playerRef.current) {
      playerRef.current = createAlertPlayer(ALERT_SRC);
    }
    return playerRef.current;
  }

  async function handleActivate(): Promise<void> {
    const unlocked = await getPlayer().unlock();
    setBlocked(!unlocked);
    setReady(true);
  }

  // Sin el toque previo (`!ready`) esto nunca corre: el loop no arranca por
  // debajo mientras se espera el gesto del usuario, aunque haya pedidos sin
  // acusar.
  const shouldSound = ready && !blocked && pendingCount > 0 && !acknowledged;

  useEffect(() => {
    if (!ready) {
      return;
    }
    const player = getPlayer();
    if (shouldSound) {
      player.start();
    } else {
      player.stop();
    }
  }, [ready, shouldSound]);

  // `blocked` sólo se fija al tocar (`handleActivate`) salvo por este efecto:
  // `alert.ts` actualiza su propio `isBlocked()` en cada `play()` del loop
  // (no sólo en el `unlock()` inicial), así que un play() que empieza a
  // fallar recién a mitad de la tanda de pedidos quedaría invisible si acá
  // no se lo volviera a consultar. Por eso este efecto sondea
  // `isBlocked()` con la misma cadencia del loop (`ALERT_INTERVAL_MS`)
  // mientras haya algo que debería estar sonando — una cocina que CREE que
  // va a sonar y no suena es peor que una que sabe que no suena.
  useEffect(() => {
    if (!ready || !(pendingCount > 0 && !acknowledged)) {
      return;
    }
    const player = getPlayer();
    const timer = setInterval(() => {
      setBlocked(player.isBlocked());
    }, ALERT_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [ready, pendingCount, acknowledged]);

  // Si el componente se desmonta mientras suena (navegación, etc.), no debe
  // quedar un intervalo huérfano sonando de fondo.
  useEffect(() => {
    return () => {
      playerRef.current?.stop();
    };
  }, []);

  if (!ready) {
    return (
      <div
        role="alert"
        className="flex items-center justify-between gap-3 rounded-[var(--radius-lg)] border border-[color:var(--color-warning)] bg-[color:var(--color-warning-soft)] px-4 py-3"
      >
        <p className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
          Tocá para activar el sonido
        </p>
        <button
          type="button"
          onClick={handleActivate}
          className="rounded-[var(--radius-sm)] bg-[color:var(--color-warning)] px-3 py-1.5 text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-bg)]"
        >
          Activar sonido
        </button>
      </div>
    );
  }

  return (
    <div className="flex items-center justify-between gap-3">
      {blocked && (
        <p
          role="alert"
          className="flex-1 rounded-[var(--radius-lg)] border border-[color:var(--color-danger)] bg-[color:var(--color-danger-soft)] px-4 py-3 text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-danger)]"
        >
          El sonido está bloqueado. Habilitá el audio para este sitio en la configuración del navegador — mientras
          tanto, los pedidos nuevos no van a sonar.
        </p>
      )}

      {pendingCount > 0 && !acknowledged && (
        <button
          type="button"
          onClick={onAcknowledge}
          className="rounded-[var(--radius-sm)] bg-[color:var(--color-card-overlay-soft)] px-3 py-1.5 text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]"
        >
          Acusar recibo
        </button>
      )}
    </div>
  );
}
