import { AUTOTOOL_MARK } from 'autotool-plugin';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runAutotoolCli } from './run-autotool-cli.function.js';

describe('runAutotoolCli', () => {
	let tempDir: string;

	beforeEach(async () => {
		tempDir = await mkdtemp(join(tmpdir(), 'autotool-cli-'));
	});

	afterEach(async () => {
		await rm(tempDir, { recursive: true, force: true });
	});

	it('returns exit code 0 for --listPlugins and valid workspaces', async () => {
		await writeFile(join(tempDir, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n');
		await writeFile(join(tempDir, 'pnpm-workspace.yaml'), 'packages: []\n');
		await writeFile(
			join(tempDir, 'package.json'),
			JSON.stringify({
				name: 'cli-ws',
				private: true,
				keywords: [AUTOTOOL_MARK],
				packageManager: 'pnpm@12.15.0',
			}),
		);

		const listCode = await runAutotoolCli([
			'--cwd',
			tempDir,
			'--listPlugins',
			'--logLevel',
			'fatal',
		]);
		expect(listCode).toBe(0);

		const runCode = await runAutotoolCli(['--cwd', tempDir, '--dry', '--logLevel', 'fatal']);
		expect(runCode).toBe(0);
	});

	it('returns non-zero exit code 1 when validation or execution fails', async () => {
		await writeFile(join(tempDir, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n');
		await writeFile(join(tempDir, 'pnpm-workspace.yaml'), 'packages: []\n');
		await writeFile(
			join(tempDir, 'package.json'),
			JSON.stringify({
				name: 'cli-fail-ws',
				private: true,
				keywords: [AUTOTOOL_MARK],
				packageManager: 'pnpm@12.15.0',
			}),
		);

		const badPluginDir = join(tempDir, 'node_modules', 'autotool-plugin-bad');
		await mkdir(badPluginDir, { recursive: true });
		await writeFile(
			join(badPluginDir, 'package.json'),
			JSON.stringify({ name: 'autotool-plugin-bad', type: 'module', main: './index.js' }),
		);
		await writeFile(
			join(badPluginDir, 'index.js'),
			`export default {
				name: 'autotool-plugin-bad',
				elements: [{ executor: 'missingExecutor', targetFile: 'a.txt' }],
			};\n`,
		);

		const exitCode = await runAutotoolCli(['--cwd', tempDir, '--logLevel', 'fatal']);
		expect(exitCode).toBe(1);
	});
});
