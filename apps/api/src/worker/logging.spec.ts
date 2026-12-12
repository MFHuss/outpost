import { Test } from '@nestjs/testing';
import { LoggerModule, PinoLogger } from 'nestjs-pino';
import { Writable } from 'node:stream';
import { pinoHttpOptions } from '../common/logging.js';

// The worker has no request, so its logs go through the root logger rather than
// a per-request child: the same options, a different path to the output. Kept
// in its own file because nestjs-pino keeps one root logger per process, and
// each test file runs in its own.
describe('worker logs (SOC-APP-09)', () => {
  it('keep personal data and Prisma arguments out of job logs', async () => {
    const written: string[] = [];
    const sink = new Writable({
      write(chunk: Buffer, _enc, done) {
        written.push(chunk.toString());
        done();
      },
    });
    const moduleRef = await Test.createTestingModule({
      imports: [
        LoggerModule.forRoot({ pinoHttp: [pinoHttpOptions({ LOG_LEVEL: 'info' }, false), sink] }),
      ],
    }).compile();
    const context = await moduleRef.createNestApplication().init();
    try {
      const logger = await context.resolve(PinoLogger);
      const error = new Error(
        'Invalid `prisma.user.update()`:\n\n{ email: "person@example.ca" }\n\nRecord not found',
      );
      error.name = 'PrismaClientKnownRequestError';
      logger.error(
        {
          err: error,
          jobId: 'job1',
          payload: {
            email: 'person@example.ca',
            dateOfBirth: '1990-04-02',
            address: '12 Elm St',
          },
        },
        'Job failed',
      );
      const text = written.join('');
      expect(text).toContain('job1');
      expect(text).toContain('Record not found');
      for (const secret of ['person@example.ca', '1990-04-02', '12 Elm St']) {
        expect(text).not.toContain(secret);
      }
    } finally {
      await context.close();
    }
  });
});
