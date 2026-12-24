import { createMockLogger } from '@alexaegis/logging/mocks';
import type { RootWorkspacePackage } from '@alexaegis/workspace-tools';
import { normalizeAutotoolPluginOptions, type PackageManager } from 'autotool-plugin';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	findInstalledPlugins,
	loadInstalledPlugins,
	resolvePluginImportSpecifier,
} from './find-installed-plugins.function.js';

describe('findInstalledPlugins and loadInstalledPlugins', () => {
	let tempDir: string;
	const { mockLogger, logger } = createMockLogger(vi);

	const packageManager: PackageManager = {
		name: 'pnpm',
		installCommand: 'pnpm install',
	};

	const makePluginOptions = (cwd: string) => {
		const rootWorkspacePackage: RootWorkspacePackage = {
			packageKind: 'root',
			workspacePackagePatterns: [],
			packagePath: cwd,
			packageJsonPath: join(cwd, 'package.json'),
			packagePathFromRootPackage: '.',
			packageJson: { name: 'temp-ws' },
		};
		return normalizeAutotoolPluginOptions({
			cwd,
			dry: false,
			force: false,
			logger,
			rootWorkspacePackage,
			allWorkspacePackages: [rootWorkspacePackage],
			packageManager,
		});
	};

	beforeEach(async () => {
		tempDir = await mkdtemp(join(tmpdir(), 'autotool-plugins-'));
	});

	afterEach(async () => {
		vi.clearAllMocks();
		await rm(tempDir, { recursive: true, force: true });
	});

	it('discovers and resolves ESM, CJS, and scoped plugins from options.cwd', async () => {
		const esmDir = join(tempDir, 'node_modules', 'autotool-plugin-esm-only');
		const scopedDir = join(tempDir, 'node_modules', '@scope', 'autotool-plugin-cjs');
		await mkdir(esmDir, { recursive: true });
		await mkdir(scopedDir, { recursive: true });

		await writeFile(
			join(esmDir, 'package.json'),
			JSON.stringify({
				name: 'autotool-plugin-esm-only',
				type: 'module',
				exports: { '.': { import: './entry.mjs' } },
			}),
		);
		await writeFile(
			join(esmDir, 'entry.mjs'),
			"export default () => ({ name: 'autotool-plugin-esm-only', elements: [] });\n",
		);

		await writeFile(
			join(scopedDir, 'package.json'),
			JSON.stringify({
				name: '@scope/autotool-plugin-cjs',
				main: './index.cjs',
			}),
		);
		await writeFile(
			join(scopedDir, 'index.cjs'),
			"module.exports = { name: '@scope/autotool-plugin-cjs', elements: [] };\n",
		);

		const installedPlugins = await findInstalledPlugins({ cwd: tempDir });
		const discovered = installedPlugins.toSorted((a, b) => a.localeCompare(b));
		expect(discovered).toEqual(['@scope/autotool-plugin-cjs', 'autotool-plugin-esm-only']);

		expect(resolvePluginImportSpecifier('autotool-plugin-esm-only', tempDir)).toContain(
			'entry.mjs',
		);

		const loaded = await loadInstalledPlugins(discovered, makePluginOptions(tempDir));
		expect(loaded.map((plugin) => plugin.name)).toEqual([
			'autotool-plugin-default',
			...discovered,
		]);
		expect(mockLogger.error).not.toHaveBeenCalled();
	});

	it('loads autotool-plugin-default only once when present in node_modules', async () => {
		const defaultDir = join(tempDir, 'node_modules', 'autotool-plugin-default');
		await mkdir(defaultDir, { recursive: true });
		await writeFile(
			join(defaultDir, 'package.json'),
			JSON.stringify({ name: 'autotool-plugin-default', type: 'module', main: './index.js' }),
		);
		await writeFile(
			join(defaultDir, 'index.js'),
			"throw new Error('should not dynamically load autotool-plugin-default');\n",
		);

		const discovered = await findInstalledPlugins({ cwd: tempDir });
		expect(discovered).toContain('autotool-plugin-default');

		const loaded = await loadInstalledPlugins(discovered, makePluginOptions(tempDir));
		expect(loaded.filter((plugin) => plugin.name === 'autotool-plugin-default')).toHaveLength(
			1,
		);
		expect(mockLogger.error).not.toHaveBeenCalled();
	});

	it('resolves directory main, array exports, and package key order (node before import)', async () => {
		const dirMainPkg = join(tempDir, 'node_modules', 'autotool-plugin-dir-main');
		const arrayExpPkg = join(tempDir, 'node_modules', 'autotool-plugin-array-exp');
		const nodeFirstPkg = join(tempDir, 'node_modules', 'autotool-plugin-node-first');
		await mkdir(join(dirMainPkg, 'dist'), { recursive: true });
		await mkdir(arrayExpPkg, { recursive: true });
		await mkdir(nodeFirstPkg, { recursive: true });

		await writeFile(
			join(dirMainPkg, 'package.json'),
			JSON.stringify({ name: 'autotool-plugin-dir-main', type: 'module', main: './dist' }),
		);
		await writeFile(
			join(dirMainPkg, 'dist', 'index.js'),
			"export default { name: 'autotool-plugin-dir-main', elements: [] };\n",
		);

		await writeFile(
			join(arrayExpPkg, 'package.json'),
			JSON.stringify({
				name: 'autotool-plugin-array-exp',
				type: 'module',
				exports: [{ browser: './browser.mjs' }, './node.mjs'],
			}),
		);
		await writeFile(
			join(arrayExpPkg, 'node.mjs'),
			"export default { name: 'autotool-plugin-array-exp', elements: [] };\n",
		);

		await writeFile(
			join(nodeFirstPkg, 'package.json'),
			JSON.stringify({
				name: 'autotool-plugin-node-first',
				type: 'module',
				exports: { '.': { node: './node-entry.mjs', import: './generic-esm.mjs' } },
			}),
		);
		await writeFile(
			join(nodeFirstPkg, 'node-entry.mjs'),
			"export default { name: 'autotool-plugin-node-first', elements: [] };\n",
		);
		await writeFile(
			join(nodeFirstPkg, 'generic-esm.mjs'),
			"export default { name: 'wrong-entry', elements: [] };\n",
		);

		expect(resolvePluginImportSpecifier('autotool-plugin-dir-main', tempDir)).toContain(
			'dist/index.js',
		);
		expect(resolvePluginImportSpecifier('autotool-plugin-array-exp', tempDir)).toContain(
			'node.mjs',
		);
		expect(resolvePluginImportSpecifier('autotool-plugin-node-first', tempDir)).toContain(
			'node-entry.mjs',
		);

		const loaded = await loadInstalledPlugins(
			['autotool-plugin-dir-main', 'autotool-plugin-array-exp', 'autotool-plugin-node-first'],
			makePluginOptions(tempDir),
		);
		expect(loaded.map((plugin) => plugin.name)).toEqual([
			'autotool-plugin-default',
			'autotool-plugin-dir-main',
			'autotool-plugin-array-exp',
			'autotool-plugin-node-first',
		]);
	});

	it('rejects subpath-only exports without falling back to main and rejects traversing names', async () => {
		const subpathOnlyPkg = join(tempDir, 'node_modules', 'autotool-plugin-subpath-only');
		await mkdir(subpathOnlyPkg, { recursive: true });
		await writeFile(
			join(subpathOnlyPkg, 'package.json'),
			JSON.stringify({
				name: 'autotool-plugin-subpath-only',
				type: 'module',
				main: './index.js',
				exports: { './sub': './sub.js' },
			}),
		);
		await writeFile(
			join(subpathOnlyPkg, 'index.js'),
			"export default { name: 'should-not-resolve', elements: [] };\n",
		);

		expect(() => resolvePluginImportSpecifier('autotool-plugin-subpath-only', tempDir)).toThrow(
			/does not export a root entry point/,
		);
		expect(() => resolvePluginImportSpecifier('../outside', tempDir)).toThrow(
			/Invalid plugin package name/,
		);
	});

	it('loads executor-only and validator-only plugins', async () => {
		const execOnlyDir = join(tempDir, 'node_modules', 'autotool-plugin-exec-only');
		const valOnlyDir = join(tempDir, 'node_modules', 'autotool-plugin-val-only');
		await mkdir(execOnlyDir, { recursive: true });
		await mkdir(valOnlyDir, { recursive: true });

		await writeFile(
			join(execOnlyDir, 'package.json'),
			JSON.stringify({
				name: 'autotool-plugin-exec-only',
				type: 'module',
				main: './index.js',
			}),
		);
		await writeFile(
			join(execOnlyDir, 'index.js'),
			"export default { name: 'autotool-plugin-exec-only', executors: { customOne: { type: 'customOne', execute: () => {} } } };\n",
		);

		await writeFile(
			join(valOnlyDir, 'package.json'),
			JSON.stringify({
				name: 'autotool-plugin-val-only',
				type: 'module',
				main: './index.js',
			}),
		);
		await writeFile(
			join(valOnlyDir, 'index.js'),
			"export default { name: 'autotool-plugin-val-only', validators: [() => []] };\n",
		);

		const loaded = await loadInstalledPlugins(
			['autotool-plugin-exec-only', 'autotool-plugin-val-only'],
			makePluginOptions(tempDir),
		);
		expect(loaded.map((plugin) => plugin.name)).toEqual([
			'autotool-plugin-default',
			'autotool-plugin-exec-only',
			'autotool-plugin-val-only',
		]);
	});

	it('rethrows when a discovered plugin fails to import instead of swallowing the error', async () => {
		const brokenDir = join(tempDir, 'node_modules', 'autotool-plugin-broken');
		await mkdir(brokenDir, { recursive: true });
		await writeFile(
			join(brokenDir, 'package.json'),
			JSON.stringify({ name: 'autotool-plugin-broken', type: 'module', main: './index.js' }),
		);
		await writeFile(join(brokenDir, 'index.js'), "throw new Error('plugin init boom');\n");

		await expect(
			loadInstalledPlugins(['autotool-plugin-broken'], makePluginOptions(tempDir)),
		).rejects.toThrow(/Failed to load plugin "autotool-plugin-broken"/);
		expect(mockLogger.error).toHaveBeenCalled();
	});

	it('rejects main paths escaping pluginDir even when the outside target exists', async () => {
		const escapePkg = join(tempDir, 'node_modules', 'autotool-plugin-escape-main');
		await mkdir(escapePkg, { recursive: true });
		await writeFile(
			join(tempDir, 'node_modules', 'outside.js'),
			"export default { name: 'outside', elements: [] };\n",
		);
		await writeFile(
			join(escapePkg, 'package.json'),
			JSON.stringify({
				name: 'autotool-plugin-escape-main',
				type: 'module',
				main: '../outside.js',
			}),
		);

		expect(() => resolvePluginImportSpecifier('autotool-plugin-escape-main', tempDir)).toThrow(
			/resolves outside/,
		);
	});

	it('rejects exports and main symlinks whose targets lie outside pluginDir', async () => {
		const outsideFile = join(tempDir, 'outside-secret.mjs');
		await writeFile(outsideFile, "export default { name: 'outside', elements: [] };\n");

		const symlinkExportPkg = join(tempDir, 'node_modules', 'autotool-plugin-symlink-export');
		await mkdir(symlinkExportPkg, { recursive: true });
		await symlink(outsideFile, join(symlinkExportPkg, 'entry.mjs'));
		await writeFile(
			join(symlinkExportPkg, 'package.json'),
			JSON.stringify({
				name: 'autotool-plugin-symlink-export',
				type: 'module',
				exports: { '.': './entry.mjs' },
			}),
		);

		const symlinkMainPkg = join(tempDir, 'node_modules', 'autotool-plugin-symlink-main');
		await mkdir(symlinkMainPkg, { recursive: true });
		await symlink(outsideFile, join(symlinkMainPkg, 'index.mjs'));
		await writeFile(
			join(symlinkMainPkg, 'package.json'),
			JSON.stringify({
				name: 'autotool-plugin-symlink-main',
				type: 'module',
				main: './index.mjs',
			}),
		);

		expect(() =>
			resolvePluginImportSpecifier('autotool-plugin-symlink-export', tempDir),
		).toThrow(/resolves outside plugin directory/);
		expect(() => resolvePluginImportSpecifier('autotool-plugin-symlink-main', tempDir)).toThrow(
			/resolves outside plugin directory/,
		);
	});
});
