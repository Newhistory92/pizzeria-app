import { Redirect, useLocalSearchParams } from 'expo-router';

/**
 * Redirección mínima — Task 15 (hallazgo propio, no pedido por el brief).
 *
 * La Task 14 abre, al confirmar un pedido de Mercado Pago, el deep link
 * `pizzeria://orders/<id>` (plural) con
 * `WebBrowser.openAuthSessionAsync(checkoutUrl, \`pizzeria://orders/${id}\`)`.
 * `expo-router` resuelve deep links por el path tal cual, segmento por
 * segmento, y no hay ningún alias configurado en `app.json` — así que ese
 * link NO cae solo en `app/(customer)/order/[id].tsx` (singular), que es la
 * pantalla real de esta tarea y también la ruta a la que ya navega la Task 14
 * después de crear el pedido (`router.replace('/(customer)/order/' + id)`,
 * esa sí en singular). Sin este archivo, alguien que vuelve de pagar en
 * Mercado Pago no llegaría a la pantalla de "pedido recibido".
 */
export default function OrderRedirect() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <Redirect href={`/(customer)/order/${id}`} />;
}
