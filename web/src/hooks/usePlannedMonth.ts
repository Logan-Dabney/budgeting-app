import { useState } from 'react';
import { isMonthPlanned } from '../api/owed.ts';
import { thisMonth } from '../utils/dates.ts';

// Linking or unlinking a payment can change a month whose leftover you already divided up. `check` is given
// the dates of the charge and the payment, and remembers the month (the later of the two) if you had.
export function usePlannedMonth() {
  const [planned, setPlanned] = useState<string | null>(null);
  const check = async (chargeDate: string, paymentDate: string) => {
    const month = (chargeDate > paymentDate ? chargeDate : paymentDate).slice(0, 7);
    setPlanned(month < thisMonth() && (await isMonthPlanned(month)) ? month : null);
  };
  return { planned, check };
}
