import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Response } from 'express';

/** Set on `res.locals` so the request log line is not an error (see `requestLogLevel`). */
export const FEATURE_OFF_LOCAL = 'featureOff';

/**
 * For a feature that is switched off on purpose (for example data export before the
 * owner has set a retention). The answer is still 503 with the same body Nest would
 * send, but the request is logged as a warning: it is configuration, not a failure,
 * and a 5xx at error level would trip the error alarm (alarms.tf, pino level 50).
 * Use it only on routes where every 503 is of this kind.
 */
@Catch(ServiceUnavailableException)
export class FeatureOffFilter implements ExceptionFilter {
  catch(exception: ServiceUnavailableException, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    res.locals[FEATURE_OFF_LOCAL] = true;
    res.status(exception.getStatus()).json(exception.getResponse());
  }
}
