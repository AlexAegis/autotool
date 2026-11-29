import { createMockLogger } from '@alexaegis/logging/mocks';
import type {
	AutotoolElementFileCopy,
	AutotoolElementFileRemove,
	AutotoolElementFileSymlink,
	AutotoolElementPackageJson,
	ExecutorMap,
	NormalizedAutotoolPluginOptions,
	PackageManager,
	PackageResolvedElement,
	WorkspacePackage,
} from 'autotool-plugin';
import { describe, expect, it, vi } from 'vitest';
import { validateThereAreNoMultipleCopyAndRemoveElementsOnTheSameTarget } from './no-multiple-copy-and-remove-on-the-same-target.function.js';

describe('validateThereAreNoMultipleCopyAndRemoveElementsOnTheSameTarget', () => {
	const rootWorkspacePackage: WorkspacePackage = {
		workspacePackagePatterns: [],
		packageJson: {},
		packageJsonPath: '/project/package.json',
		packageKind: 'root',
		packagePath: '/project',
		packagePathFromRootPackage: '.',
	};

	const elementCopy: PackageResolvedElement = {
		element: {
			executor: 'fileCopy',
			sourceFile: 'foo',
			sourcePluginPackageName: 'foo',
		} as AutotoolElementFileCopy,
		sourcePlugin: { name: 'a' },
		workspacePackage: rootWorkspacePackage,
	};

	const elementRemove: PackageResolvedElement = {
		element: { executor: 'fileRemove' } as AutotoolElementFileRemove,
		sourcePlugin: { name: 'a' },
		workspacePackage: rootWorkspacePackage,
	};

	const elementSymlink: PackageResolvedElement = {
		element: { executor: 'fileSymlink' } as AutotoolElementFileSymlink,
		sourcePlugin: { name: 'a' },
		workspacePackage: rootWorkspacePackage,
	};

	const elementPackageJson: PackageResolvedElement = {
		element: { executor: 'packageJson', data: {} } as AutotoolElementPackageJson,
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

	it('should pass if theres only one copy element', async () => {
		const result = await validateThereAreNoMultipleCopyAndRemoveElementsOnTheSameTarget(
			{
				targetedElementsByFile: {
					foo: [elementCopy],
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

	it('should fail if theres multiple copy elements', async () => {
		const result = await validateThereAreNoMultipleCopyAndRemoveElementsOnTheSameTarget(
			{
				targetedElementsByFile: {
					foo: [elementCopy, elementCopy],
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

	it("should fail if there's a remove, symlink and a copy together", async () => {
		const result = await validateThereAreNoMultipleCopyAndRemoveElementsOnTheSameTarget(
			{
				targetedElementsByFile: {
					foo: [elementCopy, elementRemove, elementSymlink],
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

	it('should pass if there are multiple packageJson elements', async () => {
		const result = await validateThereAreNoMultipleCopyAndRemoveElementsOnTheSameTarget(
			{
				targetedElementsByFile: {
					foo: [elementPackageJson, elementPackageJson],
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

	it('should pass if there are multiple fileRemove elements', async () => {
		const result = await validateThereAreNoMultipleCopyAndRemoveElementsOnTheSameTarget(
			{
				targetedElementsByFile: {
					foo: [elementRemove, elementRemove],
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

	it('should fail if theres a packageJson element and a copy element', async () => {
		const result = await validateThereAreNoMultipleCopyAndRemoveElementsOnTheSameTarget(
			{
				targetedElementsByFile: {
					foo: [elementCopy, elementPackageJson],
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

	it('should include all conflicting elements and deduplicated plugins for fileRemove + packageJson', async () => {
		const removeFromPluginB: PackageResolvedElement = {
			element: {
				executor: 'fileRemove',
				description: 'remove pkg',
			} as AutotoolElementFileRemove,
			sourcePlugin: { name: 'plugin-b' },
			workspacePackage: rootWorkspacePackage,
		};
		const packageJsonFromPluginA: PackageResolvedElement = {
			element: {
				executor: 'packageJson',
				description: 'edit pkg',
				data: {},
			} as AutotoolElementPackageJson,
			sourcePlugin: { name: 'plugin-a' },
			workspacePackage: rootWorkspacePackage,
		};

		const result = await validateThereAreNoMultipleCopyAndRemoveElementsOnTheSameTarget(
			{
				targetedElementsByFile: {
					'package.json': [packageJsonFromPluginA, removeFromPluginB],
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
		expect(result[0]?.code).toBe('EOVERWRITE');
		expect(result[0]?.sourceElements).toEqual([
			packageJsonFromPluginA.element,
			removeFromPluginB.element,
		]);
		expect(result[0]?.sourcePlugins).toEqual([{ name: 'plugin-a' }, { name: 'plugin-b' }]);
	});

	it('should include fileRemove attribution when conflicting with fileCopy', async () => {
		const removeFromPluginB: PackageResolvedElement = {
			element: { executor: 'fileRemove' } as AutotoolElementFileRemove,
			sourcePlugin: { name: 'plugin-b' },
			workspacePackage: rootWorkspacePackage,
		};

		const result = await validateThereAreNoMultipleCopyAndRemoveElementsOnTheSameTarget(
			{
				targetedElementsByFile: {
					foo: [elementCopy, removeFromPluginB],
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
		expect(result[0]?.sourceElements).toEqual([elementCopy.element, removeFromPluginB.element]);
		expect(result[0]?.sourcePlugins).toEqual([{ name: 'a' }, { name: 'plugin-b' }]);
	});
});
