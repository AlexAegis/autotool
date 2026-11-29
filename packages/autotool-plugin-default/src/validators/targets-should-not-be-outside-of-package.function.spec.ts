import { createMockLogger } from '@alexaegis/logging/mocks';
import type {
	AutotoolElementFileRemove,
	ExecutorMap,
	NormalizedAutotoolPluginOptions,
	PackageManager,
	PackageResolvedElement,
	WorkspacePackage,
} from 'autotool-plugin';
import { mkdir, mkdtemp, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { validateTargetsAreNotOutsideOfPackage } from './targets-should-not-be-outside-of-package.function.js';

describe('validateTargetsAreNotOutsideOfPackage', () => {
	const rootWorkspacePackage: WorkspacePackage = {
		workspacePackagePatterns: [],
		packageJson: {},
		packageJsonPath: '/project/package.json',
		packageKind: 'root',
		packagePath: '/project',
		packagePathFromRootPackage: '.',
	};

	const dummyElement: PackageResolvedElement = {
		element: { executor: 'fileRemove' } as AutotoolElementFileRemove,
		sourcePlugin: { name: 'a' },
		workspacePackage: rootWorkspacePackage,
	};

	const executorMap: ExecutorMap = new Map();
	const { logger } = createMockLogger(vi);

	const packageManager: PackageManager = {
		name: 'pnpm',
		installCommand: 'pnpm i',
	};

	const options: NormalizedAutotoolPluginOptions = {
		cwd: '/projects',
		dry: false,
		force: false,
		rootWorkspacePackage,
		logger,
		allWorkspacePackages: [rootWorkspacePackage],
		packageManager,
	};

	it('should not have a problem with paths pointing inwards', async () => {
		const result = await validateTargetsAreNotOutsideOfPackage(
			{
				targetedElementsByFile: {
					foo: [dummyElement],
				},
				untargetedElements: [],
				workspacePackage: rootWorkspacePackage,
				allWorkspacePackages: [rootWorkspacePackage],
				packageManager,
			},
			executorMap,
			options,
		);

		expect(result).toHaveLength(0);
	});

	it('should report an error if the path points outside the target', async () => {
		const result = await validateTargetsAreNotOutsideOfPackage(
			{
				targetedElementsByFile: {
					'../foo': [dummyElement],
				},
				untargetedElements: [],
				workspacePackage: rootWorkspacePackage,
				allWorkspacePackages: [rootWorkspacePackage],
				packageManager,
			},
			executorMap,
			options,
		);

		expect(result).toHaveLength(1);
	});

	it('should report an error if the path points outside the target but not immediately', async () => {
		const result = await validateTargetsAreNotOutsideOfPackage(
			{
				targetedElementsByFile: {
					'fool/../../foo': [dummyElement],
				},
				untargetedElements: [],
				workspacePackage: rootWorkspacePackage,
				allWorkspacePackages: [rootWorkspacePackage],
				packageManager,
			},
			executorMap,
			options,
		);

		expect(result).toHaveLength(1);
	});

	it('should allow valid filenames beginning with double dots like ..foo', async () => {
		const result = await validateTargetsAreNotOutsideOfPackage(
			{
				targetedElementsByFile: {
					'..foo': [dummyElement],
					'nested/..bar': [dummyElement],
				},
				untargetedElements: [],
				workspacePackage: rootWorkspacePackage,
				allWorkspacePackages: [rootWorkspacePackage],
				packageManager,
			},
			executorMap,
			options,
		);

		expect(result).toHaveLength(0);
	});

	it('should reject absolute target paths', async () => {
		const result = await validateTargetsAreNotOutsideOfPackage(
			{
				targetedElementsByFile: {
					'/abs/path': [dummyElement],
					'C:\\abs\\path': [dummyElement],
				},
				untargetedElements: [],
				workspacePackage: rootWorkspacePackage,
				allWorkspacePackages: [rootWorkspacePackage],
				packageManager,
			},
			executorMap,
			options,
		);

		expect(result).toHaveLength(2);
		expect(result.every((error) => error.code === 'ETARGETISOUTSIDE')).toBe(true);
	});

	it('should reject targets whose existing parent directory symlink escapes the package root', async () => {
		const tempRoot = await mkdtemp(join(tmpdir(), 'autotool-val-outside-'));
		try {
			const pkgDir = join(tempRoot, 'pkg');
			const outsideDir = join(tempRoot, 'outside');
			await mkdir(pkgDir, { recursive: true });
			await mkdir(outsideDir, { recursive: true });
			await symlink(outsideDir, join(pkgDir, 'escape-dir'));

			const realPkg: WorkspacePackage = {
				workspacePackagePatterns: [],
				packageJson: {},
				packageJsonPath: join(pkgDir, 'package.json'),
				packageKind: 'root',
				packagePath: pkgDir,
				packagePathFromRootPackage: '.',
			};

			const result = await validateTargetsAreNotOutsideOfPackage(
				{
					targetedElementsByFile: {
						'escape-dir/nested/file.txt': [dummyElement],
					},
					untargetedElements: [],
					workspacePackage: realPkg,
					allWorkspacePackages: [realPkg],
					packageManager,
				},
				executorMap,
				{ ...options, rootWorkspacePackage: realPkg, allWorkspacePackages: [realPkg] },
			);

			expect(result).toHaveLength(1);
			expect(result[0]?.code).toBe('ETARGETISOUTSIDE');
		} finally {
			await rm(tempRoot, { recursive: true, force: true });
		}
	});

	it('should reject dot and empty targets even when packagePath does not exist', async () => {
		const result = await validateTargetsAreNotOutsideOfPackage(
			{
				targetedElementsByFile: {
					'.': [dummyElement],
					'': [dummyElement],
				},
				untargetedElements: [],
				workspacePackage: rootWorkspacePackage,
				allWorkspacePackages: [rootWorkspacePackage],
				packageManager,
			},
			executorMap,
			options,
		);

		expect(result).toHaveLength(2);
		expect(result.every((error) => error.code === 'ETARGETISOUTSIDE')).toBe(true);
	});

	it('should fail closed on dangling parent symlinks and symlink loops', async () => {
		const tempRoot = await mkdtemp(join(tmpdir(), 'autotool-val-symlink-'));
		try {
			const pkgDir = join(tempRoot, 'pkg');
			await mkdir(pkgDir, { recursive: true });
			await symlink(join(tempRoot, 'outside', 'missing'), join(pkgDir, 'escape'));
			await symlink('loop', join(pkgDir, 'loop'));

			const realPkg: WorkspacePackage = {
				workspacePackagePatterns: [],
				packageJson: {},
				packageJsonPath: join(pkgDir, 'package.json'),
				packageKind: 'root',
				packagePath: pkgDir,
				packagePathFromRootPackage: '.',
			};

			const result = await validateTargetsAreNotOutsideOfPackage(
				{
					targetedElementsByFile: {
						'escape/sub/file.txt': [dummyElement],
						'loop/file.txt': [dummyElement],
					},
					untargetedElements: [],
					workspacePackage: realPkg,
					allWorkspacePackages: [realPkg],
					packageManager,
				},
				executorMap,
				{ ...options, rootWorkspacePackage: realPkg, allWorkspacePackages: [realPkg] },
			);

			expect(result).toHaveLength(2);
			expect(result.every((error) => error.code === 'ETARGETISOUTSIDE')).toBe(true);
		} finally {
			await rm(tempRoot, { recursive: true, force: true });
		}
	});

	it('should fail closed when packagePath itself is a dangling symlink', async () => {
		const tempRoot = await mkdtemp(join(tmpdir(), 'autotool-val-dangling-pkg-'));
		try {
			const danglingPkgPath = join(tempRoot, 'pkg-link');
			await symlink(join(tempRoot, 'nonexistent-root'), danglingPkgPath);

			const danglingPkg: WorkspacePackage = {
				workspacePackagePatterns: [],
				packageJson: {},
				packageJsonPath: join(danglingPkgPath, 'package.json'),
				packageKind: 'root',
				packagePath: danglingPkgPath,
				packagePathFromRootPackage: '.',
			};

			const result = await validateTargetsAreNotOutsideOfPackage(
				{
					targetedElementsByFile: {
						'foo.txt': [dummyElement],
					},
					untargetedElements: [],
					workspacePackage: danglingPkg,
					allWorkspacePackages: [danglingPkg],
					packageManager,
				},
				executorMap,
				{
					...options,
					rootWorkspacePackage: danglingPkg,
					allWorkspacePackages: [danglingPkg],
				},
			);

			expect(result).toHaveLength(1);
			expect(result[0]?.code).toBe('ETARGETISOUTSIDE');
		} finally {
			await rm(tempRoot, { recursive: true, force: true });
		}
	});
});
