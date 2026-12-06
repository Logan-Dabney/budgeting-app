import express from 'express';
import { addDays, isDate } from '../utils/dates.ts';
import { loadRecurring } from '../domains/planning/recurring.ts';
import { cashForecast } from '../domains/planning/forecast.ts';
import { billCalendar } from '../domains/planning/calendar.ts';
import { netWorthHistory } from '../domains/insights/networth.ts';
import { weeklyDigest } from '../domains/alerts/alerts.ts';
import { monthlyReport } from '../domains/insights/report.ts';
import { round2 } from '../utils/money.ts';

// Bills, the cash forecast, bill calendar, net worth, monthly report and weekly digest.
export default function insightsRoutes({ data, today, monthParam }) {
  const router = express.Router();

  router.get('/recurring', (req, res) => {
    const { bills, income } = loadRecurring(data, today());
    const strip = ({ transaction_ids, ...rest }) => rest;
    res.json({
      bills: bills.map(strip),
      income: income.map(strip),
      monthly_total: round2(bills.reduce((s, b) => s + b.monthly_cost, 0)),
    });
  });

  router.get('/forecast', (req, res) => res.json(cashForecast(data, today())));

  // Bills and paychecks on a month calendar, with the projected checking balance.
  router.get('/bill-calendar', async (req, res) => res.json(billCalendar(data, today(), monthParam(req))));

  router.get('/net-worth', (req, res) => {
    const days = Math.min(Number(req.query.days) || 180, 3650);
    res.json(netWorthHistory(data, addDays(today(), -days)));
  });

  // The look back at a finished month (sent as a notification on the 1st).
  router.get('/reports/:month', async (req, res) => {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(req.params.month))
      return res.status(400).json({ error: 'month must look like YYYY-MM' });
    res.json(monthlyReport(data, req.params.month));
  });

  router.get('/digest', (req, res) => {
    const { date } = req.query;
    if (date !== undefined && !isDate(date)) return res.status(400).json({ error: 'date must look like YYYY-MM-DD' });
    res.json(weeklyDigest(data, date || today()));
  });

  return router;
}
