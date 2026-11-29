import { createMockLogger } from '@alexaegis/logging/mocks';
import {
	AUTOTOOL_MARK,
	type AppliedElement,
	type AutotoolElementApplyOptions,
	type AutotoolElementFileCopy,
	type ElementTarget,
	type PackageManager,
	type WorkspacePackage,
} from 'autotool-plugin';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { autotoolElementFileCopyExecutor } from './file-copy-element-executor.js';

vi.mock('prettier', () => {
	throw new Error('Cannot find package prettier');
});

describe('autotoolElementFileCopyExecutor (missing prettier fallback)', () => {
	let tempDir: string;

	beforeEach(async () => {
		tempDir = await mkdtemp(join(tmpdir(), 'autotool-no-prettier-'));
	});

	afterEach(async () => {
		await rm(tempDir, { recursive: true, force: true });
	});

	it('writes unformatted content and logs a warning when prettier cannot be loaded', async () => {
		const pluginStaticDir = join(tempDir, 'node_modules', 'plugin-a', 'static');
		const pkgDir = join(tempDir, 'packages', 'a');
		await mkdir(pluginStaticDir, { recursive: true });
		await mkdir(pkgDir, { recursive: true });

		const rawContent = `/* ${AUTOTOOL_MARK} */\n.box{color:red;}\n`;
		await writeFile(join(pluginStaticDir, 'style.css'), rawContent);

		const { mockLogger, logger } = createMockLogger(vi);
		const packageManager: PackageManager = { name: 'pnpm', installCommand: 'pnpm install' };
		const rootPackage: WorkspacePackage = {
			workspacePackagePatterns: ['packages/*'],
			packageJson: { name: 'root' },
			packageJsonPath: join(tempDir, 'package.json'),
			packageKind: 'root',
			packagePath: tempDir,
			packagePathFromRootPackage: '.',
		};
		const pkgA: WorkspacePackage = {
			packageJson: { name: 'a' },
			packageJsonPath: join(pkgDir, 'package.json'),
			packageKind: 'regular',
			packagePath: pkgDir,
			packagePathFromRootPackage: 'packages/a',
		};
		const target: ElementTarget = {
			targetPackage: pkgA,
			rootPackage,
			allWorkspacePackages: [rootPackage, pkgA],
			packageManager,
			targetFilePackageRelative: 'style.css',
			targetFilePath: 'packages/a/style.css',
			targetFilePathAbsolute: join(pkgDir, 'style.css'),
		};
		const options: AutotoolElementApplyOptions = {
			cwd: tempDir,
			dry: false,
			force: false,
			logger,
		};
		const element: AppliedElement<AutotoolElementFileCopy> = {
			executor: 'fileCopy',
			sourcePluginPackageName: 'plugin-a',
			sourceFile: 'static/style.css',
			formatWithPrettier: true,
		};

		await autotoolElementFileCopyExecutor.execute(element, target, options);

		expect(await readFile(target.targetFilePathAbsolute, 'utf8')).toBe(rawContent);
		expect(mockLogger.warn).toHaveBeenCalledWith('loading prettier failed', expect.any(Error));
		expect(mockLogger.error).not.toHaveBeenCalled();
	});
});
