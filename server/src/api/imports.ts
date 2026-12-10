import express from 'express';
import type { Request } from 'express';
import { MAX_IMPORT_BYTES } from '../config/constants.ts';
import { badRequest } from '../utils/http-errors.ts';
import type { IImportService } from '../domains/transactions/interfaces/import-service.ts';

// Importing transactions from a bank file (CSV, OFX or QFX). The app sends the file's text as
// the request body (text/plain, so it isn't held to the 100 KB JSON limit) and the rest in the
// query: ?account_id=...&column_map={...} (JSON, CSV only, optional).
export default function importsRoutes({ importService }: { importService: IImportService }) {
  const router = express.Router();
  const fileText = express.text({ type: 'text/plain', limit: MAX_IMPORT_BYTES });

  const options = (req: Request) => {
    const raw = req.query.column_map;
    let columnMap: unknown = null;
    if (raw !== undefined && raw !== '') {
      try {
        columnMap = JSON.parse(String(raw));
      } catch {
        throw badRequest('column_map must be JSON');
      }
    }
    return { accountId: req.query.account_id, text: typeof req.body === 'string' ? req.body : '', columnMap };
  };

  // What the file would add, saving nothing.
  router.post('/imports/preview', fileText, (req, res) => {
    const { accountId, text, columnMap } = options(req);
    res.json(importService.previewImport(accountId, text, columnMap));
  });

  router.post('/imports', fileText, (req, res) => {
    const { accountId, text, columnMap } = options(req);
    res.status(201).json(importService.importTransactions(accountId, text, columnMap));
  });

  return router;
}
