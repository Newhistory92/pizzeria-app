import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { server } from '../../test/msw/server';
import { StaffTab } from './staff-tab';
import type { StaffAllowedEmail } from '../../lib/config/types';
import { formatHistoryDate } from '../../lib/format/date';

const TOKEN = 't0k3n';
const CURRENT_EMAIL = 'admin@pizzeria.com';

function makeEntry(overrides: Partial<StaffAllowedEmail> = {}): StaffAllowedEmail {
  return {
    id: 'staff-1',
    email: 'ana@pizzeria.com',
    role: 'staff',
    active: true,
    invitedBy: 'dueño@pizzeria.com',
    createdAt: '2026-12-01T15:30:00.000Z',
    ...overrides,
  };
}

function createQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
}

function renderTab(overrides: { entries?: StaffAllowedEmail[]; currentEmail?: string } = {}) {
  const entries = overrides.entries ?? [makeEntry()];
  server.use(http.get('*/admin/staff-emails', () => HttpResponse.json(entries)));

  const queryClient = createQueryClient();
  const utils = render(
    <QueryClientProvider client={queryClient}>
      <StaffTab token={TOKEN} currentEmail={overrides.currentEmail ?? CURRENT_EMAIL} />
    </QueryClientProvider>,
  );
  return { ...utils, queryClient };
}

