import { createMockLogger } from '@alexaegis/logging/mocks';
import type { RootWorkspacePackage, WorkspacePackage } from '@alexaegis/workspace-tools';
import {
	AUTOTOOL_MARK,
	type AutotoolElement,
	type AutotoolPluginObject,
	type ExecutorMap,
	type PackageManager,
} from 'autotool-plugin';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { assignElementsToTargets } from './assign-elements-to-targets.function.js';
import type { AutotoolContext } from './autotool-context.type.js';

describe('assignElementsToTargets', () => {
	const { mockLogger, logger } = createMockLogger(vi);

	const rootPackage: RootWorkspacePackage = {
		packageKind: 'root',
		workspacePackagePatterns: ['packages/*'],
		packagePath: '/ws',
		packageJsonPath: '/ws/package.json',
		packagePathFromRootPackage: '.',
		packageJson: {
			name: 'root',
			keywords: [AUTOTOOL_MARK],
		},
	};

	const unmarkedPackage: WorkspacePackage = {
		packageKind: 'regular',
		packagePath: '/ws/packages/unmarked',
		packageJsonPath: '/ws/packages/unmarked/package.json',
		packagePathFromRootPackage: 'packages/unmarked',
		packageJson: {
			name: 'unmarked',
		},
	};

	const plugin: AutotoolPluginObject<AutotoolElement> = {
		name: 'plugin-a',
		elements: [{ executor: 'custom', targetFile: 'out.txt' }],
	};

	const executorMap: ExecutorMap = new Map([
		['custom', { type: 'custom', execute: vi.fn(), sourcePlugin: plugin }],
	]);

	const packageManager: PackageManager = {
		name: 'pnpm',
		installCommand: 'pnpm install',
	};

	const context: AutotoolContext = {
		plugins: [plugin],
		validators: [],
		executorMap,
		packageManager,
		rootWorkspacePackage: rootPackage,
		allWorkspacePackages: [rootPackage, unmarkedPackage],
	};

	afterEach(() => {
		vi.clearAllMocks();
	});

	it('skips unmarked packages when force is false', async () => {
		const assigned = await assignElementsToTargets([rootPackage, unmarkedPackage], context, {
			logger,
			force: false,
		});

		expect(assigned).toHaveLength(1);
		expect(assigned[0]?.workspacePackage.packageJson.name).toBe('root');
		expect(mockLogger.info).toHaveBeenCalledWith(expect.stringContaining('skipping'));
		expect(mockLogger.warn).not.toHaveBeenCalled();
	});

	it('includes unmarked packages and warns when force is true', async () => {
		const assigned = await assignElementsToTargets([rootPackage, unmarkedPackage], context, {
			logger,
			force: true,
		});

		expect(assigned).toHaveLength(2);
		expect(assigned.map((item) => item.workspacePackage.packageJson.name)).toEqual([
			'root',
			'unmarked',
		]);
		expect(mockLogger.warn).toHaveBeenCalledWith(expect.stringContaining('--force'));
	});
});
