import express from 'express';
import { guardIds } from './middleware/access.ts';
import { taxCsv } from '../domains/taxes/tax-service.ts';
import type { ITaxService } from '../domains/taxes/interfaces/tax-service.ts';
import type { IReadonlyDateService } from '../domains/dates/interfaces/date-service.ts';
import type { IReadonlyAccessService } from '../domains/household/interfaces/access-service.ts';

// The tax helper.
export default function taxesRoutes({
  accessService,
  taxService,
  dateService,
}: {
  accessService: IReadonlyAccessService;
  taxService: ITaxService;
  dateService: IReadonlyDateService;
}) {
  const router = express.Router();
  guardIds(router, accessService);

  router.get('/taxes', async (req, res) =>
    res.json(taxService.getTaxSummary(dateService.parseYearParam(req.query.year), dateService.getToday())),
  );
  router.put('/taxes/:year', async (req, res) => {
    const year = dateService.parseYearParam(req.params.year);
    taxService.saveTaxSettings(year, req.body || {});
    res.json(taxService.getTaxSummary(year, dateService.getToday()));
  });
  router.get('/taxes/:year/export.csv', async (req, res) => {
    const year = dateService.parseYearParam(req.params.year);
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="taxes-${year}.csv"`);
    res.send(taxCsv(taxService.getTaxSummary(year, dateService.getToday())));
  });
  // tag: a tax tag id, 'none' (not tax-related), or null (let the app decide).
  router.put('/transactions/:transactionId/tax', async (req, res) => {
    taxService.tagTransaction(req.params.transactionId, req.body?.tag ?? null);
    res.json({ ok: true });
  });

  // Off-server backups: status, and "Back up now".

  return router;
}
