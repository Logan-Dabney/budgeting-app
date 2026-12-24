import express from 'express';
import { getSignedInPerson } from './middleware/auth.ts';
import type { Request } from 'express';
import { isDate } from '../utils/dates.ts';
import { badRequest } from '../utils/http-errors.ts';
import type { IReadonlyExportService } from '../domains/export/interfaces/export-service.ts';
import type { DateRange } from '../domains/export/types/export.ts';
import type { IReadonlyDateService } from '../domains/dates/interfaces/date-service.ts';

// Taking your data out: transactions as CSV, everything as JSON.
export default function exportRoutes({
  exportService,
  dateService,
}: {
  exportService: IReadonlyExportService;
  dateService: IReadonlyDateService;
}) {
  const router = express.Router();

  // ?from=&to= are optional days (YYYY-MM-DD); left out, there is no limit on that side.
  const dateRange = (req: Request): DateRange => {
    const day = (name: 'from' | 'to'): string | null => {
      const value = req.query[name];
      if (value === undefined || value === '') return null;
      if (!isDate(value)) throw badRequest(`${name} must be a day like 2026-01-31`);
      return value;
    };
    const range = { from: day('from'), to: day('to') };
    if (range.from && range.to && range.from > range.to) throw badRequest('The start date is after the end date');
    return range;
  };

  router.get('/export/transactions.csv', async (req, res) => {
    const range = dateRange(req);
    const name = `transactions-${range.from ?? 'start'}-to-${range.to ?? dateService.getToday()}.csv`;
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="${name}"`);
    res.send(exportService.getTransactionsCsv(range, getSignedInPerson(res).id));
  });
  router.get('/export/all.json', async (req, res) => {
    res.set('Content-Disposition', `attachment; filename="budget-export-${dateService.getToday()}.json"`);
    res.json(exportService.getFullExport(getSignedInPerson(res).id));
  });

  return router;
}
