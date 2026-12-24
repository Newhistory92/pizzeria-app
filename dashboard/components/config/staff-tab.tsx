'use client';

import { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { createStaffEmail, updateStaffEmail } from '../../lib/config/api';
import { STAFF_EMAILS_KEY, useStaffEmails } from '../../lib/config/use-config';
import type { StaffRole } from '../../lib/config/types';
import { formatHistoryDate } from '../../lib/format/date';
import { SURFACE_RAISED } from '../../lib/ui/surface';
import { BUTTON_BASE, BUTTON_PRIMARY, TEXT_INPUT } from '../stock/movement-form';

export interface StaffTabProps {
  token: string;
  /** Email de quien está mirando esta pantalla ahora mismo — nunca puede tocar su propia fila (Review Focus 5). */
  currentEmail: string;
}

const BUTTON_SECONDARY = `${BUTTON_BASE} border-[color:var(--border-glass-strong)] bg-[color:var(--color-card-overlay-soft)] text-[color:var(--color-text-primary)]`;
const BUTTON_DANGER = `${BUTTON_BASE} border-[color:var(--color-danger)] bg-[color:var(--color-danger-soft)] text-[color:var(--color-danger)]`;

const BADGE_BASE =
  'self-start rounded-[var(--radius-sm)] px-2 py-0.5 text-[length:var(--font-size-2xs)] font-semibold';
const ACTIVE_BADGE = `${BADGE_BASE} bg-[color:var(--color-success-soft)] text-[color:var(--color-success)]`;
const INACTIVE_BADGE = `${BADGE_BASE} bg-[color:var(--color-danger-soft)] text-[color:var(--color-danger)]`;

const ROLE_OPTIONS: Array<{ value: StaffRole; label: string }> = [
  { value: 'admin', label: 'Admin' },
  { value: 'staff', label: 'Personal' },
  { value: 'rider', label: 'Repartidor' },
];

/** Validación de forma mínima, sólo para evitar un viaje al backend con algo que obviamente no es un email. El backend valida en serio. */
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Texto fijo de la sección "Antes de invitar" (brief, último caso de test):
 * cuatro afirmaciones de producto que tienen que estar SIEMPRE visibles, no
 * sólo en un tooltip o en un mensaje de error condicional — un admin tiene
 * que poder leerlas antes de tocar nada.
 *
 * (a) Invitar no manda ningún aviso — ni mail ni notificación — a la
 * persona invitada: alguien tiene que avisarle por fuera de este sistema.
 * (b) Sólo se entra con Google, y con exactamente el email invitado.
 * (c) El rol Repartidor habilita el login, pero no alcanza para recibir
 * pedidos: `AssignRiderDialog` elige de `GET /admin/riders`, que exige las
 * DOS cosas — una fila activa con rol `rider` en esta misma lista blanca y
 * una ficha en la tabla `riders` (vehículo, disponibilidad). Esa ficha se
 * crea con `POST /admin/riders`, no desde esta pantalla, y necesita que la
 * persona ya haya entrado una vez (`riders.user_id` apunta a su usuario).
 * (d) Dar de baja corta el acceso de inmediato — no es un aviso para "la
 * próxima vez que inicie sesión", el backend revalida la lista blanca en
 * cada request (ver comentario de `lib/auth/session.ts`).
 */
const INVITE_NO_NOTIFICATION_TEXT =
  'Invitar a alguien acá no le avisa nada a nadie: no sale ningún mail ni notificación. Hay que avisarle por fuera.';
const GOOGLE_SAME_EMAIL_TEXT =
  'Para acceder, la persona tiene que entrar con Google usando el mismo email con el que la invitaste: con otra cuenta no va a poder.';
const RIDER_NEEDS_RECORD_TEXT =
  'El rol Repartidor habilita a iniciar sesión, pero no se le pueden asignar pedidos hasta que tenga su ficha de repartidor (vehículo, disponibilidad). Esa ficha se da de alta aparte: acá sólo se maneja el acceso.';
const DEACTIVATE_CUTS_ACCESS_TEXT =
  'Dar de baja corta el acceso de inmediato: el backend revisa esta lista en cada pedido que hace, así que no hace falta esperar a que la sesión venza. Podés reactivarlo cuando quieras.';

const SELF_LOCKOUT_EXPLANATION =
  'Esta es tu propia cuenta: no podés desactivarte ni cambiar tu propio rol desde acá, para que nunca te quedes afuera por accidente.';

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function isSameEmail(a: string, b: string): boolean {
  return normalizeEmail(a) === normalizeEmail(b);
}

/**
 * Cierra el panel de confirmación de "Desactivar" recién cuando ESA
 * mutación resolvió sin error — mismo patrón `wasPendingRef` que
 * `zone-list.tsx`/`catalog-tab.tsx`.
 */
function useCloseConfirmOnSettle(
  email: string | null,
  isPending: boolean,
  error: Error | null,
  confirmingEmail: string | null,
  setConfirmingEmail: (value: string | null) => void,
) {
  const wasPendingRef = useRef(false);
  useEffect(() => {
    if (wasPendingRef.current && !isPending && !error && confirmingEmail === email) {
      setConfirmingEmail(null);
    }
    wasPendingRef.current = isPending;
  }, [email, isPending, error, confirmingEmail, setConfirmingEmail]);
}

/**
 * Pestaña "Personal habilitado" (Task 15): la lista blanca de emails que
 * pueden loguearse en el dashboard/app de cocina (`staff_allowed_emails`,
 * `citext` en el backend — case-insensitive a nivel de columna).
 *
 * **Duplicado (Review Focus 4):** antes de mandar el `POST` de una
 * invitación, se compara el email tipeado contra cada email ya en la
 * lista, los dos normalizados con `.toLowerCase()` — nunca se depende del
 * 409 del backend para detectar esto, que es justo el caso que esta
 * comparación evita.
 *
 * **Candado de la propia fila (Review Focus 5):** la fila cuyo email
 * coincide con `currentEmail` (case-insensitive también: `currentEmail`
 * puede llegar de la sesión con otra capitalización que la guardada en la
 * lista) nunca deja tocar ni el selector de rol ni "Desactivar" — con un
 * texto fijo al lado explicando por qué, no sólo deshabilitando el control
 * en silencio.
 *
 * **409 (lista vieja al momento de mandar):** el mensaje que haya mandado
 * el backend en el cuerpo del error (`ApiError.message`, `lib/api/client.ts`)
 * se muestra tal cual — nunca un "algo salió mal" genérico.
 */
export function StaffTab({ token, currentEmail }: StaffTabProps) {
  const queryClient = useQueryClient();
  const staffQuery = useStaffEmails(token);
  const entries = staffQuery.data ?? [];

  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<StaffRole>('staff');
  const [inviteFormError, setInviteFormError] = useState<string | null>(null);

  const [confirmingEmail, setConfirmingEmail] = useState<string | null>(null);
  // Qué fila disparó la última mutación de rol/activación en vuelo — mismo
  // "Finding 1" que `zone-list.tsx`: una sola instancia de `updateMutation`
  // compartida por toda la lista necesita este email para pintar el
  // error/pending en la fila correcta y nunca en otra.
  const [activeRowEmail, setActiveRowEmail] = useState<string | null>(null);

  const invalidateStaff = () => {
    void queryClient.invalidateQueries({ queryKey: STAFF_EMAILS_KEY });
  };

  const inviteMutation = useMutation({
    mutationFn: (input: { email: string; role: StaffRole }) => createStaffEmail(token, input),
    onSuccess: () => {
      invalidateStaff();
      setInviteEmail('');
      setInviteRole('staff');
      setInviteFormError(null);
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({ email, input }: { email: string; input: { active?: boolean; role?: StaffRole } }) =>
      updateStaffEmail(token, email, input),
    onSettled: invalidateStaff,
  });

  useCloseConfirmOnSettle(
    activeRowEmail,
    updateMutation.isPending,
    updateMutation.error,
    confirmingEmail,
    setConfirmingEmail,
  );

  const isRowMutating = updateMutation.isPending;

  function handleInvite() {
    const normalized = normalizeEmail(inviteEmail);
    if (normalized === '' || !EMAIL_PATTERN.test(normalized)) {
      setInviteFormError('Ingresá un email válido.');
      return;
    }

    // Review Focus 4: comparación de duplicado ANTES de mandar nada — los
    // dos lados normalizados con `.toLowerCase()` (acá, `normalized` ya lo
    // está; `entry.email` se normaliza acá mismo porque lo guardado
    // conserva la capitalización original).
    const duplicate = entries.some((entry) => entry.email.toLowerCase() === normalized);
    if (duplicate) {
      setInviteFormError(`Ya hay alguien invitado con ese email (${normalized}), sin importar mayúsculas/minúsculas.`);
      return;
    }

    setInviteFormError(null);
    inviteMutation.mutate({ email: normalized, role: inviteRole });
  }

  function openConfirm(email: string) {
    setConfirmingEmail(email);
  }

  function cancelConfirm() {
    setConfirmingEmail(null);
  }

  function changeRole(email: string, role: StaffRole) {
    setActiveRowEmail(email);
    updateMutation.mutate({ email, input: { role } });
  }

  function deactivate(email: string) {
    setActiveRowEmail(email);
    updateMutation.mutate({ email, input: { active: false } });
  }

  function reactivate(email: string) {
    setActiveRowEmail(email);
    updateMutation.mutate({ email, input: { active: true } });
  }

  const inviteBackendError = inviteMutation.error instanceof Error ? inviteMutation.error.message : null;

  return (
    <div className="flex flex-col gap-4">
      <section className={`flex flex-col gap-2 rounded-[var(--radius-lg)] p-4 ${SURFACE_RAISED}`}>
        <h3 className="text-[length:var(--font-size-base)] font-semibold text-[color:var(--color-text-primary)]">
          Antes de invitar
        </h3>
        <p className="text-[length:var(--font-size-sm)] text-[color:var(--color-text-secondary)]">
          {INVITE_NO_NOTIFICATION_TEXT}
        </p>
        <p className="text-[length:var(--font-size-sm)] text-[color:var(--color-text-secondary)]">
          {GOOGLE_SAME_EMAIL_TEXT}
        </p>
        <p className="text-[length:var(--font-size-sm)] text-[color:var(--color-text-secondary)]">
          {RIDER_NEEDS_RECORD_TEXT}
        </p>
        <p className="text-[length:var(--font-size-sm)] text-[color:var(--color-text-secondary)]">
          {DEACTIVATE_CUTS_ACCESS_TEXT}
        </p>
      </section>

      <section className={`flex flex-col gap-3 rounded-[var(--radius-lg)] p-4 ${SURFACE_RAISED}`}>
        <h3 className="text-[length:var(--font-size-base)] font-semibold text-[color:var(--color-text-primary)]">
          Invitar a alguien nuevo
        </h3>
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-1 flex-col gap-1">
            <span className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
              Email
            </span>
            <input
              type="text"
              aria-label="Email"
              value={inviteEmail}
              disabled={inviteMutation.isPending}
              onChange={(event) => {
                setInviteEmail(event.target.value);
                setInviteFormError(null);
              }}
              className={TEXT_INPUT}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
              Rol
            </span>
            <select
              aria-label="Rol"
              value={inviteRole}
              disabled={inviteMutation.isPending}
              onChange={(event) => setInviteRole(event.target.value as StaffRole)}
              className={TEXT_INPUT}
            >
              {ROLE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className={BUTTON_PRIMARY}
            disabled={inviteMutation.isPending}
            onClick={handleInvite}
          >
            Invitar
          </button>
        </div>

        {inviteFormError && (
          <p role="alert" className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-danger)]">
            {inviteFormError}
          </p>
        )}
        {inviteBackendError && (
          <p role="alert" className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-danger)]">
            {inviteBackendError}
          </p>
        )}
      </section>

      <section className={`flex flex-col gap-3 rounded-[var(--radius-lg)] p-4 ${SURFACE_RAISED}`}>
        <h3 className="text-[length:var(--font-size-base)] font-semibold text-[color:var(--color-text-primary)]">
          Personal habilitado
        </h3>

        {staffQuery.isLoading && (
          <p className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-text-secondary)]">
            Cargando…
          </p>
        )}

        {staffQuery.isError && (
          <p role="alert" className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-danger)]">
            No se pudo cargar la lista.
          </p>
        )}

        {staffQuery.data && entries.length === 0 && (
          <p className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-text-muted)]">
            Todavía no hay nadie invitado.
          </p>
        )}

        {entries.length > 0 && (
          <ul aria-label="Personal habilitado" className="flex flex-col gap-2">
            {entries.map((entry) => {
              const isSelf = isSameEmail(entry.email, currentEmail);
              const isConfirming = confirmingEmail === entry.email;
              const rowError = activeRowEmail === entry.email ? updateMutation.error : null;

              return (
                <li
                  key={entry.id}
                  className="flex flex-col gap-2 rounded-[var(--radius-md)] border border-[color:var(--color-line)] p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-col gap-1">
                      <span className="flex items-center gap-2">
                        <span className={entry.active ? ACTIVE_BADGE : INACTIVE_BADGE}>
                          {entry.active ? 'Activo' : 'Inactivo'}
                        </span>
                        <span className="text-[length:var(--font-size-base)] font-medium text-[color:var(--color-text-primary)]">
                          {entry.email}
                        </span>
                      </span>
                      <span className="flex items-center gap-1 text-[length:var(--font-size-sm)] text-[color:var(--color-text-secondary)]">
                        <span>{`Invitado por: ${entry.invitedBy ?? '—'}`}</span>
                        <span aria-hidden="true">·</span>
                        <span>{formatHistoryDate(entry.createdAt)}</span>
                      </span>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <label className="flex items-center gap-1">
                        <span className="sr-only">{`Rol de ${entry.email}`}</span>
                        <select
                          aria-label={`Rol de ${entry.email}`}
                          value={entry.role}
                          disabled={isSelf || isRowMutating}
                          onChange={(event) => changeRole(entry.email, event.target.value as StaffRole)}
                          className={TEXT_INPUT}
                        >
                          {ROLE_OPTIONS.map((option) => (
                            <option key={option.value} value={option.value}>
                              {option.label}
                            </option>
                          ))}
                        </select>
                      </label>

                      {!isConfirming && entry.active && (
                        <button
                          type="button"
                          className={BUTTON_DANGER}
                          disabled={isSelf || isRowMutating}
                          onClick={() => openConfirm(entry.email)}
                        >
                          Desactivar
                        </button>
                      )}

                      {!isConfirming && !entry.active && (
                        <button
                          type="button"
                          className={BUTTON_DANGER}
                          disabled={isRowMutating}
                          onClick={() => reactivate(entry.email)}
                        >
                          Reactivar
                        </button>
                      )}
                    </div>
                  </div>

                  {isSelf && (
                    <p className="text-[length:var(--font-size-xs)] font-medium text-[color:var(--color-text-secondary)]">
                      {SELF_LOCKOUT_EXPLANATION}
                    </p>
                  )}

                  {rowError && (
                    <p role="alert" className="text-[length:var(--font-size-xs)] font-medium text-[color:var(--color-danger)]">
                      {rowError.message}
                    </p>
                  )}

                  {isConfirming && (
                    <div className="flex flex-col gap-2 rounded-[var(--radius-md)] border border-[color:var(--color-danger)] bg-[color:var(--color-danger-soft)] p-3">
                      <p className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-danger)]">
                        {DEACTIVATE_CUTS_ACCESS_TEXT}
                      </p>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          className={BUTTON_DANGER}
                          disabled={isRowMutating}
                          onClick={() => deactivate(entry.email)}
                        >
                          Confirmar
                        </button>
                        <button
                          type="button"
                          className={BUTTON_SECONDARY}
                          disabled={isRowMutating}
                          onClick={cancelConfirm}
                        >
                          Volver
                        </button>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
