import { quotedDeliveryFeeCents } from '@/lib/checkout/delivery-fee';

test('si el envío real es más barato, el cliente paga el real', () => {
  expect(quotedDeliveryFeeCents(190000, 160000)).toBe(190000); // el backend aplica min() y cobra 160000
});

test('absorbe la diferencia cuando entra en el tope', () => {
  expect(quotedDeliveryFeeCents(160000, 190000)).toBe(160000); // $300 de diferencia, el local la come
});

test('más allá del tope, el cliente paga el excedente', () => {
  expect(quotedDeliveryFeeCents(100000, 200000)).toBe(150000); // absorbe $500, el resto lo paga el cliente
});

test('sin diferencia no cambia nada', () => {
  expect(quotedDeliveryFeeCents(160000, 160000)).toBe(160000);
});
