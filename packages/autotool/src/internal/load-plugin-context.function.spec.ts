import { createMockLogger } from '@alexaegis/logging/mocks';
import type {
	PackageJson,
	RootWorkspacePackage,
	WorkspacePackage,
} from '@alexaegis/workspace-tools';
import { normalizeAutotoolOptions } from 'autotool-plugin';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadContext } from './load-plugin-context.function.js';

describe('loadContext', () => {
	let tempDir: string;
	const { mockLogger, logger } = createMockLogger(vi);

	const makeRootPackage = (cwd: string): RootWorkspacePackage => ({
		packageKind: 'root',
		workspacePackagePatterns: [],
		packagePath: cwd,
		packageJsonPath: join(cwd, 'package.json'),
		packagePathFromRootPackage: '.',
		packageJson: {
			name: 'temp-ws',
			packageManager: 'pnpm@12.15.0' as NonNullable<PackageJson['packageManager']>,
		},
	});

	beforeEach(async () => {
		mockLogger.getSubLogger.mockImplementation(() => logger);
		tempDir = await mkdtemp(join(tmpdir(), 'autotool-context-'));
	});

	afterEach(async () => {
		vi.clearAllMocks();
		await rm(tempDir, { recursive: true, force: true });
	});

	it('throws when no root workspace package is provided', async () => {
		const regularPkg: WorkspacePackage = {
			packageKind: 'regular',
			packagePath: tempDir,
			packageJsonPath: join(tempDir, 'package.json'),
			packagePathFromRootPackage: 'packages/a',
			packageJson: { name: 'a' },
		};

		await expect(
			loadContext([regularPkg], normalizeAutotoolOptions({ cwd: tempDir, logger })),
		).rejects.toThrow('Not in a workspace!');
	});

	it('excludes disabled plugin validators and executors before building context', async () => {
		const disabledDir = join(tempDir, 'node_modules', 'autotool-plugin-disabled-val');
		const enabledDir = join(tempDir, 'node_modules', 'autotool-plugin-enabled-val');
		await mkdir(disabledDir, { recursive: true });
		await mkdir(enabledDir, { recursive: true });

		await writeFile(
			join(disabledDir, 'package.json'),
			JSON.stringify({
				name: 'autotool-plugin-disabled-val',
				type: 'module',
				main: './index.js',
			}),
		);
		await writeFile(
			join(disabledDir, 'index.js'),
			`export default {
				name: 'autotool-plugin-disabled-val',
				elements: [],
				executors: { disabledExec: { type: 'disabledExec', execute: () => {} } },
				validators: [() => [{ code: 'EDISABLED', message: 'should not run', targetFile: 'x', sourceElements: [], sourcePlugins: [] }]]
			};\n`,
		);

		await writeFile(
			join(enabledDir, 'package.json'),
			JSON.stringify({
				name: 'autotool-plugin-enabled-val',
				type: 'module',
				main: './index.js',
			}),
		);
		await writeFile(
			join(enabledDir, 'index.js'),
			`const sharedValidator = () => [];
			export default [
				{ name: 'autotool-plugin-enabled-val', elements: [], validators: [sharedValidator] },
				{ name: 'autotool-plugin-enabled-val-extra', elements: [], validators: [sharedValidator] },
			];\n`,
		);

		const context = await loadContext(
			[makeRootPackage(tempDir)],
			normalizeAutotoolOptions({
				cwd: tempDir,
				logger,
				disabledPlugins: ['autotool-plugin-disabled-val'],
			}),
		);

		expect(context.plugins.map((plugin) => plugin.name)).toEqual([
			'autotool-plugin-default',
			'autotool-plugin-enabled-val',
			'autotool-plugin-enabled-val-extra',
		]);
		expect(context.executorMap.has('disabledExec')).toBe(false);
		expect(context.validators).toHaveLength(4);
		expect(mockLogger.warn).not.toHaveBeenCalled();
	});

	it('filters validators by enabledPlugins as well', async () => {
		const pluginADir = join(tempDir, 'node_modules', 'autotool-plugin-only-a');
		const pluginBDir = join(tempDir, 'node_modules', 'autotool-plugin-only-b');
		await mkdir(pluginADir, { recursive: true });
		await mkdir(pluginBDir, { recursive: true });

		for (const [dir, name] of [
			[pluginADir, 'autotool-plugin-only-a'],
			[pluginBDir, 'autotool-plugin-only-b'],
		] as const) {
			await writeFile(
				join(dir, 'package.json'),
				JSON.stringify({ name, type: 'module', main: './index.js' }),
			);
			await writeFile(
				join(dir, 'index.js'),
				`export default { name: '${name}', elements: [], validators: [() => []] };\n`,
			);
		}

		const context = await loadContext(
			[makeRootPackage(tempDir)],
			normalizeAutotoolOptions({
				cwd: tempDir,
				logger,
				enabledPlugins: ['autotool-plugin-only-a'],
			}),
		);

		expect(context.plugins.map((plugin) => plugin.name)).toEqual([
			'autotool-plugin-default',
			'autotool-plugin-only-a',
		]);
		expect(context.validators).toHaveLength(4);
	});
});
