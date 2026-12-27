import '@testing-library/react-native';

import { clearRequestLog } from './request-log';
import { server } from './server';

// MSW intercepts network requests during tests so nothing hits a real backend.
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  clearRequestLog();
});
afterAll(() => server.close());
