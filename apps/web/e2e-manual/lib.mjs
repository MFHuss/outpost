// Shared helpers for the paid-flow click-through. See README.md.
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { mkdirSync, appendFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

export const API = process.env.API_URL ?? 'http://localhost:3101';
export const APP = process.env.APP_URL ?? 'http://localhost:3100';
export const OUT = process.env.OUT_DIR ?? 'shots';
export const RUN = process.env.RUN ?? Date.now().toString(36).slice(-5);
export const PG_CONTAINER = process.env.PG_CONTAINER ?? 'clk-pg';
const PW_DIR = process.env.PW_DIR;
if (!PW_DIR) throw new Error('Set PW_DIR to a folder with node_modules/playwright installed.');
export const { chromium } = createRequire(`${PW_DIR}/`)('playwright');

mkdirSync(OUT, { recursive: true });
const LOG = path.join(OUT, 'findings.log');

/** One line per observation, so a run leaves a readable record next to the screenshots. */
export function note(flow, msg) {
  const line = `[${flow}] ${msg}`;
  console.log(line);
  appendFileSync(LOG, line + '\n');
}

export async function api(p, { token, method = 'GET', body, expect } = {}) {
  const res = await fetch(new URL(p, API), {
    method,
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (expect ? res.status !== expect : !res.ok) {
    throw new Error(`${method} ${p} -> ${res.status} ${text.slice(0, 300)}`);
  }
  return text ? JSON.parse(text) : null;
}

/** SQL against the local Postgres container (used to move time forward). */
export function sql(statement) {
  return execFileSync(
    'docker',
    ['exec', PG_CONTAINER, 'psql', '-U', 'outpost', '-d', 'outpost', '-tAc', statement],
    { encoding: 'utf8' },
  ).trim();
}

/** Creates (or finds) a person through the API, like the screenshots seed script does. */
export async function person(name, handle, dob = '1990-04-12') {
  handle = `${handle}_${RUN}`;
  const email = `${handle}@example.com`;
  const { idToken } = await api('/local-auth/token', { method: 'POST', body: { email } });
  await api('/v1/me', { token: idToken });
  await api('/v1/onboarding/date-of-birth', {
    method: 'POST',
    token: idToken,
    body: { dateOfBirth: dob },
  }).catch(() => {});
  await api('/v1/me/profile', {
    method: 'PUT',
    token: idToken,
    body: { displayName: name, username: handle.replace(/[^a-z0-9_]/g, '_') },
  }).catch(() => {});
  return { name, handle, email, token: idToken };
}

/** Sign in through the web app's local sign-in page. */
export async function signIn(page, email) {
  await page.goto(`${APP}/auth/local`);
  await page.getByRole('textbox').first().fill(email);
  await page.getByRole('button').first().click();
  await page.waitForURL((u) => !u.pathname.startsWith('/auth/local'), { timeout: 20000 });
}

/** A browser context per viewport, with console and network errors recorded. */
export async function openContext(browser, viewport, tag) {
  const context = await browser.newContext({ viewport });
  const problems = [];
  context.on('page', (page) => {
    page.on('console', (m) => {
      if (m.type() === 'error') problems.push(`console.error ${tag}: ${m.text().slice(0, 300)}`);
    });
    page.on('pageerror', (e) => problems.push(`pageerror ${tag}: ${e.message.slice(0, 300)}`));
    page.on('response', (r) => {
      if (r.status() >= 400) {
        const u = new URL(r.url());
        problems.push(`HTTP ${r.status()} ${r.request().method()} ${u.pathname} (${tag})`);
      }
    });
  });
  return { context, problems };
}

let shotNo = readdirSync(OUT).filter((f) => f.endsWith('.png')).length;
export async function shot(page, label) {
  shotNo += 1;
  const file = path.join(OUT, `${String(shotNo).padStart(3, '0')}-${label}.png`);
  await page.screenshot({ path: file, fullPage: true });
  return file;
}

/** Visible text of the page body, for checking copy and amounts. */
export async function bodyText(page) {
  return (await page.locator('body').innerText()).replace(/\s+\n/g, '\n');
}

/** Waits for the scheduled-job poller (every 2 s) to run everything due, then lets webhooks land. */
export async function settle(ms = 6000) {
  await new Promise((r) => setTimeout(r, ms));
}
