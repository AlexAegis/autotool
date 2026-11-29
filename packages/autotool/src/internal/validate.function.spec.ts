import { createMockLogger } from '@alexaegis/logging/mocks';
import type { RootWorkspacePackage } from '@alexaegis/workspace-tools';
import {
	normalizeAutotoolOptions,
	normalizeAutotoolPluginOptions,
	type PackageManager,
	type WorkspacePackageElementsByTarget,
} from 'autotool-plugin';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { validate } from './validate.function.js';

describe('validate', () => {
	const { mockLogger, logger } = createMockLogger(vi);
	const packageManager: PackageManager = {
		name: 'pnpm',
		installCommand: 'pnpm install',
	};
	const rootWorkspacePackage: RootWorkspacePackage = {
		packageKind: 'root',
		workspacePackagePatterns: [],
		packagePath: '/ws',
		packageJsonPath: '/ws/package.json',
		packagePathFromRootPackage: '.',
		packageJson: { name: 'root' },
	};

	const targetEntry: WorkspacePackageElementsByTarget = {
		workspacePackage: rootWorkspacePackage,
		allWorkspacePackages: [rootWorkspacePackage],
		packageManager,
		targetedElementsByFile: {},
		untargetedElements: [],
	};

	const elementOptions = normalizeAutotoolPluginOptions({
		cwd: '/ws',
		dry: false,
		force: false,
		logger,
		rootWorkspacePackage,
		allWorkspacePackages: [rootWorkspacePackage],
		packageManager,
	});
	const options = normalizeAutotoolOptions({ cwd: '/ws', logger });

	afterEach(() => {
		vi.clearAllMocks();
	});

	it('returns true when all validators return no errors', async () => {
		const isValid = await validate(
			[targetEntry],
			{
				executorMap: new Map(),
				validators: [() => []],
			},
			elementOptions,
			options,
		);

		expect(isValid).toBe(true);
		expect(mockLogger.error).not.toHaveBeenCalled();
	});

	it('reports all validation errors and returns false when a validator fails', async () => {
		const isValid = await validate(
			[targetEntry],
			{
				executorMap: new Map(),
				validators: [
					() => [
						{
							code: 'EOVERWRITE',
							message: 'Conflict on file',
							targetFile: 'foo.txt',
							sourcePlugins: [{ name: 'plugin-a' }, { name: 'plugin-b' }],
							sourceElements: [
								{ executor: 'fileCopy', description: 'copy a' },
								{ executor: 'fileRemove' },
							],
						},
					],
				],
			},
			elementOptions,
			options,
		);

		expect(isValid).toBe(false);
		expect(mockLogger.error).toHaveBeenCalledWith(expect.stringContaining('EOVERWRITE'));
		expect(mockLogger.error).toHaveBeenCalledWith(
			expect.stringContaining('Affected plugins: plugin-a, plugin-b'),
		);
	});
});
