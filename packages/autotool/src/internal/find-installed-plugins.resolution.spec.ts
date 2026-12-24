import { noopLogger } from '@alexaegis/logging';
import type { RootWorkspacePackage } from '@alexaegis/workspace-tools';
import { normalizeAutotoolPluginOptions, type PackageManager } from 'autotool-plugin';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
	loadInstalledPlugins,
	resolvePluginImportSpecifier,
} from './find-installed-plugins.function.js';

describe('findInstalledPlugins resolution edge cases', () => {
	let tempDir: string;
	const logger = noopLogger;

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
		tempDir = await mkdtemp(join(tmpdir(), 'autotool-plugin-res-'));
	});

	afterEach(async () => {
		await rm(tempDir, { recursive: true, force: true });
	});

	it('resolves extensionless main before root index.js decoy', async () => {
		const pluginDir = join(tempDir, 'node_modules', 'autotool-plugin-extless');
		await mkdir(join(pluginDir, 'dist'), { recursive: true });
		await writeFile(
			join(pluginDir, 'package.json'),
			JSON.stringify({
				name: 'autotool-plugin-extless',
				type: 'module',
				main: './dist/index',
			}),
		);
		await writeFile(
			join(pluginDir, 'dist', 'index.js'),
			"export default { name: 'autotool-plugin-extless', elements: [] };\n",
		);
		await writeFile(
			join(pluginDir, 'index.js'),
			"export default { name: 'wrong-decoy', elements: [] };\n",
		);

		const specifier = resolvePluginImportSpecifier('autotool-plugin-extless', tempDir);
		expect(specifier).toContain('dist/index.js');
		expect(specifier).not.toMatch(/autotool-plugin-extless\/index\.js$/);
	});

	it('falls back from missing module field to valid main field', async () => {
		const pluginDir = join(tempDir, 'node_modules', 'autotool-plugin-module-fallback');
		await mkdir(join(pluginDir, 'dist'), { recursive: true });
		await writeFile(
			join(pluginDir, 'package.json'),
			JSON.stringify({
				name: 'autotool-plugin-module-fallback',
				type: 'module',
				module: './dist/missing.mjs',
				main: './dist/valid.js',
			}),
		);
		await writeFile(
			join(pluginDir, 'dist', 'valid.js'),
			"export default { name: 'autotool-plugin-module-fallback', elements: [] };\n",
		);

		expect(resolvePluginImportSpecifier('autotool-plugin-module-fallback', tempDir)).toContain(
			'dist/valid.js',
		);
	});

	it.each(['null', '[null]'])(
		'treats the conditional export target %s as blocked instead of falling through to default',
		async (exportTarget) => {
			const pluginDir = join(tempDir, 'node_modules', 'autotool-plugin-null-export');
			await mkdir(pluginDir, { recursive: true });
			await writeFile(
				join(pluginDir, 'package.json'),
				`{"name":"autotool-plugin-null-export","exports":{".":{"import":${exportTarget},"default":"./index.cjs"}}}`,
			);
			await writeFile(
				join(pluginDir, 'index.cjs'),
				"module.exports = { name: 'blocked-entry', elements: [] };\n",
			);

			expect(() =>
				resolvePluginImportSpecifier('autotool-plugin-null-export', tempDir),
			).toThrow(/does not export a root entry point/);
		},
	);

	it('filters out invalid non-plugin factory entries before reading plugin.name', async () => {
		const pluginDir = join(tempDir, 'node_modules', 'autotool-plugin-mixed-factory');
		await mkdir(pluginDir, { recursive: true });
		await writeFile(
			join(pluginDir, 'package.json'),
			JSON.stringify({
				name: 'autotool-plugin-mixed-factory',
				type: 'module',
				main: './index.js',
			}),
		);
		await writeFile(
			join(pluginDir, 'index.js'),
			'export default () => [null, undefined, {}, { elements: [] }];\n',
		);

		const loaded = await loadInstalledPlugins(
			['autotool-plugin-mixed-factory'],
			makePluginOptions(tempDir),
		);
		expect(loaded.map((plugin) => plugin.name)).toEqual([
			'autotool-plugin-default',
			'autotool-plugin-mixed-factory',
		]);
	});
});
