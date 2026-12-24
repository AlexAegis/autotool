import { createMockLogger } from '@alexaegis/logging/mocks';
import type { WorkspacePackage } from '@alexaegis/workspace-tools';
import type {
	AppliedElement,
	AutotoolElementApplyOptions,
	AutotoolElementPackageJson,
	ElementTarget,
	PackageManager,
} from 'autotool-plugin';
import { lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { autotoolElementJsonExecutor } from './package-json-element-executor.js';

describe('autotoolElementJsonExecutor (real filesystem tombstones and symlink safety)', () => {
	let tempDir: string;
	const packageManager: PackageManager = {
		name: 'pnpm',
		installCommand: 'pnpm install',
	};

	beforeEach(async () => {
		tempDir = await mkdtemp(join(tmpdir(), 'autotool-pkgjson-fs-'));
	});

	afterEach(async () => {
		await rm(tempDir, { recursive: true, force: true });
	});

	const makeContext = (rootDir: string, targetFileName = 'package.json') => {
		const { logger } = createMockLogger(vi);
		const rootPackage: WorkspacePackage = {
			workspacePackagePatterns: ['packages/*'],
			packageJson: { name: 'ws-root' },
			packageJsonPath: join(rootDir, 'package.json'),
			packageKind: 'root',
			packagePath: rootDir,
			packagePathFromRootPackage: '.',
		};
		const pkgDir = join(rootDir, 'packages', 'app');
		const targetPackage: WorkspacePackage = {
			packageJson: {
				name: 'app',
				scripts: {
					build: 'vite build',
					'build-but-legacy': 'old-cmd',
				},
				dependencies: {
					foo: '^1.0.0',
					keep: '^2.0.0',
				},
			},
			packageJsonPath: join(pkgDir, 'package.json'),
			packageKind: 'regular',
			packagePath: pkgDir,
			packagePathFromRootPackage: 'packages/app',
		};
		const target: ElementTarget = {
			targetPackage,
			rootPackage,
			allWorkspacePackages: [rootPackage, targetPackage],
			packageManager,
			targetFilePackageRelative: targetFileName,
			targetFilePath: join('packages', 'app', targetFileName),
			targetFilePathAbsolute: join(pkgDir, targetFileName),
		};
		const options: AutotoolElementApplyOptions = {
			cwd: rootDir,
			dry: false,
			force: false,
			logger,
		};
		return { pkgDir, target, options };
	};

	it('deletes keys set to undefined during direct execution against an existing package.json', async () => {
		const { pkgDir, target, options } = makeContext(tempDir);
		await mkdir(pkgDir, { recursive: true });
		await writeFile(
			target.targetFilePathAbsolute,
			JSON.stringify(target.targetPackage.packageJson, undefined, 2),
		);

		const element: AppliedElement<AutotoolElementPackageJson> = {
			executor: 'packageJson',
			data: {
				scripts: {
					build: 'vite build ${packageName}',
					'build-but-legacy': undefined,
				},
				dependencies: {
					foo: undefined,
					added: '^3.0.0',
				},
			},
		};

		await autotoolElementJsonExecutor.execute(element, target, options);

		const written = JSON.parse(await readFile(target.targetFilePathAbsolute, 'utf8')) as {
			scripts: Record<string, string>;
			dependencies: Record<string, string>;
		};
		expect(written.scripts).toEqual({ build: 'vite build app' });
		expect(Object.hasOwn(written.scripts, 'build-but-legacy')).toBe(false);
		expect(written.dependencies).toEqual({ keep: '^2.0.0', added: '^3.0.0' });
		expect(Object.hasOwn(written.dependencies, 'foo')).toBe(false);
	});

	it('deletes keys set to undefined after multi-pass consolidate() execution', async () => {
		const { pkgDir, target, options } = makeContext(tempDir);
		await mkdir(pkgDir, { recursive: true });
		await writeFile(
			target.targetFilePathAbsolute,
			JSON.stringify(target.targetPackage.packageJson, undefined, 2),
		);

		const pass1: AppliedElement<AutotoolElementPackageJson> = {
			executor: 'packageJson',
			consolidationPass: 1,
			data: {
				scripts: { 'build-but-legacy': 'still-old', lint: 'eslint .' },
				dependencies: { foo: '^1.5.0' },
			},
		};
		const pass2: AppliedElement<AutotoolElementPackageJson> = {
			executor: 'packageJson',
			consolidationPass: 2,
			data: {
				scripts: { 'build-but-legacy': undefined },
				dependencies: { foo: undefined },
			},
		};

		const consolidated = autotoolElementJsonExecutor.consolidate?.([pass1, pass2]);
		expect(consolidated).toBeDefined();
		if (!consolidated || Array.isArray(consolidated)) {
			throw new Error('Expected single consolidated element');
		}

		await autotoolElementJsonExecutor.execute(consolidated, target, options);

		const written = JSON.parse(await readFile(target.targetFilePathAbsolute, 'utf8')) as {
			scripts: Record<string, string>;
			dependencies: Record<string, string>;
		};
		expect(written.scripts).toEqual({ build: 'vite build', lint: 'eslint .' });
		expect(Object.hasOwn(written.scripts, 'build-but-legacy')).toBe(false);
		expect(written.dependencies).toEqual({ keep: '^2.0.0' });
		expect(Object.hasOwn(written.dependencies, 'foo')).toBe(false);
	});

	it('keeps the order of files with a negated entry while it sorts the other arrays', async () => {
		const { pkgDir, target, options } = makeContext(tempDir);
		const files = ['src', 'dist', '!src/**/*.spec.ts'];
		await mkdir(pkgDir, { recursive: true });
		await writeFile(
			target.targetFilePathAbsolute,
			JSON.stringify({ name: 'app', files, keywords: ['b', 'a'] }),
		);

		await autotoolElementJsonExecutor.execute(
			{ executor: 'packageJson', data: { type: 'module' } },
			target,
			options,
		);

		const written = JSON.parse(await readFile(target.targetFilePathAbsolute, 'utf8')) as {
			files: string[];
			keywords: string[];
		};
		expect(written.files).toEqual(files);
		expect(written.keywords).toEqual(['a', 'b']);
	});

	it('replaces a symlinked JSON target with a regular file without mutating the external target', async () => {
		const { pkgDir, target, options } = makeContext(tempDir, 'custom.json');
		await mkdir(pkgDir, { recursive: true });

		const outsidePath = join(tempDir, 'outside.json');
		const originalOutside = JSON.stringify({ name: 'outside', untouched: true }, undefined, 2);
		await writeFile(outsidePath, originalOutside);
		await symlink(outsidePath, target.targetFilePathAbsolute);

		await autotoolElementJsonExecutor.execute(
			{
				executor: 'packageJson',
				data: {
					description: 'updated in package',
				},
			},
			target,
			options,
		);

		const targetStats = await lstat(target.targetFilePathAbsolute);
		expect(targetStats.isSymbolicLink()).toBe(false);
		expect(targetStats.isFile()).toBe(true);
		const written = JSON.parse(await readFile(target.targetFilePathAbsolute, 'utf8')) as Record<
			string,
			unknown
		>;
		expect(written['description']).toBe('updated in package');
		expect(await readFile(outsidePath, 'utf8')).toBe(originalOutside);
	});
});
