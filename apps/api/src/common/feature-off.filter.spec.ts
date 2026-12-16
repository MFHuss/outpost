import { type ArgumentsHost, ServiceUnavailableException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { FeatureOffFilter } from './feature-off.filter.js';
import { requestLogLevel } from './logging.js';

function run(exception: ServiceUnavailableException) {
  const sent: { status?: number; body?: unknown } = {};
  const res = {
    locals: {} as Record<string, unknown>,
    status(code: number) {
      sent.status = code;
      return this;
    },
    json(body: unknown) {
      sent.body = body;
    },
  };
  new FeatureOffFilter().catch(exception, {
    switchToHttp: () => ({ getResponse: () => res }),
  } as unknown as ArgumentsHost);
  return { sent, level: requestLogLevel({}, { statusCode: sent.status!, locals: res.locals }) };
}

describe('FeatureOffFilter', () => {
  it('answers export_retention_unset as before but logs it as a warning', () => {
    const code = 'export_retention_unset';
    const { sent, level } = run(new ServiceUnavailableException({ code }));
    expect(sent).toEqual({ status: 503, body: { code } });
    expect(level).toBe('warn');
  });

  it.each(['feature_unavailable', 'payments_off'])(
    'keeps %s at error: a deploy that lost its setting is an outage',
    (code) => {
      const { sent, level } = run(new ServiceUnavailableException({ code }));
      expect(sent).toEqual({ status: 503, body: { code } });
      expect(level).toBe('error');
    },
  );

  it('keeps any other 503 at error, so a real outage still counts', () => {
    expect(run(new ServiceUnavailableException({ code: 'db_down' })).level).toBe('error');
    expect(run(new ServiceUnavailableException()).level).toBe('error');
    expect(run(new ServiceUnavailableException('busy')).sent.body).toMatchObject({
      statusCode: 503,
      message: 'busy',
    });
  });
});
