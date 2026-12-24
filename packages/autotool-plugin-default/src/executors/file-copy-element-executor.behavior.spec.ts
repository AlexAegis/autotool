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
import { lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { autotoolElementFileCopyExecutor } from './file-copy-element-executor.js';

describe('autotoolElementFileCopyExecutor (real filesystem and behavior)', () => {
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
		const pkgB: WorkspacePackage = {
			packageJson: { name: 'pkg-b' },
			packageJsonPath: join(rootDir, 'packages', 'b', 'package.json'),
			packageKind: 'regular',
			packagePath: join(rootDir, 'packages', 'b'),
			packagePathFromRootPackage: 'packages/b',
		};
		const allWorkspacePackages = [rootPackage, pkgA, pkgB];
		const options: AutotoolElementApplyOptions = {
			cwd: rootDir,
			dry: false,
			force: false,
			logger,
		};

		const makeTarget = (pkg: WorkspacePackage, targetFile: string): ElementTarget => ({
			targetPackage: pkg,
			rootPackage,
			allWorkspacePackages,
			packageManager,
			targetFilePackageRelative: targetFile,
			targetFilePath: join(pkg.packagePathFromRootPackage, targetFile),
			targetFilePathAbsolute: join(pkg.packagePath, targetFile),
		});

		return {
			mockLogger,
			logger,
			rootPackage,
			pkgA,
			pkgB,
			allWorkspacePackages,
			options,
			makeTarget,
		};
	};

	beforeEach(async () => {
		tempDir = await mkdtemp(join(tmpdir(), 'autotool-filecopy-'));
	});

	afterEach(async () => {
		vi.restoreAllMocks();
		await rm(tempDir, { recursive: true, force: true });
	});

	it('replaces an existing symlink target without mutating the original linked file', async () => {
		const pluginStaticDir = join(tempDir, 'node_modules', 'plugin-a', 'static');
		const pkgDir = join(tempDir, 'packages', 'a');
		await mkdir(pluginStaticDir, { recursive: true });
		await mkdir(pkgDir, { recursive: true });

		const originalSource = join(pluginStaticDir, 'template.txt');
		const externalFile = join(tempDir, 'external-original.txt');
		const originalExternalContent = `// ${AUTOTOOL_MARK}\noriginal external content`;
		await writeFile(originalSource, `// ${AUTOTOOL_MARK}\nupdated copied content`);
		await writeFile(externalFile, originalExternalContent);

		const targetPath = join(pkgDir, 'config.txt');
		await symlink(externalFile, targetPath);

		const { options, makeTarget, pkgA } = makeContext(tempDir);
		const element: AppliedElement<AutotoolElementFileCopy> = {
			executor: 'fileCopy',
			sourcePluginPackageName: 'plugin-a',
			sourceFile: 'static/template.txt',
		};

		await autotoolElementFileCopyExecutor.execute(
			element,
			makeTarget(pkgA, 'config.txt'),
			options,
		);

		const targetStats = await lstat(targetPath);
		expect(targetStats.isSymbolicLink()).toBe(false);
		expect(targetStats.isFile()).toBe(true);
		expect(await readFile(targetPath, 'utf8')).toBe(
			`// ${AUTOTOOL_MARK}\nupdated copied content`,
		);
		expect(await readFile(externalFile, 'utf8')).toBe(originalExternalContent);
	});

	it('caches template reads within one run and checks the managed mark post-transform', async () => {
		const pluginStaticDir = join(tempDir, 'node_modules', 'plugin-a', 'static');
		await mkdir(pluginStaticDir, { recursive: true });
		const templatePath = join(pluginStaticDir, 'raw.txt');
		await writeFile(templatePath, 'hello ${packageName}');

		const { options, mockLogger, makeTarget, pkgA, pkgB } = makeContext(tempDir);
		const element: AppliedElement<AutotoolElementFileCopy> = {
			executor: 'fileCopy',
			sourcePluginPackageName: 'plugin-a',
			sourceFile: 'static/raw.txt',
			transformers: [(content) => `// ${AUTOTOOL_MARK}\n${content}`],
		};

		await autotoolElementFileCopyExecutor.execute(
			element,
			makeTarget(pkgA, 'out.txt'),
			options,
		);
		await writeFile(templatePath, 'modified after first read');
		await autotoolElementFileCopyExecutor.execute(
			element,
			makeTarget(pkgB, 'out.txt'),
			options,
		);

		expect(await readFile(join(pkgA.packagePath, 'out.txt'), 'utf8')).toBe(
			`// ${AUTOTOOL_MARK}\nhello pkg-a`,
		);
		expect(await readFile(join(pkgB.packagePath, 'out.txt'), 'utf8')).toBe(
			`// ${AUTOTOOL_MARK}\nhello pkg-b`,
		);
		expect(mockLogger.warn).not.toHaveBeenCalled();
	});

	it('reads the template again after a failed read in the same run', async () => {
		const templatePath = join(tempDir, 'node_modules', 'plugin-a', 'static', 'template.txt');
		await mkdir(templatePath, { recursive: true });

		const { options, makeTarget, pkgA } = makeContext(tempDir);
		const element: AppliedElement<AutotoolElementFileCopy> = {
			executor: 'fileCopy',
			sourcePluginPackageName: 'plugin-a',
			sourceFile: 'static/template.txt',
		};
		const target = makeTarget(pkgA, 'out.txt');

		await expect(
			autotoolElementFileCopyExecutor.execute(element, target, options),
		).rejects.toThrow('EISDIR');

		await rm(templatePath, { recursive: true });
		await writeFile(templatePath, `// ${AUTOTOOL_MARK}\ntemplate`);
		await autotoolElementFileCopyExecutor.execute(element, target, options);

		expect(await readFile(target.targetFilePathAbsolute, 'utf8')).toBe(
			`// ${AUTOTOOL_MARK}\ntemplate`,
		);
	});

	it('rejects sourceFile traversal outside the plugin directory', async () => {
		const { options, makeTarget, pkgA } = makeContext(tempDir);
		const element: AppliedElement<AutotoolElementFileCopy> = {
			executor: 'fileCopy',
			sourcePluginPackageName: 'plugin-a',
			sourceFile: '../../../etc/passwd',
		};

		await expect(
			autotoolElementFileCopyExecutor.execute(element, makeTarget(pkgA, 'out.txt'), options),
		).rejects.toThrow(/outside plugin directory/);
	});

	it('rejects a sourceFile symlink inside the plugin whose realpath escapes the plugin directory', async () => {
		const pluginStaticDir = join(tempDir, 'node_modules', 'plugin-a', 'static');
		const pkgDir = join(tempDir, 'packages', 'a');
		await mkdir(pluginStaticDir, { recursive: true });
		await mkdir(pkgDir, { recursive: true });

		const outsideSecret = join(tempDir, 'outside-secret.txt');
		await writeFile(outsideSecret, `// ${AUTOTOOL_MARK}\nsecret`);
		await symlink(outsideSecret, join(pluginStaticDir, 'escape-link.txt'));

		const { options, makeTarget, pkgA } = makeContext(tempDir);
		await expect(
			autotoolElementFileCopyExecutor.execute(
				{
					executor: 'fileCopy',
					sourcePluginPackageName: 'plugin-a',
					sourceFile: 'static/escape-link.txt',
				},
				makeTarget(pkgA, 'out.txt'),
				options,
			),
		).rejects.toThrow(/outside plugin directory/);
	});

	it('formats markdown, css, and svelte targets when formatWithPrettier is true', async () => {
		const pluginStaticDir = join(tempDir, 'node_modules', 'plugin-fmt', 'static');
		await mkdir(pluginStaticDir, { recursive: true });

		await writeFile(
			join(pluginStaticDir, 'doc.md'),
			`<!-- ${AUTOTOOL_MARK} -->\n#   Title\n\n*   item\n`,
		);
		await writeFile(
			join(pluginStaticDir, 'style.css'),
			`/* ${AUTOTOOL_MARK} */\n.box{color:red;margin:0;}\n`,
		);
		await writeFile(
			join(pluginStaticDir, 'App.svelte'),
			[`<!-- ${AUTOTOOL_MARK} -->`, '<script>const x=1</script><div>{x}</div>', ''].join(
				'\n',
			),
		);

		const requireFromHere = createRequire(import.meta.url);
		const sveltePluginPath = requireFromHere.resolve('prettier-plugin-svelte');
		await writeFile(
			join(tempDir, '.prettierrc.json'),
			JSON.stringify({
				singleQuote: true,
				plugins: [sveltePluginPath],
			}),
		);

		const { options, mockLogger, makeTarget, pkgA } = makeContext(tempDir);

		await autotoolElementFileCopyExecutor.execute(
			{
				executor: 'fileCopy',
				sourcePluginPackageName: 'plugin-fmt',
				sourceFile: 'static/doc.md',
				formatWithPrettier: true,
			},
			makeTarget(pkgA, 'doc.md'),
			options,
		);

		await autotoolElementFileCopyExecutor.execute(
			{
				executor: 'fileCopy',
				sourcePluginPackageName: 'plugin-fmt',
				sourceFile: 'static/style.css',
				formatWithPrettier: true,
			},
			makeTarget(pkgA, 'style.css'),
			options,
		);

		await autotoolElementFileCopyExecutor.execute(
			{
				executor: 'fileCopy',
				sourcePluginPackageName: 'plugin-fmt',
				sourceFile: 'static/App.svelte',
				formatWithPrettier: true,
			},
			makeTarget(pkgA, 'App.svelte'),
			options,
		);

		const formattedMd = await readFile(join(pkgA.packagePath, 'doc.md'), 'utf8');
		const formattedCss = await readFile(join(pkgA.packagePath, 'style.css'), 'utf8');
		const formattedSvelte = await readFile(join(pkgA.packagePath, 'App.svelte'), 'utf8');

		expect(formattedMd).toContain('# Title');
		expect(formattedMd).toContain('- item');
		expect(formattedCss).toContain('.box {\n');
		expect(formattedCss).toContain('color: red;');
		expect(formattedSvelte).toContain('const x = 1;');
		expect(mockLogger.error).not.toHaveBeenCalled();
	});
});
