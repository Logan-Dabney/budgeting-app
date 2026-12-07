import express from 'express';
import type { Data } from '../db/index.ts';
import type { IReadonlyAlertService } from '../domains/alerts/interfaces/alert-service.ts';
import { addDays, isDate } from '../utils/dates.ts';
import { recurringSummary } from '../domains/planning/recurring.ts';
import { cashForecast } from '../domains/planning/forecast.ts';
import { billCalendar } from '../domains/planning/calendar.ts';
import { netWorthHistory } from '../domains/insights/networth.ts';
import { monthlyReport } from '../domains/insights/report.ts';

// Bills, the cash forecast, bill calendar, net worth, monthly report and weekly digest.
export default function insightsRoutes({
  data,
  alertService,
  today,
  monthParam,
}: {
  data: Data;
  alertService: IReadonlyAlertService;
  today: () => string;
  monthParam: (req: express.Request) => string;
}) {
  const router = express.Router();

  router.get('/recurring', (req, res) => res.json(recurringSummary(data, today())));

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
    res.json(alertService.getWeeklyDigest((date as string | undefined) || today()));
  });

  return router;
}
