import express from 'express';
import { addDays, isDate } from '../utils/dates.ts';
import type { IReadonlyRecurringService } from '../domains/planning/interfaces/recurring-service.ts';
import type { IReadonlyForecastService } from '../domains/planning/interfaces/forecast-service.ts';
import type { IReadonlyCalendarService } from '../domains/planning/interfaces/calendar-service.ts';
import type { IReadonlyNetWorthService } from '../domains/insights/interfaces/net-worth-service.ts';
import type { IReadonlyMonthlyReportService } from '../domains/insights/interfaces/monthly-report-service.ts';
import type { IReadonlyAlertService } from '../domains/alerts/interfaces/alert-service.ts';

// Bills, the cash forecast, bill calendar, net worth, monthly report and weekly digest.
export default function insightsRoutes({
  recurringService,
  forecastService,
  calendarService,
  netWorthService,
  monthlyReportService,
  alertService,
  today,
  monthParam,
}: {
  recurringService: IReadonlyRecurringService;
  forecastService: IReadonlyForecastService;
  calendarService: IReadonlyCalendarService;
  netWorthService: IReadonlyNetWorthService;
  monthlyReportService: IReadonlyMonthlyReportService;
  alertService: IReadonlyAlertService;
  today: () => string;
  monthParam: (req: express.Request) => string;
}) {
  const router = express.Router();

  router.get('/recurring', (req, res) => res.json(recurringService.getRecurringSummary(today())));

  router.get('/forecast', (req, res) => res.json(forecastService.getCashForecast(today())));

  // Bills and paychecks on a month calendar, with the projected checking balance.
  router.get('/bill-calendar', async (req, res) => res.json(calendarService.getBillCalendar(today(), monthParam(req))));

  router.get('/net-worth', (req, res) => {
    const days = Math.min(Number(req.query.days) || 180, 3650);
    res.json(netWorthService.getNetWorthHistory(addDays(today(), -days)));
  });

  // The look back at a finished month (sent as a notification on the 1st).
  router.get('/reports/:month', async (req, res) => {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(req.params.month))
      return res.status(400).json({ error: 'month must look like YYYY-MM' });
    res.json(monthlyReportService.getMonthlyReport(req.params.month));
  });

  router.get('/digest', (req, res) => {
    const { date } = req.query;
    if (date !== undefined && !isDate(date)) return res.status(400).json({ error: 'date must look like YYYY-MM-DD' });
    res.json(alertService.getWeeklyDigest((date as string) || today()));
  });

  return router;
}
