import { noopLogger } from '@alexaegis/logging';
import { AUTOTOOL_MARK } from 'autotool-plugin';
import { lstat, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { execFileSyncMock } from '../../__mocks__/child_process.js';
import { AUTOTOOL_RECURSION_DEPTH_ENV, autotool } from './autotool.function.js';

vi.mock('node:child_process');

const writeWorkspaceRoot = async (rootDir: string) => {
	await writeFile(join(rootDir, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n');
	await writeFile(join(rootDir, 'pnpm-workspace.yaml'), 'packages:\n  - packages/*\n');
	await writeFile(
		join(rootDir, 'package.json'),
		JSON.stringify({
			name: 'temp-workspace',
			private: true,
			keywords: [AUTOTOOL_MARK],
			workspaces: ['packages/*'],
			packageManager: 'pnpm@12.15.0',
		}),
	);
};

const writePlugin = async (
	rootDir: string,
	pluginName: string,
	moduleSource: string,
	staticFiles: Record<string, string> = {},
) => {
	const pluginDir = join(rootDir, 'node_modules', ...pluginName.split('/'));
	await mkdir(pluginDir, { recursive: true });
	await writeFile(
		join(pluginDir, 'package.json'),
		JSON.stringify({ name: pluginName, type: 'module', main: './index.js' }),
	);
	await writeFile(join(pluginDir, 'index.js'), moduleSource);
	for (const [relPath, content] of Object.entries(staticFiles)) {
		const fullPath = join(pluginDir, relPath);
		await mkdir(join(fullPath, '..'), { recursive: true });
		await writeFile(fullPath, content);
	}
};

describe('autotool (end-to-end workspace integration)', () => {
	let tempDir: string;
	const logger = noopLogger;

	beforeEach(async () => {
		tempDir = await mkdtemp(join(tmpdir(), 'autotool-e2e-'));
		vi.stubEnv(AUTOTOOL_RECURSION_DEPTH_ENV, undefined);
	});

	afterEach(async () => {
		vi.unstubAllEnvs();
		vi.clearAllMocks();
		await rm(tempDir, { recursive: true, force: true });
	});

	it('executes fileCopy, idempotent fileSymlink, packageJson, and fileRemove in a temp workspace', async () => {
		await writeWorkspaceRoot(tempDir);
		const pkgDir = join(tempDir, 'packages', 'app');
		await mkdir(pkgDir, { recursive: true });
		await writeFile(
			join(pkgDir, 'package.json'),
			JSON.stringify({ name: 'app', keywords: [AUTOTOOL_MARK] }),
		);
		await writeFile(join(pkgDir, 'obsolete.txt'), `// ${AUTOTOOL_MARK}\nold`);

		await writePlugin(
			tempDir,
			'autotool-plugin-demo',
			`export default {
				name: 'autotool-plugin-demo',
				elements: [
					{
						executor: 'fileCopy',
						packageKind: 'regular',
						targetFile: 'copied.txt',
						sourcePluginPackageName: 'autotool-plugin-demo',
						sourceFile: 'static/copied.txt',
					},
					{
						executor: 'fileSymlink',
						packageKind: 'regular',
						targetFile: 'linked.txt',
						sourcePluginPackageName: 'autotool-plugin-demo',
						sourceFile: 'static/linked.txt',
					},
					{
						executor: 'fileRemove',
						packageKind: 'regular',
						targetFile: 'obsolete.txt',
					},
					{
						executor: 'packageJson',
						packageKind: 'regular',
						data: { scripts: { check: 'echo ok' } },
					},
				],
			};\n`,
			{
				'static/copied.txt': `// ${AUTOTOOL_MARK}\nfor \${packageName}\n`,
				'static/linked.txt': `// ${AUTOTOOL_MARK}\nlinked content\n`,
			},
		);

		await autotool({ cwd: tempDir, logger });
		await autotool({ cwd: tempDir, logger });

		expect(await readFile(join(pkgDir, 'copied.txt'), 'utf8')).toBe(
			`// ${AUTOTOOL_MARK}\nfor app\n`,
		);
		const linkedStats = await lstat(join(pkgDir, 'linked.txt'));
		expect(linkedStats.isSymbolicLink()).toBe(true);
		await expect(lstat(join(pkgDir, 'obsolete.txt'))).rejects.toThrow();

		const updatedPkg = JSON.parse(
			await readFile(join(pkgDir, 'package.json'), 'utf8'),
		) as Record<string, Record<string, string>>;
		expect(updatedPkg['scripts']?.['check']).toBe('echo ok');
		expect(execFileSyncMock).not.toHaveBeenCalled();
	});

	it('rejects when an element references a missing executor', async () => {
		await writeWorkspaceRoot(tempDir);
		await writePlugin(
			tempDir,
			'autotool-plugin-missing-exec',
			`export default {
				name: 'autotool-plugin-missing-exec',
				elements: [{ executor: 'nonExistentExecutor', targetFile: 'a.txt' }],
			};\n`,
		);

		await expect(autotool({ cwd: tempDir, logger })).rejects.toThrow(/unknown executor/);
	});

	it('rejects when validation fails on normalized conflicting targets (./foo and foo)', async () => {
		await writeWorkspaceRoot(tempDir);
		await writePlugin(
			tempDir,
			'autotool-plugin-conflict',
			`export default {
				name: 'autotool-plugin-conflict',
				elements: [
					{
						executor: 'fileCopy',
						packageKind: 'root',
						targetFile: './foo.txt',
						sourcePluginPackageName: 'autotool-plugin-conflict',
						sourceFile: 'static/a.txt',
					},
					{
						executor: 'fileCopy',
						packageKind: 'root',
						targetFile: 'foo.txt',
						sourcePluginPackageName: 'autotool-plugin-conflict',
						sourceFile: 'static/b.txt',
					},
				],
			};\n`,
			{
				'static/a.txt': `// ${AUTOTOOL_MARK}\na`,
				'static/b.txt': `// ${AUTOTOOL_MARK}\nb`,
			},
		);

		await expect(autotool({ cwd: tempDir, logger })).rejects.toThrow(
			'Setup validation failed.',
		);
	});

	it('rejects when a targeted executor throws', async () => {
		await writeWorkspaceRoot(tempDir);
		await writePlugin(
			tempDir,
			'autotool-plugin-failing-exec',
			`export default {
				name: 'autotool-plugin-failing-exec',
				executors: {
					explode: {
						type: 'explode',
						execute: async () => { throw new Error('executor exploded'); },
					},
				},
				elements: [{ executor: 'explode', packageKind: 'root', targetFile: 'x.txt' }],
			};\n`,
		);

		await expect(autotool({ cwd: tempDir, logger })).rejects.toThrow('executor exploded');
	});

	it('processes unmarked packages only when --force is enabled', async () => {
		await writeWorkspaceRoot(tempDir);
		const unmarkedDir = join(tempDir, 'packages', 'unmarked');
		await mkdir(unmarkedDir, { recursive: true });
		await writeFile(join(unmarkedDir, 'package.json'), JSON.stringify({ name: 'unmarked' }));

		await writePlugin(
			tempDir,
			'autotool-plugin-force-test',
			`export default {
				name: 'autotool-plugin-force-test',
				elements: [{
					executor: 'fileCopy',
					packageKind: 'regular',
					targetFile: 'hello.txt',
					sourcePluginPackageName: 'autotool-plugin-force-test',
					sourceFile: 'static/hello.txt',
				}],
			};\n`,
			{ 'static/hello.txt': `// ${AUTOTOOL_MARK}\nhi\n` },
		);

		await autotool({ cwd: tempDir, logger, force: false });
		await expect(lstat(join(unmarkedDir, 'hello.txt'))).rejects.toThrow();

		await autotool({ cwd: tempDir, logger, force: true });
		expect(await readFile(join(unmarkedDir, 'hello.txt'), 'utf8')).toBe(
			`// ${AUTOTOOL_MARK}\nhi\n`,
		);
	});

	it('invokes package manager install with cwd and --ignore-scripts and skips in dry/dryish modes', async () => {
		vi.stubEnv('INHERITED_VARIABLE', 'inherited');
		await writeWorkspaceRoot(tempDir);
		await writePlugin(
			tempDir,
			'autotool-plugin-add-dep',
			`export default {
				name: 'autotool-plugin-add-dep',
				elements: [{
					executor: 'packageJson',
					packageKind: 'root',
					data: { devDependencies: { typescript: '^5.0.0' } },
				}],
			};\n`,
		);

		await autotool({ cwd: tempDir, logger, dry: true });
		expect(execFileSyncMock).not.toHaveBeenCalled();

		await autotool({ cwd: tempDir, logger, dryish: true });
		expect(execFileSyncMock).not.toHaveBeenCalled();

		await autotool({ cwd: tempDir, logger });
		expect(execFileSyncMock).toHaveBeenCalledTimes(1);
		expect(execFileSyncMock).toHaveBeenCalledWith(
			'pnpm',
			['install', '--ignore-scripts'],
			expect.objectContaining({
				cwd: tempDir,
				stdio: 'inherit',
				env: expect.objectContaining({
					[AUTOTOOL_RECURSION_DEPTH_ENV]: '2',
					INHERITED_VARIABLE: 'inherited',
				}) as Record<string, string>,
			}),
		);
	});

	it('does not install the dependency that a custom element writes in a dryish run', async () => {
		await writeWorkspaceRoot(tempDir);
		await writePlugin(
			tempDir,
			'autotool-plugin-custom-dep',
			`import { readFile, writeFile } from 'node:fs/promises';
			export default {
				name: 'autotool-plugin-custom-dep',
				elements: [{
					executor: 'custom',
					packageKind: 'root',
					apply: async (_element, { targetPackage: { packageJsonPath } }) => {
						const packageJson = JSON.parse(await readFile(packageJsonPath, 'utf8'));
						const devDependencies = { typescript: '^5.0.0' };
						await writeFile(packageJsonPath, JSON.stringify({ ...packageJson, devDependencies }));
					},
				}],
			};\n`,
		);

		await autotool({ cwd: tempDir, logger, dryish: true });

		const rootPackageJson: unknown = JSON.parse(
			await readFile(join(tempDir, 'package.json'), 'utf8'),
		);
		expect(rootPackageJson).toMatchObject({ devDependencies: { typescript: '^5.0.0' } });
		expect(execFileSyncMock).toHaveBeenCalledTimes(0);
	});

	it('stops immediately when recursion depth is exhausted via option or environment', async () => {
		await writeWorkspaceRoot(tempDir);
		await writePlugin(
			tempDir,
			'autotool-plugin-should-not-run',
			`export default {
				name: 'autotool-plugin-should-not-run',
				elements: [{ executor: 'unknownExec', targetFile: 'a.txt' }],
			};\n`,
		);

		await expect(
			autotool({ cwd: tempDir, logger, maxAllowedRecursion: 0 }),
		).resolves.toBeUndefined();

		vi.stubEnv(AUTOTOOL_RECURSION_DEPTH_ENV, '0');
		await expect(autotool({ cwd: tempDir, logger })).resolves.toBeUndefined();
	});
});
