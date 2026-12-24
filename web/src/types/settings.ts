// What the settings route sends and takes: the Settings screen and its cards share it.

// GET /api/settings. PUT takes any part of it.
export type AppSettings = {
  emergencyFundMonths: number;
  investShare: number;
  debtMinRate: number;
  debtShare: number;
  budgetAlertPercent: number;
  largeChargeAmount: number;
  lowBalanceAmount: number | null;
  refundAlertAmount: number;
  budgetAlertsEnabled: boolean;
  largeAlertsEnabled: boolean;
  priceAlertsEnabled: boolean;
  lowBalanceAlertsEnabled: boolean;
  subscriptionAlertsEnabled: boolean;
  refundAlertsEnabled: boolean;
  paycheckAlertsEnabled: boolean;
  digestHour: number;
  digestEnabled: boolean;
  reportEnabled: boolean | null;
  reportHour: number | null;
};
