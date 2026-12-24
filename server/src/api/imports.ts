import express from 'express';
import type { Request } from 'express';
import { MAX_APP_IMPORT_BYTES, MAX_IMPORT_BYTES } from '../config/constants.ts';
import { badRequest } from '../utils/http-errors.ts';
import { isObject } from '../utils/values.ts';
import type { IImportService } from '../domains/transactions/interfaces/import-service.ts';
import type { IAppImportService } from '../domains/transactions/interfaces/app-import-service.ts';

// Importing transactions from a bank file (CSV, OFX or QFX). The app sends the file's text as
// the request body (text/plain, so it isn't held to the 100 KB JSON limit) and the rest in the
// query: ?account_id=...&column_map={...} (JSON, CSV only, optional).
//
// Another budgeting app's export (YNAB, Mint, Actual) goes to /imports/app instead, as JSON
// {text, choices} but still sent as text/plain, for the same reason: its list of categories can be
// too long for the query.
export default function importsRoutes({
  importService,
  appImportService,
}: {
  importService: IImportService;
  appImportService: IAppImportService;
}) {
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

  // Quotes and line breaks take two characters in JSON, so this is above the file's own limit,
  // which the service checks.
  const appImportBody = express.text({ type: 'text/plain', limit: 2 * MAX_APP_IMPORT_BYTES });

  const appImport = (req: Request): { text: unknown; choices: unknown } => {
    let body: unknown;
    try {
      body = JSON.parse(typeof req.body === 'string' ? req.body : '');
    } catch {
      throw badRequest('Send the file and your choices as JSON');
    }
    if (!isObject(body)) throw badRequest('Send the file and your choices as JSON');
    return { text: body.text, choices: body.choices };
  };

  // What the export would add, saving nothing; null for a file that isn't one.
  router.post('/imports/app/preview', appImportBody, (req, res) => {
    const { text, choices } = appImport(req);
    res.json(appImportService.previewAppImport(text, choices));
  });

  router.post('/imports/app', appImportBody, (req, res) => {
    const { text, choices } = appImport(req);
    res.status(201).json(appImportService.importAppTransactions(text, choices));
  });

  return router;
}
