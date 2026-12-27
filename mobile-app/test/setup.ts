import '@testing-library/react-native';

import { server } from './server';

// MSW intercepts network requests during tests so nothing hits a real backend.
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
