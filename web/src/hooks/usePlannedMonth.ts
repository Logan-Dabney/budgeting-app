import { useState } from 'react';
import { isMonthPlanned } from '../api/owed.ts';
import { thisMonth } from '../utils/dates.ts';

// Linking or unlinking a payment can change a month whose leftover you already divided up. `around` runs the
// change, given the days of the charge and the payment, and then remembers the month (the later of the two)
// if you had. It looks first: a month with nothing left any more doesn't say what was divided.
export function usePlannedMonth() {
  const [planned, setPlanned] = useState<string | null>(null);
  const around = async <T>(chargeDate: string, paymentDate: string, change: () => Promise<T>): Promise<T> => {
    const month = (chargeDate > paymentDate ? chargeDate : paymentDate).slice(0, 7);
    const wasPlanned = month < thisMonth() && (await isMonthPlanned(month));
    const res = await change();
    setPlanned(wasPlanned ? month : null);
    return res;
  };
  return { planned, around };
}
