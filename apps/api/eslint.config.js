import base from '@outpost/config/eslint';

export default [...base, { ignores: ['prisma.config.ts', 'vitest.config*.ts'] }];
