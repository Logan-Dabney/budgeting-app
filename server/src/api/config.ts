// The keys and service settings that can be changed in the app (Settings > Keys and services).
import express from 'express';
import { requireOwner } from './middleware/auth.ts';
import type { RequestHandler } from 'express';
import type { IConfigService } from '../domains/config/interfaces/config-service.ts';
import type { ILogService } from '../domains/logging/interfaces/log-service.ts';
import type { ConfigSaveRefusal } from '../../../shared/types/config.ts';

export default function configRoutes({
  configService,
  logService,
  requireRecentPasscode,
}: {
  configService: IConfigService;
  logService: ILogService;
  /** Goes on when the passcode was typed in the last few minutes, or comes with this request (api/auth.ts). */
  requireRecentPasscode: RequestHandler;
}) {
  const router = express.Router();

  router.get('/config', requireOwner, (req, res) => res.json(configService.getConfigSettings()));

  router.put(
    '/config',
    requireOwner,
    (req, res, next) => {
      // Refuses what can't be saved first, so nobody types a passcode for nothing.
      if (!configService.needsPasscode(req.body?.values)) return next();
      return requireRecentPasscode(req, res, next);
    },
    (req, res) => {
      const { values, confirmBanks } = req.body;
      const banks = confirmBanks === true ? [] : configService.getBanksAtRisk(values);
      if (banks.length) {
        const refusal: ConfigSaveRefusal = {
          error: `Banks linked with the current Plaid client id and environment may stop syncing: ${banks.join(', ')}.`,
          needs: 'confirmBanks',
          banks,
        };
        return res.status(409).json(refusal);
      }
      configService.saveConfigValues(values);
      // Names only, never the values.
      logService.logInfo(`Settings changed in the app: ${Object.keys(values).join(', ')}`);
      res.json(configService.getConfigSettings());
    },
  );

  return router;
}
