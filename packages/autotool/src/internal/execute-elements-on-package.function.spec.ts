import { createMockLogger } from '@alexaegis/logging/mocks';
import type { RootWorkspacePackage, WorkspacePackage } from '@alexaegis/workspace-tools';
import {
	AUTOTOOL_MARK,
	normalizeAutotoolOptions,
	normalizeAutotoolPluginOptions,
	type AutotoolElement,
	type AutotoolPluginObject,
	type ExecutorMap,
	type PackageManager,
	type WorkspacePackageElementsByTarget,
} from 'autotool-plugin';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { executeElementsOnPackage } from './execute-elements-on-package.function.js';

describe('executeElementsOnPackage', () => {
	let tempDir: string;
	const { mockLogger, logger } = createMockLogger(vi);

	const packageManager: PackageManager = {
		name: 'pnpm',
		installCommand: 'pnpm install',
	};

	const plugin: AutotoolPluginObject<AutotoolElement> = {
		name: 'plugin-test',
		elements: [],
	};

	beforeEach(async () => {
		mockLogger.getSubLogger.mockImplementation(() => logger);
		tempDir = await mkdtemp(join(tmpdir(), 'autotool-exec-'));
	});

	afterEach(async () => {
		vi.clearAllMocks();
		await rm(tempDir, { recursive: true, force: true });
	});

	const makeWorkspace = async (rootPkgJson: Record<string, unknown>) => {
		const rootPkgPath = join(tempDir, 'package.json');
		await writeFile(rootPkgPath, JSON.stringify(rootPkgJson));
		const rootPackage: RootWorkspacePackage = {
			packageKind: 'root',
			workspacePackagePatterns: ['packages/*'],
			packagePath: tempDir,
			packageJsonPath: rootPkgPath,
			packagePathFromRootPackage: '.',
			packageJson: rootPkgJson,
		};

		const subDir = join(tempDir, 'packages', 'sub');
		await mkdir(subDir, { recursive: true });
		const subPkgJson = { name: 'sub', keywords: [AUTOTOOL_MARK] };
		const subPkgPath = join(subDir, 'package.json');
		await writeFile(subPkgPath, JSON.stringify(subPkgJson));
		const subPackage: WorkspacePackage = {
			packageKind: 'regular',
			packagePath: subDir,
			packageJsonPath: subPkgPath,
			packagePathFromRootPackage: 'packages/sub',
			packageJson: subPkgJson,
		};

		const allWorkspacePackages = [rootPackage, subPackage];
		const elementOptions = normalizeAutotoolPluginOptions({
			cwd: tempDir,
			dry: false,
			force: false,
			logger,
			rootWorkspacePackage: rootPackage,
			allWorkspacePackages,
			packageManager,
		});
		const options = normalizeAutotoolOptions({ cwd: tempDir, logger });

		return { rootPackage, subPackage, allWorkspacePackages, elementOptions, options };
	};

	it('propagates a single targeted executor rejection', async () => {
		const { rootPackage, allWorkspacePackages, elementOptions, options } = await makeWorkspace({
			name: 'root',
			keywords: [AUTOTOOL_MARK],
		});

		const boom = new Error('disk full');
		const executorMap: ExecutorMap = new Map([
			[
				'failExec',
				{
					type: 'failExec',
					execute: vi.fn().mockRejectedValue(boom),
					sourcePlugin: plugin,
				},
			],
		]);

		const packageElements: WorkspacePackageElementsByTarget = {
			workspacePackage: rootPackage,
			allWorkspacePackages,
			packageManager,
			targetedElementsByFile: {
				'a.txt': [
					{
						element: { executor: 'failExec' },
						sourcePlugin: plugin,
						workspacePackage: rootPackage,
					},
				],
			},
			untargetedElements: [],
		};

		await expect(
			executeElementsOnPackage(
				packageElements,
				rootPackage,
				executorMap,
				elementOptions,
				options,
			),
		).rejects.toBe(boom);
		expect(mockLogger.error).toHaveBeenCalledWith(expect.stringContaining('a.txt'), boom);
	});

	it('aggregates multiple targeted executor rejections into AggregateError', async () => {
		const { rootPackage, allWorkspacePackages, elementOptions, options } = await makeWorkspace({
			name: 'root',
			keywords: [AUTOTOOL_MARK],
		});

		const errA = new Error('fail-a');
		const errB = new Error('fail-b');
		const executorMap: ExecutorMap = new Map([
			[
				'failA',
				{ type: 'failA', execute: vi.fn().mockRejectedValue(errA), sourcePlugin: plugin },
			],
			[
				'failB',
				{ type: 'failB', execute: vi.fn().mockRejectedValue(errB), sourcePlugin: plugin },
			],
		]);

		const packageElements: WorkspacePackageElementsByTarget = {
			workspacePackage: rootPackage,
			allWorkspacePackages,
			packageManager,
			targetedElementsByFile: {
				'a.txt': [
					{
						element: { executor: 'failA' },
						sourcePlugin: plugin,
						workspacePackage: rootPackage,
					},
				],
				'b.txt': [
					{
						element: { executor: 'failB' },
						sourcePlugin: plugin,
						workspacePackage: rootPackage,
					},
				],
			},
			untargetedElements: [],
		};

		await expect(
			executeElementsOnPackage(
				packageElements,
				rootPackage,
				executorMap,
				elementOptions,
				options,
			),
		).rejects.toBeInstanceOf(AggregateError);
	});

	it('propagates Executor not found on targeted elements', async () => {
		const { rootPackage, allWorkspacePackages, elementOptions, options } = await makeWorkspace({
			name: 'root',
			keywords: [AUTOTOOL_MARK],
		});

		const packageElements: WorkspacePackageElementsByTarget = {
			workspacePackage: rootPackage,
			allWorkspacePackages,
			packageManager,
			targetedElementsByFile: {
				'a.txt': [
					{
						element: { executor: 'unknown' },
						sourcePlugin: plugin,
						workspacePackage: rootPackage,
					},
				],
			},
			untargetedElements: [],
		};

		await expect(
			executeElementsOnPackage(
				packageElements,
				rootPackage,
				new Map(),
				elementOptions,
				options,
			),
		).rejects.toThrow('Executor not found');
	});

	it('detects newly created devDependencies plugins on root only and ignores bare autotool-plugin and autotool-plugin-default', async () => {
		const { rootPackage, subPackage, allWorkspacePackages, elementOptions, options } =
			await makeWorkspace({
				name: 'root',
				keywords: [AUTOTOOL_MARK],
			});

		const writePkgExecutor: ExecutorMap = new Map([
			[
				'writeDeps',
				{
					type: 'writeDeps',
					sourcePlugin: plugin,
					execute: async (_el, target) => {
						await writeFile(
							target.targetPackage.packageJsonPath,
							JSON.stringify({
								...target.targetPackage.packageJson,
								devDependencies: {
									'autotool-plugin': '^0.8.1',
									'autotool-plugin-default': '^0.8.1',
									'autotool-plugin-ts': '^1.0.0',
									'@org/autotool-plugin': '^1.0.0',
									'@org/autotool-plugin-extra': '^1.0.0',
									'not-autotool-plugin': '^1.0.0',
								},
							}),
						);
					},
				},
			],
		]);

		const rootResult = await executeElementsOnPackage(
			{
				workspacePackage: rootPackage,
				allWorkspacePackages,
				packageManager,
				targetedElementsByFile: {},
				untargetedElements: [
					{
						element: { executor: 'writeDeps' },
						sourcePlugin: plugin,
						workspacePackage: rootPackage,
					},
				],
			},
			rootPackage,
			writePkgExecutor,
			elementOptions,
			options,
		);

		expect(rootResult.someDependencyChanged).toBe(true);
		expect(rootResult.addedAutotoolPlugins.toSorted((a, b) => a.localeCompare(b))).toEqual([
			'@org/autotool-plugin',
			'@org/autotool-plugin-extra',
			'autotool-plugin-ts',
		]);

		const subResult = await executeElementsOnPackage(
			{
				workspacePackage: subPackage,
				allWorkspacePackages,
				packageManager,
				targetedElementsByFile: {},
				untargetedElements: [
					{
						element: { executor: 'writeDeps' },
						sourcePlugin: plugin,
						workspacePackage: subPackage,
					},
				],
			},
			rootPackage,
			writePkgExecutor,
			elementOptions,
			options,
		);

		expect(subResult.someDependencyChanged).toBe(true);
		expect(subResult.addedAutotoolPlugins).toEqual([]);
	});

	it('skips unmarked target files without --force and processes them with --force', async () => {
		const { rootPackage, allWorkspacePackages, elementOptions, options } = await makeWorkspace({
			name: 'root',
			keywords: [AUTOTOOL_MARK],
		});

		await writeFile(join(tempDir, 'existing.txt'), 'user content');
		const executeSpy = vi.fn();
		const executorMap: ExecutorMap = new Map([
			['spy', { type: 'spy', execute: executeSpy, sourcePlugin: plugin }],
		]);

		const packageElements: WorkspacePackageElementsByTarget = {
			workspacePackage: rootPackage,
			allWorkspacePackages,
			packageManager,
			targetedElementsByFile: {
				'existing.txt': [
					{
						element: { executor: 'spy' },
						sourcePlugin: plugin,
						workspacePackage: rootPackage,
					},
				],
			},
			untargetedElements: [],
		};

		await executeElementsOnPackage(
			packageElements,
			rootPackage,
			executorMap,
			elementOptions,
			options,
		);
		expect(executeSpy).not.toHaveBeenCalled();

		await executeElementsOnPackage(
			packageElements,
			rootPackage,
			executorMap,
			{ ...elementOptions, force: true },
			{ ...options, force: true },
		);
		expect(executeSpy).toHaveBeenCalledTimes(1);
	});
});
