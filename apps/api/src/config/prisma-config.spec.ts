import { migrateDatabaseUrl, RDS_CA_BUNDLE } from '../../prisma.config.js';

describe('migrateDatabaseUrl (SOC-APP-14)', () => {
  const aws = {
    DB_HOST: 'outpost-staging.abc123.ca-west-1.rds.amazonaws.com',
    DB_NAME: 'outpost',
    DB_USER: 'outpost_master',
    DB_PASSWORD: 'p@ss/word',
  };

  it('verifies the RDS certificate and host name when built from the task variables', () => {
    const env: NodeJS.ProcessEnv = { ...aws };
    const url = new URL(migrateDatabaseUrl(env));
    expect(url.hostname).toBe(aws.DB_HOST);
    expect(decodeURIComponent(url.password)).toBe(aws.DB_PASSWORD);
    // The schema engine's spelling of verify-full: it reads sslmode=verify-full as "prefer".
    expect(url.searchParams.get('sslmode')).toBe('require');
    expect(url.searchParams.get('sslaccept')).toBe('strict');
    // sslcert would trust only the bundle's first certificate; SSL_CERT_FILE takes them all.
    expect(url.searchParams.has('sslcert')).toBe(false);
    expect(env.SSL_CERT_FILE).toBe(RDS_CA_BUNDLE);
  });

  it('keeps an SSL_CERT_FILE the operator has set', () => {
    const env: NodeJS.ProcessEnv = { ...aws, SSL_CERT_FILE: '/opt/rds/ca-west-1-bundle.pem' };
    migrateDatabaseUrl(env);
    expect(env.SSL_CERT_FILE).toBe('/opt/rds/ca-west-1-bundle.pem');
  });

  it('uses DATABASE_URL as it is, so local and CI databases without TLS keep working', () => {
    const local = 'postgresql://outpost:outpost@localhost:5432/outpost';
    const env: NodeJS.ProcessEnv = { ...aws, DATABASE_URL: local };
    expect(migrateDatabaseUrl(env)).toBe(local);
    expect(env.SSL_CERT_FILE).toBeUndefined();
  });

  it('gives prisma generate a placeholder when no database is configured', () => {
    expect(migrateDatabaseUrl({})).toBe('postgresql://unset@localhost:5432/unset');
  });
});
