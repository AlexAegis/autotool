import type { PackageResolvedElement, WorkspacePackage } from 'autotool-plugin';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getErrorSourcesFromPackageElement } from './get-error-source.function.js';

describe('getErrorSourcesFromPackageElement', () => {
	afterEach(() => {
		vi.clearAllMocks();
	});

	it('should collect elements and source plugins from resolved elements', () => {
		const workspacePackage: WorkspacePackage = {
			workspacePackagePatterns: [],
			packageJson: {},
			packageJsonPath: '/project/package.json',
			packageKind: 'root',
			packagePath: '/project',
			packagePathFromRootPackage: '.',
		};

		const elementA: PackageResolvedElement = {
			element: { executor: 'custom' },
			sourcePlugin: { name: 'a' },
			workspacePackage,
		};

		const elementB: PackageResolvedElement = {
			element: { executor: 'custom' },
			sourcePlugin: { name: 'b' },
			workspacePackage,
		};

		const result = getErrorSourcesFromPackageElement([elementA, elementB]);
		expect(result.sourceElements).toEqual([elementA.element, elementB.element]);
		expect(result.sourcePlugins).toEqual([elementA.sourcePlugin, elementB.sourcePlugin]);
	});

	it('should deduplicate source plugins and include consolidated sourcePlugins', () => {
		const workspacePackage: WorkspacePackage = {
			workspacePackagePatterns: [],
			packageJson: {},
			packageJsonPath: '/project/package.json',
			packageKind: 'root',
			packagePath: '/project',
			packagePathFromRootPackage: '.',
		};

		const pluginA = { name: 'a' };
		const pluginB = { name: 'b' };

		const elementA: PackageResolvedElement = {
			element: { executor: 'packageJson' },
			sourcePlugin: pluginA,
			sourcePlugins: [pluginA, pluginB],
			workspacePackage,
		};

		const elementB: PackageResolvedElement = {
			element: { executor: 'fileRemove' },
			sourcePlugin: { name: 'a' },
			workspacePackage,
		};

		const result = getErrorSourcesFromPackageElement([elementA, elementB]);
		expect(result.sourceElements).toEqual([elementA.element, elementB.element]);
		expect(result.sourcePlugins).toEqual([pluginA, pluginB]);
	});
});
