// Route authorization inventory (SOC-APP-15, control CC6.1 and CC8.1).
//
// Walks every controller in the application, reads each route's access rule
// from the same metadata the guards read, and compares the result with the
// committed table in docs/compliance/route-inventory.md. Adding a route, or
// changing who can call one, fails this test until the table is updated in the
// same pull request, so an accidental @Public() shows up in review.
import { RequestMethod } from '@nestjs/common';
import { GUARDS_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { ModulesContainer } from '@nestjs/core';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

process.env.APP_ENV = 'local';
process.env.AUTH_MODE = 'local';
process.env.LOCAL_AUTH_SECRET ??= 'inventory-test-only-not-a-real-secret';
process.env.DATABASE_URL ??= 'postgresql://unused@localhost:5432/unused';

const { NestFactory } = await import('@nestjs/core');
const { AppModule } = await import('./app.module.js');
const { ALLOW_PENDING_ONBOARDING, IS_PUBLIC, OPTIONAL_AUTH } = await import('./auth/decorators.js');
const { LocalAuthController } = await import('./auth/local-auth.controller.js');
const { ROLES, RolesGuard } = await import('./moderation/roles.guard.js');

const INVENTORY_FILE = fileURLToPath(
  new URL('../../../docs/compliance/route-inventory.md', import.meta.url),
);

type Target = object;

/** What `Reflector.getAllAndOverride` does: the handler's value, else the class's. */
function override<T>(key: string, handler: Target, controller: Target): T | undefined {
  return (Reflect.getMetadata(key, handler) ?? Reflect.getMetadata(key, controller)) as
    T | undefined;
}

/** Every full path a controller prefix and a handler path can make (either may list several). */
export function joinPaths(
  prefix: string | string[] | undefined,
  sub: string | string[] | undefined,
): string[] {
  const list = (p: string | string[] | undefined) => (Array.isArray(p) ? p : [p ?? '']);
  return list(prefix).flatMap((a) =>
    list(sub).map((b) => `/${[...a.split('/'), ...b.split('/')].filter(Boolean).join('/')}`),
  );
}

interface Route {
  key: string;
  access: string;
  problems: string[];
}

/** Who can call a route: the rule AuthGuard and RolesGuard apply to it. */
function describeAccess(
  handler: Target,
  controller: Target,
): { access: string; problems: string[] } {
  const problems: string[] = [];
  const roles = override<string[]>(ROLES, handler, controller);
  const guards = [
    ...((Reflect.getMetadata(GUARDS_METADATA, controller) as unknown[] | undefined) ?? []),
    ...((Reflect.getMetadata(GUARDS_METADATA, handler) as unknown[] | undefined) ?? []),
  ];
  if (roles?.length && !guards.includes(RolesGuard)) {
    problems.push('has @Roles() but no @UseGuards(RolesGuard), so the roles are not enforced');
  }

  if (override<boolean>(IS_PUBLIC, handler, controller)) {
    if (roles?.length) problems.push('is @Public() and also has @Roles()');
    return { access: 'public', problems };
  }
  if (override<boolean>(OPTIONAL_AUTH, handler, controller)) {
    return { access: 'optional (anonymous allowed, signed-in viewer recognised)', problems };
  }
  if (roles?.length) {
    // RolesGuard lets an admin do anything a moderator can.
    const who = roles.includes('admin') ? 'admin' : `${[...roles].sort().join(' or ')} or admin`;
    return { access: `role: ${who}`, problems };
  }
  return {
    access: override<boolean>(ALLOW_PENDING_ONBOARDING, handler, controller)
      ? 'signed in, including people still onboarding'
      : 'signed in (active account)',
    problems,
  };
}

async function currentRoutes(): Promise<Route[]> {
  const app = await NestFactory.create(AppModule, { logger: false });
  try {
    const routes: Route[] = [];
    for (const module of app.get(ModulesContainer).values()) {
      for (const wrapper of module.controllers.values()) {
        const controller = wrapper.metatype as Target | null;
        if (!controller) continue;
        const prefix = Reflect.getMetadata(PATH_METADATA, controller) as string | string[];
        const proto = (controller as { prototype: Record<string, unknown> }).prototype;
        for (const name of Object.getOwnPropertyNames(proto)) {
          const handler = proto[name];
          if (typeof handler !== 'function') continue;
          const method = Reflect.getMetadata(METHOD_METADATA, handler) as number | undefined;
          if (method === undefined) continue;
          const paths = joinPaths(
            prefix,
            Reflect.getMetadata(PATH_METADATA, handler) as string | string[],
          );
          const { access, problems } = describeAccess(handler, controller);
          const note = controller === LocalAuthController ? ' [only when AUTH_MODE=local]' : '';
          for (const path of paths) {
            routes.push({
              key: `${RequestMethod[method]} ${path}`,
              access: access + note,
              problems: problems.map((p) => `${RequestMethod[method]} ${path} ${p}`),
            });
          }
        }
      }
    }
    return routes.sort((a, b) => a.key.localeCompare(b.key));
  } finally {
    await app.close();
  }
}

/** Rows of the committed table: `| METHOD /path | access |`. */
function committedRoutes(): Map<string, string> {
  const rows = new Map<string, string>();
  for (const line of readFileSync(INVENTORY_FILE, 'utf8').split(/\r?\n/)) {
    const match = /^\| `([A-Z]+ \/[^`]*)` \| (.+) \|$/.exec(line);
    if (match) rows.set(match[1]!, match[2]!);
  }
  return rows;
}

const asRow = (r: Route) => `| \`${r.key}\` | ${r.access} |`;

describe('route authorization inventory (SOC-APP-15)', () => {
  it('matches docs/compliance/route-inventory.md', async () => {
    const routes = await currentRoutes();
    const committed = committedRoutes();
    const seen = new Set<string>();
    const unlisted: Route[] = [];
    const changed: string[] = [];
    for (const route of routes) {
      seen.add(route.key);
      const was = committed.get(route.key);
      if (was === undefined) unlisted.push(route);
      else if (was !== route.access)
        changed.push(`${route.key}: was "${was}", now "${route.access}"`);
    }
    const removed = [...committed.keys()].filter((key) => !seen.has(key));

    const report = [
      unlisted.length &&
        `Routes with no declared authorization in docs/compliance/route-inventory.md.\nAdd these rows after checking each access rule is intended:\n${unlisted.map(asRow).join('\n')}`,
      changed.length &&
        `Access rule changed (update the row and explain in the pull request):\n${changed.join('\n')}`,
      removed.length &&
        `Rows for routes that no longer exist (delete them):\n${removed.join('\n')}`,
    ].filter(Boolean);
    expect(report.join('\n\n'), 'route inventory is out of date').toBe('');
  }, 60_000);

  it('has no route whose roles are not enforced, or that is public and role-gated', async () => {
    const problems = (await currentRoutes()).flatMap((r) => r.problems);
    expect(problems).toEqual([]);
  }, 60_000);
});

describe('joinPaths', () => {
  it('lists every path of a route declared with several', () => {
    expect(joinPaths('v1/events', ['a', 'b/c'])).toEqual(['/v1/events/a', '/v1/events/b/c']);
    expect(joinPaths(['x', 'y'], undefined)).toEqual(['/x', '/y']);
    expect(joinPaths('health', '/')).toEqual(['/health']);
  });
});
