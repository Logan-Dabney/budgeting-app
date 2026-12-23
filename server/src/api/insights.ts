import express from 'express';
import { addDays, isDate } from '../utils/dates.ts';
import type { IReadonlyRecurringService } from '../domains/planning/interfaces/recurring-service.ts';
import type { IReadonlyForecastService } from '../domains/planning/interfaces/forecast-service.ts';
import type { IReadonlyCalendarService } from '../domains/planning/interfaces/calendar-service.ts';
import type { IReadonlyPaycheckPlanService } from '../domains/planning/interfaces/paycheck-plan-service.ts';
import type { IReadonlyNetWorthService } from '../domains/insights/interfaces/net-worth-service.ts';
import type { IReadonlyMonthlyReportService } from '../domains/insights/interfaces/monthly-report-service.ts';
import type { IReadonlyYearReviewService } from '../domains/insights/interfaces/year-review-service.ts';
import type { IReadonlyAlertService } from '../domains/alerts/interfaces/alert-service.ts';
import type { IReadonlyDateService } from '../domains/dates/interfaces/date-service.ts';

// Bills, the cash forecast, bill calendar, plan by paycheck, net worth, monthly report, year in review and
// weekly digest.
export default function insightsRoutes({
  recurringService,
  forecastService,
  calendarService,
  paycheckPlanService,
  netWorthService,
  monthlyReportService,
  yearReviewService,
  alertService,
  dateService,
}: {
  recurringService: IReadonlyRecurringService;
  forecastService: IReadonlyForecastService;
  calendarService: IReadonlyCalendarService;
  paycheckPlanService: IReadonlyPaycheckPlanService;
  netWorthService: IReadonlyNetWorthService;
  monthlyReportService: IReadonlyMonthlyReportService;
  yearReviewService: IReadonlyYearReviewService;
  alertService: IReadonlyAlertService;
  dateService: IReadonlyDateService;
}) {
  const router = express.Router();

  router.get('/recurring', (req, res) => res.json(recurringService.getRecurringSummary(dateService.getToday())));

  router.get('/forecast', (req, res) => res.json(forecastService.getCashForecast(dateService.getToday())));

  // Bills and paychecks on a month calendar, with the projected checking balance.
  router.get('/bill-calendar', async (req, res) =>
    res.json(calendarService.getBillCalendar(dateService.getToday(), dateService.parseMonthParam(req.query.month))),
  );

  // What each paycheck covers before the next one, and what is left to use.
  router.get('/paycheck-plan', (req, res) => res.json(paycheckPlanService.getPaycheckPlan(dateService.getToday())));

  router.get('/net-worth', (req, res) => {
    const days = Math.min(Number(req.query.days) || 180, 3650);
    res.json(netWorthService.getNetWorthHistory(addDays(dateService.getToday(), -days)));
  });

  // The look back at a finished month (sent as a notification on the 1st).
  router.get('/reports/:month', async (req, res) => {
    const month = dateService.parseMonthParam(req.params.month);
    res.json(monthlyReportService.getMonthlyReport(month, dateService.getToday()));
  });

  // The look back at a year (sent as a notification early in January).
  router.get('/year-review/:year', (req, res) => {
    const year = dateService.parseYearParam(req.params.year);
    res.json(yearReviewService.getYearReview(year, dateService.getToday()));
  });

  router.get('/digest', (req, res) => {
    const { date } = req.query;
    if (date !== undefined && !isDate(date)) return res.status(400).json({ error: 'date must look like YYYY-MM-DD' });
    res.json(alertService.getWeeklyDigest((date as string) || dateService.getToday()));
  });

  return router;
}
