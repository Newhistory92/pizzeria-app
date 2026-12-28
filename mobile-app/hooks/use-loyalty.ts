import { useEffect, useState } from 'react';

import { api } from '@/lib/api/endpoints';
import type { LoyaltyBalanceDto } from '@/types/api';

export interface UseLoyaltyResult {
  balance: LoyaltyBalanceDto | null;
  isLoading: boolean;
  error: string | null;
}

/**
 * Carga el saldo de sellos del cliente (Task 1: `api.loyalty`, `GET
 * /loyalty/me`) — Task 12 de la rebanada 2 (identidad y checkout). `balance`
 * ya trae `rewards[].affordable` calculado por el backend; este hook no hace
 * ninguna cuenta propia.
 */
export function useLoyalty(): UseLoyaltyResult {
  const [balance, setBalance] = useState<LoyaltyBalanceDto | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    setError(null);

    api
      .loyalty()
      .then((result) => {
        if (!cancelled) {
          setBalance(result);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setError('No pudimos cargar tus sellos.');
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  return { balance, isLoading, error };
}
