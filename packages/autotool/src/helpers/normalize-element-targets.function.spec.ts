import type {
	AutotoolElement,
	AutotoolPluginObject,
	ExecutorMap,
	PackageResolvedElement,
	WorkspacePackage,
} from 'autotool-plugin';
import { globby } from 'globby';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { InternalElementsWithResolvedTargets } from '../internal/types.js';
import { normalizeElementTargets } from './normalize-element-targets.function.js';

vi.mock('globby');

describe('normalizeElementTargets', () => {
	const executorMap: ExecutorMap = new Map();
	const fakeSourcePlugin: AutotoolPluginObject<AutotoolElement> = {
		elements: [],
		name: 'foo',
	};

	const fakeWorkspacePackage: WorkspacePackage = {
		packageJson: {},
		packageJsonPath: '',
		packageKind: 'regular',
		packagePath: '',
		packagePathFromRootPackage: '',
	};

	const fooTargetingElement: PackageResolvedElement<AutotoolElement> = {
		element: {
			executor: 'test',
			targetFile: 'foo',
		},
		sourcePlugin: fakeSourcePlugin,
		workspacePackage: fakeWorkspacePackage,
	};

	const fooAndBarTargetingElement: PackageResolvedElement<AutotoolElement> = {
		element: {
			executor: 'test',
			targetFile: ['foo', 'bar'],
		},
		sourcePlugin: fakeSourcePlugin,
		workspacePackage: fakeWorkspacePackage,
	};

	const fooGlobTargetingElement: PackageResolvedElement<AutotoolElement> = {
		element: {
			executor: 'test',
			targetFilePatterns: 'foo*',
		},
		sourcePlugin: fakeSourcePlugin,
		workspacePackage: fakeWorkspacePackage,
	};

	const fooAndBarGlobTargetingElement: PackageResolvedElement<AutotoolElement> = {
		element: {
			executor: 'test',
			targetFilePatterns: ['foo.js', 'foo*', 'bar*'],
		},
		sourcePlugin: fakeSourcePlugin,
		workspacePackage: fakeWorkspacePackage,
	};

	const nonTargetingElement: PackageResolvedElement = {
		element: {
			executor: 'test',
		},
		sourcePlugin: fakeSourcePlugin,
		workspacePackage: fakeWorkspacePackage,
	};

	it('should resolve the concrete files the elements target for each element', async () => {
		const normalized = await normalizeElementTargets(
			{
				elements: [fooTargetingElement, fooTargetingElement],
				workspacePackage: fakeWorkspacePackage,
			},
			executorMap,
		);
		expect(normalized.targetedElements).toEqual<InternalElementsWithResolvedTargets[]>([
			{
				resolvedTargetFiles: ['foo'],
				element: fooTargetingElement,
			},
			{
				resolvedTargetFiles: ['foo'],
				element: fooTargetingElement,
			},
		]);

		expect(normalized.untargetedElements).toHaveLength(0);
	});

	it('should be able to use multiple direct targets for one element', async () => {
		const normalized = await normalizeElementTargets(
			{
				elements: [fooAndBarTargetingElement],
				workspacePackage: fakeWorkspacePackage,
			},
			executorMap,
		);
		expect(normalized.targetedElements).toEqual<InternalElementsWithResolvedTargets[]>([
			{
				resolvedTargetFiles: ['foo', 'bar'],
				element: fooAndBarTargetingElement,
			},
		]);

		expect(normalized.untargetedElements).toHaveLength(0);
	});

	it('should resolve the concrete files the elements target for each element for multi and single globs too', async () => {
		const normalized = await normalizeElementTargets(
			{
				elements: [fooGlobTargetingElement, fooAndBarGlobTargetingElement],
				workspacePackage: fakeWorkspacePackage,
			},
			executorMap,
		);

		expect(normalized.targetedElements).toEqual<InternalElementsWithResolvedTargets[]>([
			{
				resolvedTargetFiles: ['foo.js', 'foo.ts'],
				element: fooGlobTargetingElement,
			},
			{
				resolvedTargetFiles: ['foo.js', 'foo.ts', 'bar.js', 'bar.ts'],
				element: fooAndBarGlobTargetingElement,
			},
		]);

		expect(normalized.untargetedElements).toHaveLength(0);
	});

	it('should put elements without any targeting data into the untargeted elements array', async () => {
		const normalized = await normalizeElementTargets(
			{
				elements: [nonTargetingElement],
				workspacePackage: fakeWorkspacePackage,
			},
			executorMap,
		);

		expect(normalized.targetedElements).toHaveLength(0);

		expect(normalized.untargetedElements).toEqual([nonTargetingElement]);
	});

	afterEach(() => {
		vi.clearAllMocks();
	});

	it('should pass node_modules and .git ignores and onlyFiles: true to globby', async () => {
		await normalizeElementTargets(
			{
				elements: [fooGlobTargetingElement],
				workspacePackage: fakeWorkspacePackage,
			},
			executorMap,
		);

		expect(globby).toHaveBeenCalledWith(
			'foo*',
			expect.objectContaining({
				onlyFiles: true,
				ignore: ['**/node_modules/**', '**/.git/**'],
			}),
		);
	});

	it('should normalize equivalent relative targets and preserve ..foo filenames', async () => {
		const element: PackageResolvedElement<AutotoolElement> = {
			element: {
				executor: 'test',
				targetFile: ['./foo.txt', 'a/../foo.txt', 'foo.txt', '..foo'],
			},
			sourcePlugin: fakeSourcePlugin,
			workspacePackage: fakeWorkspacePackage,
		};

		const normalized = await normalizeElementTargets(
			{
				elements: [element],
				workspacePackage: fakeWorkspacePackage,
			},
			executorMap,
		);

		expect(normalized.targetedElements[0]?.resolvedTargetFiles).toEqual(['foo.txt', '..foo']);
	});

	it('should preserve dot targets so downstream validation rejects them explicitly', async () => {
		const element: PackageResolvedElement<AutotoolElement> = {
			element: {
				executor: 'test',
				targetFile: ['.', './', 'a/..'],
			},
			sourcePlugin: fakeSourcePlugin,
			workspacePackage: fakeWorkspacePackage,
		};

		const normalized = await normalizeElementTargets(
			{
				elements: [element],
				workspacePackage: fakeWorkspacePackage,
			},
			executorMap,
		);

		expect(normalized.targetedElements[0]?.resolvedTargetFiles).toEqual(['.']);
	});

	it('should reject absolute target paths', async () => {
		const absoluteTargetElement: PackageResolvedElement<AutotoolElement> = {
			element: {
				executor: 'test',
				targetFile: '/abs/path',
			},
			sourcePlugin: fakeSourcePlugin,
			workspacePackage: fakeWorkspacePackage,
		};

		await expect(
			normalizeElementTargets(
				{
					elements: [absoluteTargetElement],
					workspacePackage: fakeWorkspacePackage,
				},
				executorMap,
			),
		).rejects.toThrow(/Target file path must be relative/);
	});

	it.each(['C:foo.txt', 'foo\0bar.txt'])(
		'should reject drive-relative or null-byte target path %j',
		async (badTarget) => {
			const badElement: PackageResolvedElement<AutotoolElement> = {
				element: {
					executor: 'test',
					targetFile: badTarget,
				},
				sourcePlugin: fakeSourcePlugin,
				workspacePackage: fakeWorkspacePackage,
			};

			await expect(
				normalizeElementTargets(
					{
						elements: [badElement],
						workspacePackage: fakeWorkspacePackage,
					},
					executorMap,
				),
			).rejects.toThrow(/Target file path must be relative/);
		},
	);
});
