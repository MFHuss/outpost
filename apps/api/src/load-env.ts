// Loads apps/api/.env on a developer's machine. Deployed containers get their
// environment from the ECS task definition and have no .env file.
import { existsSync } from 'node:fs';

if (existsSync('.env')) process.loadEnvFile('.env');
