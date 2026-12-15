import type { OrderStatus } from '../../lib/orders/types';

interface StatusChipConfig {
  label: string;
  colorVar: string;
  colorSoftVar: string;
}

/**
 * Etiqueta y color por estado. El color es siempre un refuerzo visual, nunca
 * el único vehículo de la información — el texto en español ya alcanza para
 * distinguir el estado sin mirar el color (requisito de accesibilidad del
 * spec: "el estado nunca se comunica solo por color").
 */
const STATUS_CHIP_CONFIG: Record<OrderStatus, StatusChipConfig> = {
  pending_payment: { label: 'Pendiente de pago', colorVar: '--color-info', colorSoftVar: '--color-info-soft' },
  pending_acceptance: { label: 'Nuevo', colorVar: '--color-warning', colorSoftVar: '--color-warning-soft' },
  accepted: { label: 'En cocina', colorVar: '--color-info', colorSoftVar: '--color-info-soft' },
  ready: { label: 'Listo', colorVar: '--color-success', colorSoftVar: '--color-success-soft' },
  on_the_way: { label: 'En camino', colorVar: '--color-accent', colorSoftVar: '--color-accent-soft' },
  delivered: { label: 'Entregado', colorVar: '--color-success', colorSoftVar: '--color-success-soft' },
  rejected: { label: 'Rechazado', colorVar: '--color-danger', colorSoftVar: '--color-danger-soft' },
  cancelled: { label: 'Cancelado', colorVar: '--color-danger', colorSoftVar: '--color-danger-soft' },
  expired: { label: 'Expirado', colorVar: '--color-danger', colorSoftVar: '--color-danger-soft' },
};

interface OrderStatusChipProps {
  status: OrderStatus;
}

/** Chip de estado de un pedido — lo usa el tablero de cocina y el historial. */
export function OrderStatusChip({ status }: OrderStatusChipProps) {
  const { label, colorVar, colorSoftVar } = STATUS_CHIP_CONFIG[status];

  return (
    <span
      className="inline-flex items-center rounded-[var(--radius-sm)] px-2.5 py-1 text-[length:var(--font-size-xs)] font-semibold"
      style={{ backgroundColor: `var(${colorSoftVar})`, color: `var(${colorVar})` }}
    >
      {label}
    </span>
  );
}