describe('StaffTab', () => {
  it('lista email, rol, estado, quién invitó y fecha', async () => {
    const entry = makeEntry({
      email: 'ana@pizzeria.com',
      role: 'admin',
      active: true,
      invitedBy: 'dueño@pizzeria.com',
      createdAt: '2026-12-01T15:30:00.000Z',
    });
    renderTab({ entries: [entry] });

    expect(await screen.findByText('ana@pizzeria.com')).toBeInTheDocument();
    expect(screen.getByText('Activo')).toBeInTheDocument();
    expect(screen.getByText(/dueño@pizzeria\.com/)).toBeInTheDocument();
    expect(screen.getByText(formatHistoryDate(entry.createdAt).replace(/\s+/g, ' '))).toBeInTheDocument();
    expect(screen.getByLabelText(/rol de ana@pizzeria\.com/i)).toHaveValue('admin');
  });

  it('invita con el email en minúsculas', async () => {
    renderTab({ entries: [] });
    await screen.findByText(/todavía no hay nadie/i);

    let capturedBody: unknown = null;
    server.use(
      http.post('*/admin/staff-emails', async ({ request }) => {
        capturedBody = await request.json();
        return HttpResponse.json(
          makeEntry({ id: 'staff-new', email: 'nuevo@pizzeria.com', role: 'staff', invitedBy: CURRENT_EMAIL }),
        );
      }),
    );

    fireEvent.change(screen.getByLabelText(/^email$/i), { target: { value: 'Nuevo@Pizzeria.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Invitar' }));

    await waitFor(() => expect(capturedBody).not.toBeNull());
    expect(capturedBody).toEqual({ email: 'nuevo@pizzeria.com', role: 'staff' });
  });

  it('avisa el duplicado antes de mandar, ignorando mayúsculas', async () => {
    const entry = makeEntry({ email: 'ana@pizzeria.com' });
    renderTab({ entries: [entry] });
    await screen.findByText('ana@pizzeria.com');

    let posted = false;
    server.use(
      http.post('*/admin/staff-emails', () => {
        posted = true;
        return HttpResponse.json(makeEntry({ id: 'staff-new', email: 'ana@pizzeria.com' }));
      }),
    );

    fireEvent.change(screen.getByLabelText(/^email$/i), { target: { value: 'ANA@pizzeria.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Invitar' }));

    expect(await screen.findByText(/ya (hay|está).*invitad/i)).toBeInTheDocument();
    expect(posted).toBe(false);
  });

  it('muestra el 409 del backend cuando la lista estaba vieja', async () => {
    renderTab({ entries: [] });
    await screen.findByText(/todavía no hay nadie/i);

    server.use(
      http.post('*/admin/staff-emails', () =>
        HttpResponse.json(
          { message: 'La lista cambió: alguien más agregó este email recién. Volvé a cargar la página.' },
          { status: 409 },
        ),
      ),
    );

    fireEvent.change(screen.getByLabelText(/^email$/i), { target: { value: 'nueva@pizzeria.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Invitar' }));

    expect(
      await screen.findByText('La lista cambió: alguien más agregó este email recién. Volvé a cargar la página.'),
    ).toBeInTheDocument();
  });

  it('cambia el rol de una fila', async () => {
    const entry = makeEntry({ email: 'otro@pizzeria.com', role: 'staff' });
    renderTab({ entries: [entry] });
    await screen.findByText('otro@pizzeria.com');

    let capturedBody: unknown = null;
    server.use(
      http.patch('*/admin/staff-emails/otro%40pizzeria.com', async ({ request }) => {
        capturedBody = await request.json();
        return HttpResponse.json({ ...entry, role: 'admin' });
      }),
    );

    fireEvent.change(screen.getByLabelText(/rol de otro@pizzeria\.com/i), { target: { value: 'admin' } });

    await waitFor(() => expect(capturedBody).toEqual({ role: 'admin' }));
  });

  it('desactiva y reactiva una fila', async () => {
    const entry = makeEntry({ email: 'otro@pizzeria.com', active: true });
    // El GET y el PATCH comparten el mismo array (nunca se reasigna, sólo
    // se muta su único elemento en el lugar) — así el refetch que dispara
    // la invalidación de `STAFF_EMAILS_KEY` ve el estado real
    // post-mutación, igual que el backend real, que persiste el cambio
    // antes de que el GET siguiente lo lea.
    const sharedEntries: StaffAllowedEmail[] = [entry];

    renderTab({ entries: sharedEntries });
    await screen.findByText('otro@pizzeria.com');

    let capturedBody: unknown = null;
    server.use(
      http.patch('*/admin/staff-emails/otro%40pizzeria.com', async ({ request }) => {
        capturedBody = await request.json();
        sharedEntries[0] = { ...sharedEntries[0], active: false };
        return HttpResponse.json(sharedEntries[0]);
      }),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Desactivar' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Confirmar' }));

    await waitFor(() => expect(capturedBody).toEqual({ active: false }));
    await screen.findByRole('button', { name: 'Reactivar' });

    server.use(
      http.patch('*/admin/staff-emails/otro%40pizzeria.com', async ({ request }) => {
        capturedBody = await request.json();
        sharedEntries[0] = { ...sharedEntries[0], active: true };
        return HttpResponse.json(sharedEntries[0]);
      }),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Reactivar' }));
    await waitFor(() => expect(capturedBody).toEqual({ active: true }));
  });

  it('no deja tocar la propia fila', async () => {
    const entry = makeEntry({ email: 'admin@pizzeria.com', role: 'admin', active: true });
    // `currentEmail` llega con otra capitalización que lo guardado — la
    // comparación tiene que ser case-insensitive (Review Focus 5).
    renderTab({ entries: [entry], currentEmail: 'ADMIN@Pizzeria.com' });
    await screen.findByText('admin@pizzeria.com');

    expect(screen.getByLabelText(/rol de admin@pizzeria\.com/i)).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Desactivar' })).toBeDisabled();
    expect(screen.getByText(/no podés (desactivarte|tocar tu propio)/i)).toBeInTheDocument();
  });

  it('dice que invitar no avisa a nadie, que se entra con Google con ese email, y qué le falta a un repartidor para recibir pedidos', async () => {
    renderTab({ entries: [] });
    await screen.findByText(/todavía no hay nadie/i);

    expect(screen.getByText(/no (le )?avisa (nada |)a nadie/i)).toBeInTheDocument();
    expect(screen.getByText(/entrar con google.*mismo email/i)).toBeInTheDocument();
    const riderNotice = screen.getByText(/rol repartidor/i);
    expect(riderNotice).toHaveTextContent(/habilita a iniciar sesión/i);
    expect(riderNotice).toHaveTextContent(/hasta que tenga su ficha de repartidor/i);
    // El dashboard SÍ asigna pedidos a repartidores (AssignRiderDialog).
    expect(screen.queryByText(/todavía no asigna pedidos/i)).not.toBeInTheDocument();
    expect(screen.getByText(/corta el acceso de inmediato/i)).toBeInTheDocument();
  });
});
