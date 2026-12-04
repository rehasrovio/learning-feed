import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assembleOutput, outputPathsFor } from './assemble.js';
import { buildPlan, vercelEnvironmentOf, webApiBaseUrlFor, type BuildStep } from './build-plan.js';

/**
 * Entry point of the Vercel build (`npm run vercel-build`, the project's build command in
 * vercel.json): builds the web app and the API function for this deployment, then writes
 * `.vercel/output`. Exits non-zero on any failure, which fails the deployment, so a broken
 * build never replaces the live one.
 */

/** This file is `tools/vercel-output/dist/main.js`; the workspace is three levels up. */
const workspaceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

function log(event: string, fields: Readonly<Record<string, string>> = {}): void {
  process.stdout.write(`${JSON.stringify({ event, ...fields })}\n`);
}

function run(step: BuildStep): Promise<void> {
  log('vercel_output.step', { step: step.description });
  return new Promise((resolve, reject) => {
    const child = spawn(step.command, step.args, {
      cwd: workspaceRoot,
      stdio: 'inherit',
      env: { ...process.env, ...step.environment },
    });
    child.on('error', reject);
    child.on('exit', (code, signal) => {
      if (code === 0) resolve();
      else {
        const reason = signal === null ? `exit code ${String(code)}` : `signal ${signal}`;
        reject(new Error(`${step.description} failed (${reason}).`));
      }
    });
  });
}

async function main(): Promise<void> {
  const environment = vercelEnvironmentOf(process.env);
  log('vercel_output.started', {
    environment,
    webData: webApiBaseUrlFor(environment) === '' ? 'fixtures' : 'api',
  });
  for (const step of buildPlan(environment)) {
    await run(step);
  }
  await assembleOutput(outputPathsFor(workspaceRoot));
  log('vercel_output.finished', { output: '.vercel/output' });
}

try {
  await main();
} catch (error: unknown) {
  log('vercel_output.failed', { message: error instanceof Error ? error.message : String(error) });
  process.exitCode = 1;
}
