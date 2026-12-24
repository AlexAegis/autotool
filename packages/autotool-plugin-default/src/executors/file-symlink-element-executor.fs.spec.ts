import { createMockLogger } from '@alexaegis/logging/mocks';
import {
	AUTOTOOL_MARK,
	type AppliedElement,
	type AutotoolElementApplyOptions,
	type AutotoolElementFileSymlink,
	type ElementTarget,
	type PackageManager,
	type WorkspacePackage,
} from 'autotool-plugin';
import {
	lstat,
	mkdir,
	mkdtemp,
	readFile,
	readlink,
	rm,
	symlink,
	writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { autotoolElementFileSymlinkExecutor } from './file-symlink-element-executor.js';

describe('autotoolElementFileSymlinkExecutor (real filesystem)', () => {
	let tempDir: string;
	const packageManager: PackageManager = {
		name: 'pnpm',
		installCommand: 'pnpm install',
	};

	const makeContext = (rootDir: string) => {
		const { mockLogger, logger } = createMockLogger(vi);
		const rootPackage: WorkspacePackage = {
			workspacePackagePatterns: ['packages/*'],
			packageJson: { name: 'root-ws' },
			packageJsonPath: join(rootDir, 'package.json'),
			packageKind: 'root',
			packagePath: rootDir,
			packagePathFromRootPackage: '.',
		};
		const pkgA: WorkspacePackage = {
			packageJson: { name: 'pkg-a' },
			packageJsonPath: join(rootDir, 'packages', 'a', 'package.json'),
			packageKind: 'regular',
			packagePath: join(rootDir, 'packages', 'a'),
			packagePathFromRootPackage: 'packages/a',
		};
		const options: AutotoolElementApplyOptions = {
			cwd: rootDir,
			dry: false,
			force: false,
			logger,
		};
		const target: ElementTarget = {
			targetPackage: pkgA,
			rootPackage,
			allWorkspacePackages: [rootPackage, pkgA],
			packageManager,
			targetFilePackageRelative: 'linked.txt',
			targetFilePath: 'packages/a/linked.txt',
			targetFilePathAbsolute: join(pkgA.packagePath, 'linked.txt'),
		};

		return { mockLogger, options, target, pkgA };
	};

	beforeEach(async () => {
		tempDir = await mkdtemp(join(tmpdir(), 'autotool-symlink-'));
	});

	afterEach(async () => {
		await rm(tempDir, { recursive: true, force: true });
	});

	it('is idempotent across repeated runs', async () => {
		const pluginStaticDir = join(tempDir, 'node_modules', 'plugin-a', 'static');
		await mkdir(pluginStaticDir, { recursive: true });
		await writeFile(join(pluginStaticDir, 'file.txt'), `// ${AUTOTOOL_MARK}\nhello`);

		const { options, target } = makeContext(tempDir);
		const element: AppliedElement<AutotoolElementFileSymlink> = {
			executor: 'fileSymlink',
			sourcePluginPackageName: 'plugin-a',
			sourceFile: 'static/file.txt',
		};

		await autotoolElementFileSymlinkExecutor.execute(element, target, options);
		await autotoolElementFileSymlinkExecutor.execute(element, target, options);

		const stats = await lstat(target.targetFilePathAbsolute);
		expect(stats.isSymbolicLink()).toBe(true);
		expect(await readlink(target.targetFilePathAbsolute)).toBe(
			join('..', '..', 'node_modules', 'plugin-a', 'static', 'file.txt'),
		);
		expect(await readFile(target.targetFilePathAbsolute, 'utf8')).toBe(
			`// ${AUTOTOOL_MARK}\nhello`,
		);
	});

	it('replaces a dangling target symlink cleanly', async () => {
		const pluginStaticDir = join(tempDir, 'node_modules', 'plugin-a', 'static');
		const pkgDir = join(tempDir, 'packages', 'a');
		await mkdir(pluginStaticDir, { recursive: true });
		await mkdir(pkgDir, { recursive: true });
		await writeFile(join(pluginStaticDir, 'file.txt'), `// ${AUTOTOOL_MARK}\nvalid`);

		const { options, target } = makeContext(tempDir);
		await symlink('./nonexistent-target.txt', target.targetFilePathAbsolute);

		const element: AppliedElement<AutotoolElementFileSymlink> = {
			executor: 'fileSymlink',
			sourcePluginPackageName: 'plugin-a',
			sourceFile: 'static/file.txt',
		};

		await autotoolElementFileSymlinkExecutor.execute(element, target, options);

		expect(await readFile(target.targetFilePathAbsolute, 'utf8')).toBe(
			`// ${AUTOTOOL_MARK}\nvalid`,
		);
	});

	it('replaces an existing regular managed file with a symlink', async () => {
		const pluginStaticDir = join(tempDir, 'node_modules', 'plugin-a', 'static');
		const pkgDir = join(tempDir, 'packages', 'a');
		await mkdir(pluginStaticDir, { recursive: true });
		await mkdir(pkgDir, { recursive: true });
		await writeFile(join(pluginStaticDir, 'file.txt'), `// ${AUTOTOOL_MARK}\nfrom-plugin`);

		const { options, target } = makeContext(tempDir);
		await writeFile(target.targetFilePathAbsolute, `// ${AUTOTOOL_MARK}\nold-copy`);

		await autotoolElementFileSymlinkExecutor.execute(
			{
				executor: 'fileSymlink',
				sourcePluginPackageName: 'plugin-a',
				sourceFile: 'static/file.txt',
			},
			target,
			options,
		);

		const targetStats = await lstat(target.targetFilePathAbsolute);
		expect(targetStats.isSymbolicLink()).toBe(true);
		expect(await readFile(target.targetFilePathAbsolute, 'utf8')).toBe(
			`// ${AUTOTOOL_MARK}\nfrom-plugin`,
		);
	});

	it('rejects clearly when the source file does not exist and creates no symlink', async () => {
		const { options, target } = makeContext(tempDir);

		await expect(
			autotoolElementFileSymlinkExecutor.execute(
				{
					executor: 'fileSymlink',
					sourcePluginPackageName: 'plugin-a',
					sourceFile: 'static/missing.txt',
				},
				target,
				options,
			),
		).rejects.toThrow(/Source file does not exist/);

		await expect(lstat(target.targetFilePathAbsolute)).rejects.toThrow();
	});

	it('rejects sourceFile traversal outside the plugin directory', async () => {
		const { options, target } = makeContext(tempDir);

		await expect(
			autotoolElementFileSymlinkExecutor.execute(
				{
					executor: 'fileSymlink',
					sourcePluginPackageName: 'plugin-a',
					sourceFile: '../../../etc/passwd',
				},
				target,
				options,
			),
		).rejects.toThrow(/outside plugin directory/);
	});

	it('rejects a sourceFile symlink whose realpath escapes the plugin directory', async () => {
		const pluginStaticDir = join(tempDir, 'node_modules', 'plugin-a', 'static');
		await mkdir(pluginStaticDir, { recursive: true });
		const outsideFile = join(tempDir, 'outside.txt');
		await writeFile(outsideFile, `// ${AUTOTOOL_MARK}\noutside`);
		await symlink(outsideFile, join(pluginStaticDir, 'escape.txt'));

		const { options, target } = makeContext(tempDir);
		await expect(
			autotoolElementFileSymlinkExecutor.execute(
				{
					executor: 'fileSymlink',
					sourcePluginPackageName: 'plugin-a',
					sourceFile: 'static/escape.txt',
				},
				target,
				options,
			),
		).rejects.toThrow(/outside plugin directory/);
	});

	it('rejects when the source path is a directory', async () => {
		const pluginSubDir = join(tempDir, 'node_modules', 'plugin-a', 'static', 'nested-dir');
		await mkdir(pluginSubDir, { recursive: true });

		const { options, target } = makeContext(tempDir);
		await expect(
			autotoolElementFileSymlinkExecutor.execute(
				{
					executor: 'fileSymlink',
					sourcePluginPackageName: 'plugin-a',
					sourceFile: 'static/nested-dir',
				},
				target,
				options,
			),
		).rejects.toThrow(/Source path is a directory/);
	});

	it('rejects when the target path is an existing directory', async () => {
		const pluginStaticDir = join(tempDir, 'node_modules', 'plugin-a', 'static');
		await mkdir(pluginStaticDir, { recursive: true });
		await writeFile(join(pluginStaticDir, 'file.txt'), `// ${AUTOTOOL_MARK}\nvalid`);

		const { options, target } = makeContext(tempDir);
		await mkdir(target.targetFilePathAbsolute, { recursive: true });

		await expect(
			autotoolElementFileSymlinkExecutor.execute(
				{
					executor: 'fileSymlink',
					sourcePluginPackageName: 'plugin-a',
					sourceFile: 'static/file.txt',
				},
				target,
				options,
			),
		).rejects.toThrow(/Cannot replace directory with symlink/);
	});

	it('replaces an existing symlink pointing to a different target', async () => {
		const pluginStaticDir = join(tempDir, 'node_modules', 'plugin-a', 'static');
		const pkgDir = join(tempDir, 'packages', 'a');
		await mkdir(pluginStaticDir, { recursive: true });
		await mkdir(pkgDir, { recursive: true });
		await writeFile(join(pluginStaticDir, 'old.txt'), `// ${AUTOTOOL_MARK}\nold`);
		await writeFile(join(pluginStaticDir, 'new.txt'), `// ${AUTOTOOL_MARK}\nnew`);

		const { options, target } = makeContext(tempDir);
		await symlink(
			join('..', '..', 'node_modules', 'plugin-a', 'static', 'old.txt'),
			target.targetFilePathAbsolute,
		);

		await autotoolElementFileSymlinkExecutor.execute(
			{
				executor: 'fileSymlink',
				sourcePluginPackageName: 'plugin-a',
				sourceFile: 'static/new.txt',
			},
			target,
			options,
		);

		expect(await readlink(target.targetFilePathAbsolute)).toBe(
			join('..', '..', 'node_modules', 'plugin-a', 'static', 'new.txt'),
		);
		expect(await readFile(target.targetFilePathAbsolute, 'utf8')).toBe(
			`// ${AUTOTOOL_MARK}\nnew`,
		);
	});
});
