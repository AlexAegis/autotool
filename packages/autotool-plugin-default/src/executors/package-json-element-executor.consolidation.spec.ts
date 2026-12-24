import { createMockLogger } from '@alexaegis/logging/mocks';
import type { PackageJson, WorkspacePackage } from '@alexaegis/workspace-tools';
import type {
	AppliedElement,
	AutotoolElementApplyOptions,
	AutotoolElementPackageJson,
	ElementTarget,
	PackageManager,
} from 'autotool-plugin';
import { lstat, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { autotoolElementJsonExecutor } from './package-json-element-executor.js';

const writeJsonMock = vi.hoisted(() => vi.fn());
const readJsonMock = vi.hoisted(() => vi.fn<(_: string) => PackageJson>());
const createNormalizerMock = vi.hoisted(() =>
	vi.fn().mockResolvedValue((pref?: unknown) => pref as string[] | undefined),
);

vi.mock('@alexaegis/fs', () => {
	return {
		writeJson: writeJsonMock,
		readJson: readJsonMock,
	};
});

vi.mock('@alexaegis/workspace-tools/sort', () => {
	return {
		createJsonSortingPreferenceNormalizer: createNormalizerMock,
	};
});

describe('autotoolElementJsonExecutor (consolidation, workspace ranges, and caching)', () => {
	const { logger } = createMockLogger(vi);
	const packageManager: PackageManager = {
		name: 'pnpm',
		installCommand: 'pnpm install',
	};

	const rootPackage: WorkspacePackage = {
		workspacePackagePatterns: ['packages/*'],
		packageJson: { name: 'workspace' },
		packageJsonPath: '/project/package.json',
		packageKind: 'root',
		packagePath: '/project',
		packagePathFromRootPackage: '.',
	};

	const localLib: WorkspacePackage = {
		packageJson: { name: 'local-lib', version: '1.0.0' },
		packageJsonPath: '/project/packages/local-lib/package.json',
		packageKind: 'regular',
		packagePath: '/project/packages/local-lib',
		packagePathFromRootPackage: 'packages/local-lib',
	};

	const consumerPkg: WorkspacePackage = {
		packageJson: { name: 'consumer' },
		packageJsonPath: '/project/packages/consumer/package.json',
		packageKind: 'regular',
		packagePath: '/project/packages/consumer',
		packagePathFromRootPackage: 'packages/consumer',
	};

	const defaultOptions: AutotoolElementApplyOptions = {
		cwd: '/project',
		dry: false,
		force: false,
		logger,
	};

	afterEach(() => {
		vi.clearAllMocks();
	});

	it('merges same-pass dependency versions with mergeDependencies instead of downgrading', () => {
		const elementHigh: AppliedElement<AutotoolElementPackageJson> = {
			executor: 'packageJson',
			data: {
				devDependencies: {
					vitest: '^2.0.0',
				},
			},
		};
		const elementLow: AppliedElement<AutotoolElementPackageJson> = {
			executor: 'packageJson',
			data: {
				devDependencies: {
					vitest: '^1.0.0',
					eslint: '^9.0.0',
				},
			},
		};

		const consolidated = autotoolElementJsonExecutor.consolidate?.([elementHigh, elementLow]);
		expect(consolidated).toEqual({
			executor: 'packageJson',
			data: {
				devDependencies: {
					vitest: '^2.0.0',
					eslint: '^9.0.0',
				},
			},
		});
	});

	it('orders fractional consolidation passes numerically without truncation', () => {
		const passHigh: AppliedElement<AutotoolElementPackageJson> = {
			executor: 'packageJson',
			consolidationPass: 0.7,
			data: {
				scripts: { build: 'later' },
			},
		};
		const passLow: AppliedElement<AutotoolElementPackageJson> = {
			executor: 'packageJson',
			consolidationPass: 0.5,
			data: {
				scripts: { build: 'earlier', lint: 'eslint' },
			},
		};

		const consolidated = autotoolElementJsonExecutor.consolidate?.([passHigh, passLow]);
		expect(consolidated).toEqual({
			executor: 'packageJson',
			consolidationPass: 0.5,
			data: {
				scripts: {
					build: 'later',
					lint: 'eslint',
				},
			},
		});
	});

	it('merges templateVariables and sortingPreference across elements in pass order', () => {
		const elementA: AppliedElement<AutotoolElementPackageJson> = {
			executor: 'packageJson',
			consolidationPass: 1,
			templateVariables: { a: '1', shared: 'from-a' },
			sortingPreference: ['name', { key: 'scripts', order: ['build'] }],
			data: { scripts: { a: '${a}' } },
		};
		const elementB: AppliedElement<AutotoolElementPackageJson> = {
			executor: 'packageJson',
			consolidationPass: 2,
			templateVariables: { b: '2', shared: 'from-b' },
			sortingPreference: ['version', { key: 'scripts', order: ['test'] }],
			data: { scripts: { b: '${b}', shared: '${shared}' } },
		};

		const consolidated = autotoolElementJsonExecutor.consolidate?.([elementB, elementA]);
		expect(consolidated).toEqual({
			executor: 'packageJson',
			consolidationPass: 1,
			templateVariables: { a: '1', b: '2', shared: 'from-b' },
			sortingPreference: ['name', { key: 'scripts', order: ['build', 'test'] }, 'version'],
			data: { scripts: { a: '${a}', b: '${b}', shared: '${shared}' } },
		});
	});

	it('upgrades string sortingPreference keys in-place when combined with a detailed entry', () => {
		const elementA: AppliedElement<AutotoolElementPackageJson> = {
			executor: 'packageJson',
			consolidationPass: 1,
			sortingPreference: ['name', 'scripts', 'version'],
			data: { name: 'pkg' },
		};
		const elementB: AppliedElement<AutotoolElementPackageJson> = {
			executor: 'packageJson',
			consolidationPass: 2,
			sortingPreference: [{ key: 'scripts', order: ['build', 'test'] }, 'scripts'],
			data: { version: '1.0.0' },
		};

		const consolidated = autotoolElementJsonExecutor.consolidate?.([elementA, elementB]);
		expect(consolidated).toEqual({
			executor: 'packageJson',
			consolidationPass: 1,
			sortingPreference: ['name', { key: 'scripts', order: ['build', 'test'] }, 'version'],
			data: { name: 'pkg', version: '1.0.0' },
		});
	});

	it('rewrites exact local workspace versions without false-matching substrings like ^11.0.0', async () => {
		const allWorkspacePackages = [rootPackage, localLib, consumerPkg];
		readJsonMock.mockResolvedValueOnce({ name: 'consumer' });

		const target: ElementTarget = {
			targetPackage: consumerPkg,
			rootPackage,
			allWorkspacePackages,
			packageManager,
			targetFilePackageRelative: 'package.json',
			targetFilePath: 'packages/consumer/package.json',
			targetFilePathAbsolute: '/project/packages/consumer/package.json',
		};

		await autotoolElementJsonExecutor.execute(
			{
				executor: 'packageJson',
				data: {
					dependencies: {
						'local-lib': '^11.0.0',
					},
					devDependencies: {
						'local-lib': '^1.0.0',
					},
					optionalDependencies: {
						'local-lib': '^1.0.0-alpha.1',
					},
					peerDependencies: {
						'local-lib': '~1.0.0',
					},
				},
			},
			target,
			defaultOptions,
		);

		expect(writeJsonMock).toHaveBeenCalledWith(
			{
				name: 'consumer',
				dependencies: {
					'local-lib': '^11.0.0',
				},
				devDependencies: {
					'local-lib': 'workspace:^1.0.0',
				},
				optionalDependencies: {
					'local-lib': '^1.0.0-alpha.1',
				},
				peerDependencies: {
					'local-lib': 'workspace:~1.0.0',
				},
			},
			'/project/packages/consumer/package.json',
			{ dry: false },
		);
	});

	it('writes to targetFilePathAbsolute and caches the sorting preference normalizer per run', async () => {
		const sharedRunPackages = [rootPackage, localLib, consumerPkg];
		readJsonMock.mockResolvedValue({ name: 'custom' });

		const customTargetA: ElementTarget = {
			targetPackage: consumerPkg,
			rootPackage,
			allWorkspacePackages: sharedRunPackages,
			packageManager,
			targetFilePackageRelative: 'custom-package.json',
			targetFilePath: 'packages/consumer/custom-package.json',
			targetFilePathAbsolute: '/project/packages/consumer/custom-package.json',
		};

		const customTargetB: ElementTarget = {
			targetPackage: localLib,
			rootPackage,
			allWorkspacePackages: sharedRunPackages,
			packageManager,
			targetFilePackageRelative: 'custom-package.json',
			targetFilePath: 'packages/local-lib/custom-package.json',
			targetFilePathAbsolute: '/project/packages/local-lib/custom-package.json',
		};

		await autotoolElementJsonExecutor.execute(
			{ executor: 'packageJson', data: { private: true } },
			customTargetA,
			defaultOptions,
		);
		await autotoolElementJsonExecutor.execute(
			{ executor: 'packageJson', data: { private: true } },
			customTargetB,
			defaultOptions,
		);

		expect(writeJsonMock).toHaveBeenNthCalledWith(
			1,
			expect.objectContaining({ private: true }),
			'/project/packages/consumer/custom-package.json',
			{ dry: false },
		);
		expect(writeJsonMock).toHaveBeenNthCalledWith(
			2,
			expect.objectContaining({ private: true }),
			'/project/packages/local-lib/custom-package.json',
			{ dry: false },
		);
		expect(createNormalizerMock).toHaveBeenCalledTimes(1);
	});

	it('creates the sorting preference normalizer again after a failed creation in the same run', async () => {
		readJsonMock.mockResolvedValue({ name: 'consumer' });
		createNormalizerMock.mockRejectedValueOnce(new Error('normalizer boom'));
		const element: AppliedElement<AutotoolElementPackageJson> = {
			executor: 'packageJson',
			data: { private: true },
		};
		const target: ElementTarget = {
			targetPackage: consumerPkg,
			rootPackage,
			allWorkspacePackages: [rootPackage, consumerPkg],
			packageManager,
			targetFilePackageRelative: 'package.json',
			targetFilePath: 'packages/consumer/package.json',
			targetFilePathAbsolute: '/project/packages/consumer/package.json',
		};

		await expect(
			autotoolElementJsonExecutor.execute(element, target, defaultOptions),
		).rejects.toThrow('normalizer boom');
		await autotoolElementJsonExecutor.execute(element, target, defaultOptions);

		expect(createNormalizerMock).toHaveBeenCalledTimes(2);
		expect(writeJsonMock).toHaveBeenCalledTimes(1);
	});

	it('preserves same-pass devDependencies: undefined deletion without resurrecting earlier entries', () => {
		const elementWithDeps: AppliedElement<AutotoolElementPackageJson> = {
			executor: 'packageJson',
			data: {
				devDependencies: {
					foo: '^1.0.0',
				},
			},
		};
		const elementWithoutDeps: AppliedElement<AutotoolElementPackageJson> = {
			executor: 'packageJson',
			data: {
				devDependencies: undefined,
			} as unknown as PackageJson,
		};

		const consolidated = autotoolElementJsonExecutor.consolidate?.([
			elementWithDeps,
			elementWithoutDeps,
		]);
		expect(consolidated).toBeDefined();
		expect(Array.isArray(consolidated)).toBe(false);
		const singleConsolidated = consolidated as AppliedElement<AutotoolElementPackageJson>;
		expect(Object.hasOwn(singleConsolidated.data, 'devDependencies')).toBe(true);
		expect(singleConsolidated.data.devDependencies).toBeUndefined();
	});

	it('does not unlink an existing target symlink if sorting fails before writing', async () => {
		const tempRoot = await mkdtemp(join(tmpdir(), 'autotool-pkgjson-sort-err-'));
		try {
			const outsidePath = join(tempRoot, 'outside.json');
			const symlinkPath = join(tempRoot, 'package.json');
			await writeFile(outsidePath, '{"name":"outside"}\n');
			await symlink(outsidePath, symlinkPath);

			readJsonMock.mockResolvedValueOnce({ name: 'outside' });
			createNormalizerMock.mockResolvedValueOnce(() => {
				throw new Error('sort boom');
			});

			const uniqueRunPackages = [rootPackage, consumerPkg];
			await expect(
				autotoolElementJsonExecutor.execute(
					{ executor: 'packageJson', data: { private: true } },
					{
						targetPackage: consumerPkg,
						rootPackage,
						allWorkspacePackages: uniqueRunPackages,
						packageManager,
						targetFilePackageRelative: 'package.json',
						targetFilePath: 'package.json',
						targetFilePathAbsolute: symlinkPath,
					},
					defaultOptions,
				),
			).rejects.toThrow('sort boom');

			const linkStats = await lstat(symlinkPath);
			expect(linkStats.isSymbolicLink()).toBe(true);
			expect(writeJsonMock).not.toHaveBeenCalled();
		} finally {
			await rm(tempRoot, { recursive: true, force: true });
		}
	});
});
