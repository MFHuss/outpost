import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpStatus,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Response } from 'express';

/** Set on `res.locals` so the request log line is not an error (see `requestLogLevel`). */
export const FEATURE_OFF_LOCAL = 'featureOff';

/**
 * The 503 codes that mean "this feature is switched off" (configuration, not a
 * failure). Any other 503 is a real fault and stays an error in the logs. Only
 * the data export's own code is here: `payments_off` and the cipher's
 * `feature_unavailable` also mean a deploy lost a setting a live feature needs,
 * which must raise the alarm.
 */
export const FEATURE_OFF_CODES: readonly string[] = ['export_retention_unset'];

export function isFeatureOff(exception: ServiceUnavailableException): boolean {
  const body = exception.getResponse();
  const code = body && typeof body === 'object' ? (body as { code?: unknown }).code : undefined;
  return typeof code === 'string' && FEATURE_OFF_CODES.includes(code);
}

/**
 * Answers a 503 exactly as Nest would, and marks the ones that mean "switched off"
 * so the request is logged as a warning. A 5xx at error level would count toward
 * the error alarm (alarms.tf, pino level 50, ADR 0043).
 */
@Catch(ServiceUnavailableException)
export class FeatureOffFilter implements ExceptionFilter {
  catch(exception: ServiceUnavailableException, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    if (isFeatureOff(exception)) res.locals[FEATURE_OFF_LOCAL] = true;
    const body = exception.getResponse();
    res
      .status(HttpStatus.SERVICE_UNAVAILABLE)
      .json(
        typeof body === 'string'
          ? { statusCode: HttpStatus.SERVICE_UNAVAILABLE, message: body }
          : body,
      );
  }
}
