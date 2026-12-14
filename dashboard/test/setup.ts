import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterAll, afterEach, beforeAll } from 'vitest';
import { server } from './msw/server';

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

/**
 * `@testing-library/react` solo desmonta automáticamente entre tests
 * (`cleanup()`) cuando detecta un `afterEach` global — algo que no pasa acá
 * porque `vitest.config.ts` tiene `globals: false`. Sin esto, el DOM de un
 * test con varios `render(<Componente />)` queda acumulado entre tests del
 * mismo archivo: una consulta por rol (`findByRole('alert')`, por ejemplo)
 * que es única dentro de un test puede dejar de serlo una vez que otro test
 * del mismo archivo deja su propio nodo con el mismo rol sin desmontar.
 */
afterEach(() => {
  cleanup();
});
