import express from 'express';
import type { Request } from 'express';
import { taxCsv } from '../domains/taxes/tax-service.ts';
import { badRequest } from '../utils/http-errors.ts';
import type { ITaxService } from '../domains/taxes/interfaces/tax-service.ts';

// The tax helper.
export default function taxesRoutes({ taxService, today }: { taxService: ITaxService; today: () => string }) {
  const router = express.Router();

  const taxYear = (req: Request): number => {
    const y = Number(req.query.year || req.params.year || today().slice(0, 4));
    if (!Number.isInteger(y) || y < 2000 || y > 2100) throw badRequest('Pick a year');
    return y;
  };
  router.get('/taxes', async (req, res) => res.json(taxService.getTaxSummary(taxYear(req), today())));
  router.put('/taxes/:year', async (req, res) => {
    const year = taxYear(req);
    taxService.saveTaxSettings(year, req.body || {});
    res.json(taxService.getTaxSummary(year, today()));
  });
  router.get('/taxes/:year/export.csv', async (req, res) => {
    const year = taxYear(req);
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="taxes-${year}.csv"`);
    res.send(taxCsv(taxService.getTaxSummary(year, today())));
  });
  // tag: a tax tag id, 'none' (not tax-related), or null (let the app decide).
  router.put('/transactions/:id/tax', async (req, res) => {
    taxService.tagTransaction(req.params.id, req.body?.tag ?? null);
    res.json({ ok: true });
  });

  // Off-server backups: status, and "Back up now".

  return router;
}
