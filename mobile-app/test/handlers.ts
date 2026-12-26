import type { HttpHandler } from 'msw';

// No network calls yet in this slice — rebanadas futuras agregan los handlers
// para /store/status, /promotions/active, /delivery/zones, etc.
export const handlers: HttpHandler[] = [];
