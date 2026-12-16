// dashboard/lib/orders/drag.test.ts
import { describe, expect, it } from 'vitest';
import { decideRider, resolveDrop } from './drag';
import type { RiderDto } from './types';

function repartidor(userId: string, available: boolean): RiderDto {
  return { userId, name: `R-${userId}`, email: `${userId}@x.com`, vehicleType: 'moto', available };
}

describe('resolveDrop', () => {
  it('mapea cada paso de avance a su acción', () => {
    expect(resolveDrop('pending_acceptance', 'accepted')).toEqual({ kind: 'accept' });
    expect(resolveDrop('accepted', 'ready')).toEqual({ kind: 'ready' });
    expect(resolveDrop('ready', 'on_the_way')).toEqual({ kind: 'rider' });
  });

  it('soltar en la propia columna no hace nada', () => {
    expect(resolveDrop('accepted', 'accepted')).toEqual({ kind: 'noop' });
  });

  it('saltear una columna es inválido', () => {
    expect(resolveDrop('pending_acceptance', 'on_the_way')).toEqual({
      kind: 'invalid',
      message: 'No se puede pasar de NUEVOS a EN CAMINO.',
    });
  });

  it('volver atrás es inválido', () => {
    expect(resolveDrop('ready', 'accepted')).toEqual({
      kind: 'invalid',
      message: 'No se puede pasar de LISTOS a EN COCINA.',
    });
  });

  it('volver atrás desde EN CAMINO es inválido', () => {
    expect(resolveDrop('on_the_way', 'ready')).toEqual({
      kind: 'invalid',
      message: 'No se puede pasar de EN CAMINO a LISTOS.',
    });
  });

  it('un pedido que ya salió del tablero es inválido', () => {
    expect(resolveDrop('delivered', 'on_the_way')).toEqual({
      kind: 'invalid',
      message: 'No se puede pasar de ENTREGADO a EN CAMINO.',
    });
  });
});

describe('decideRider', () => {
  it('sin lista todavía, pregunta', () => {
    expect(decideRider(undefined)).toEqual({ kind: 'unknown' });
  });

  it('lista vacía es "no hay repartidores"', () => {
    expect(decideRider([])).toEqual({ kind: 'none' });
  });

  it('solo cuentan los disponibles', () => {
    expect(decideRider([repartidor('a', false), repartidor('b', false)])).toEqual({ kind: 'none' });
  });

  it('con uno disponible, lo asigna solo', () => {
    expect(decideRider([repartidor('a', true), repartidor('b', false)])).toEqual({ kind: 'auto', riderId: 'a' });
  });

  it('con dos o más disponibles, pregunta', () => {
    expect(decideRider([repartidor('a', true), repartidor('b', true)])).toEqual({ kind: 'ask' });
  });

  it('con dos o más disponibles mezclados con no disponibles, pregunta', () => {
    expect(
      decideRider([repartidor('a', true), repartidor('b', false), repartidor('c', true)]),
    ).toEqual({ kind: 'ask' });
  });
});
