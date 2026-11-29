import { createMockLogger } from '@alexaegis/logging/mocks';
import type {
	AutotoolElementFileRemove,
	ExecutorMap,
	NormalizedAutotoolPluginOptions,
	PackageManager,
	PackageResolvedElement,
	WorkspacePackage,
} from 'autotool-plugin';
import { describe, expect, it, vi } from 'vitest';
import { validateRootElementNotModifyingPackages } from './root-element-should-not-target-inner-package.validator.js';

describe('validateRootElementNotModifyingPackages', () => {
	const rootWorkspacePackage: WorkspacePackage = {
		workspacePackagePatterns: ['packages/*', 'packages/**/'],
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

	const dummyUnknownOrigin: PackageResolvedElement = {
		element: { executor: 'fileRemove' } as AutotoolElementFileRemove,
		sourcePlugin: undefined,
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
		const result = await validateRootElementNotModifyingPackages(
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

	it('should report an error if the path points deep inside a package', async () => {
		const result = await validateRootElementNotModifyingPackages(
			{
				targetedElementsByFile: {
					'packages/foo/deep/target': [dummyElement, dummyUnknownOrigin],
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
	});

	it('should not report an error if the path does not point inside a package', async () => {
		const result = await validateRootElementNotModifyingPackages(
			{
				targetedElementsByFile: {
					'somewhere/else/file': [dummyElement],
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

	it('should reject dotfiles and ./ prefixed targets inside inner packages', async () => {
		const innerPackage: WorkspacePackage = {
			packageJson: { name: 'pkg-a' },
			packageJsonPath: '/project/packages/a/package.json',
			packageKind: 'regular',
			packagePath: '/project/packages/a',
			packagePathFromRootPackage: 'packages/a',
		};

		const result = await validateRootElementNotModifyingPackages(
			{
				targetedElementsByFile: {
					'packages/a/.eslintrc': [dummyElement],
					'./packages/a/file': [dummyElement],
				},
				untargetedElements: [],
				workspacePackage: rootWorkspacePackage,
				allWorkspacePackages: [rootWorkspacePackage, innerPackage],
				packageManager,
			},
			executorMap,
			{ ...options, allWorkspacePackages: [rootWorkspacePackage, innerPackage] },
		);

		expect(result).toHaveLength(2);
		expect(result[0]?.message).toBe('A workspace level element tries to modify a sub-package!');
	});

	it('should honor negation workspace patterns for both root files and negated subdirectories', async () => {
		const rootWithNegation: WorkspacePackage = {
			...rootWorkspacePackage,
			workspacePackagePatterns: ['packages/*', '!packages/docs'],
		};

		const result = await validateRootElementNotModifyingPackages(
			{
				targetedElementsByFile: {
					'root-file.txt': [dummyElement],
					'packages/docs/readme.md': [dummyElement],
					'packages/a/.eslintrc': [dummyElement],
				},
				untargetedElements: [],
				workspacePackage: rootWithNegation,
				allWorkspacePackages: [rootWithNegation],
				packageManager,
			},
			executorMap,
			options,
		);

		expect(result).toHaveLength(1);
		expect(result[0]?.targetFile).toBe('packages/a/.eslintrc');
	});
});
