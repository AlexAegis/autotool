import { noopLogger } from '@alexaegis/logging';
import { AUTOTOOL_MARK } from 'autotool-plugin';
import { mkdirSync, writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AUTOTOOL_RECURSION_DEPTH_ENV, autotool } from './autotool.function.js';

const execFileSyncMock = vi.hoisted(() => vi.fn());

vi.mock('node:child_process', () => {
	return {
		execFileSync: execFileSyncMock,
	};
});

const writeWorkspaceRoot = async (
	rootDir: string,
	extraPkgJson: Record<string, unknown> = {},
	lockfile = 'pnpm-lock.yaml',
) => {
	await writeFile(join(rootDir, lockfile), 'lockfileVersion: 9.0\n');
	await writeFile(join(rootDir, 'pnpm-workspace.yaml'), 'packages:\n  - packages/*\n');
	await writeFile(
		join(rootDir, 'package.json'),
		JSON.stringify({
			name: 'temp-workspace',
			private: true,
			keywords: [AUTOTOOL_MARK],
			workspaces: ['packages/*'],
			packageManager: 'pnpm@12.15.0',
			...extraPkgJson,
		}),
	);
};

const writePlugin = async (rootDir: string, pluginName: string, moduleSource: string) => {
	const pluginDir = join(rootDir, 'node_modules', ...pluginName.split('/'));
	await mkdir(pluginDir, { recursive: true });
	await writeFile(
		join(pluginDir, 'package.json'),
		JSON.stringify({ name: pluginName, type: 'module', main: './index.js' }),
	);
	await writeFile(join(pluginDir, 'index.js'), moduleSource);
};

describe('autotool (recursion guards and install cwd)', () => {
	let tempDir: string;
	const logger = noopLogger;

	beforeEach(async () => {
		tempDir = await mkdtemp(join(tmpdir(), 'autotool-recursion-'));
		vi.stubEnv(AUTOTOOL_RECURSION_DEPTH_ENV, undefined);
	});

	afterEach(async () => {
		vi.unstubAllEnvs();
		vi.clearAllMocks();
		await rm(tempDir, { recursive: true, force: true });
	});

	it.each([NaN, Infinity, -Infinity, 1.5, 0, -1])(
		'stops immediately for non-safe-integer or non-positive maxAllowedRecursion %s',
		async (limit) => {
			await writeWorkspaceRoot(tempDir);
			await writePlugin(
				tempDir,
				'autotool-plugin-never-run',
				`export default {
					name: 'autotool-plugin-never-run',
					elements: [{ executor: 'unknownExec', targetFile: 'a.txt' }],
				};\n`,
			);

			await expect(
				autotool({ cwd: tempDir, logger, maxAllowedRecursion: limit }),
			).resolves.toBeUndefined();
			expect(execFileSyncMock).not.toHaveBeenCalled();
		},
	);

	it.each(['-1', '0', '1.5', '2abc', 'NaN', ''])(
		'stops immediately for non-positive or malformed AUTOTOOL_RECURSION_DEPTH=%j',
		async (envValue) => {
			await writeWorkspaceRoot(tempDir);
			await writePlugin(
				tempDir,
				'autotool-plugin-never-run-env',
				`export default {
					name: 'autotool-plugin-never-run-env',
					elements: [{ executor: 'unknownExec', targetFile: 'a.txt' }],
				};\n`,
			);

			vi.stubEnv(AUTOTOOL_RECURSION_DEPTH_ENV, envValue);
			await expect(autotool({ cwd: tempDir, logger })).resolves.toBeUndefined();
			expect(execFileSyncMock).not.toHaveBeenCalled();
		},
	);

	it('recursively re-executes autotool when a newly added plugin is installed', async () => {
		await writeWorkspaceRoot(tempDir);
		await writePlugin(
			tempDir,
			'autotool-plugin-meta',
			`export default {
				name: 'autotool-plugin-meta',
				elements: [{
					executor: 'packageJson',
					packageKind: 'root',
					data: { devDependencies: { 'autotool-plugin-stage2': '^1.0.0' } },
				}],
			};\n`,
		);

		execFileSyncMock.mockImplementationOnce(() => {
			const stage2Dir = join(tempDir, 'node_modules', 'autotool-plugin-stage2');
			mkdirSync(stage2Dir, { recursive: true });
			writeFileSync(
				join(stage2Dir, 'package.json'),
				JSON.stringify({
					name: 'autotool-plugin-stage2',
					type: 'module',
					main: './index.js',
				}),
			);
			writeFileSync(
				join(stage2Dir, 'index.js'),
				`export default {
					name: 'autotool-plugin-stage2',
					elements: [{
						executor: 'packageJson',
						packageKind: 'root',
						data: { scripts: { stage2: 'ran' } },
					}],
				};\n`,
			);
		});

		await autotool({ cwd: tempDir, logger });

		expect(execFileSyncMock).toHaveBeenCalledTimes(1);
		expect(execFileSyncMock).toHaveBeenCalledWith(
			'pnpm',
			['install', '--ignore-scripts'],
			expect.objectContaining({
				cwd: tempDir,
				env: expect.objectContaining({
					[AUTOTOOL_RECURSION_DEPTH_ENV]: '2',
				}) as Record<string, string>,
			}),
		);

		const rootPkg = JSON.parse(await readFile(join(tempDir, 'package.json'), 'utf8')) as {
			scripts?: Record<string, string>;
			devDependencies?: Record<string, string>;
		};
		expect(rootPkg.devDependencies?.['autotool-plugin-stage2']).toBe('^1.0.0');
		expect(rootPkg.scripts?.['stage2']).toBe('ran');
	});

	it('installs once and does not run again when no plugin was added', async () => {
		await writeWorkspaceRoot(tempDir);
		await writePlugin(
			tempDir,
			'autotool-plugin-counter',
			`let run = 0;
			export default () => ({
				name: 'autotool-plugin-counter',
				elements: [{
					executor: 'packageJson',
					packageKind: 'root',
					data: { devDependencies: { counted: '^1.0.' + ++run } },
				}],
			});\n`,
		);

		await autotool({ cwd: tempDir, logger });

		expect(execFileSyncMock).toHaveBeenCalledTimes(1);
	});

	it('runs package manager install in workspace root when invoked from a subpackage and configures yarn env', async () => {
		await writeWorkspaceRoot(tempDir, { packageManager: 'yarn@4.5.0' }, 'yarn.lock');
		const subDir = join(tempDir, 'packages', 'sub');
		await mkdir(subDir, { recursive: true });
		await writeFile(
			join(subDir, 'package.json'),
			JSON.stringify({ name: 'sub', keywords: [AUTOTOOL_MARK] }),
		);

		await writePlugin(
			subDir,
			'autotool-plugin-sub-dep',
			`export default {
				name: 'autotool-plugin-sub-dep',
				elements: [{
					executor: 'packageJson',
					packageKind: 'regular',
					data: { devDependencies: { vitest: '^2.0.0' } },
				}],
			};\n`,
		);

		await autotool({ cwd: subDir, logger });

		expect(execFileSyncMock).toHaveBeenCalledTimes(1);
		expect(execFileSyncMock).toHaveBeenCalledWith(
			'yarn',
			['install'],
			expect.objectContaining({
				cwd: tempDir,
				env: expect.objectContaining({
					YARN_ENABLE_SCRIPTS: '0',
					[AUTOTOOL_RECURSION_DEPTH_ENV]: '2',
				}) as Record<string, string>,
			}),
		);
	});

	it('detects Yarn Berry via yarn.lock and .yarnrc.yml when packageManager is omitted', async () => {
		await writeWorkspaceRoot(tempDir, { packageManager: undefined }, 'yarn.lock');
		await writeFile(join(tempDir, '.yarnrc.yml'), 'nodeLinker: node-modules\n');
		await writePlugin(
			tempDir,
			'autotool-plugin-yarn-berry',
			`export default {
				name: 'autotool-plugin-yarn-berry',
				elements: [{
					executor: 'packageJson',
					packageKind: 'root',
					data: { devDependencies: { vitest: '^2.0.0' } },
				}],
			};\n`,
		);

		await autotool({ cwd: tempDir, logger });

		expect(execFileSyncMock).toHaveBeenCalledWith(
			'yarn',
			['install'],
			expect.objectContaining({
				cwd: tempDir,
				env: expect.objectContaining({ YARN_ENABLE_SCRIPTS: '0' }) as Record<
					string,
					string
				>,
			}),
		);
	});

	it('detects Yarn Berry via yarn.lock __metadata header when packageManager and .yarnrc.yml are absent', async () => {
		await writeWorkspaceRoot(tempDir, { packageManager: undefined }, 'yarn.lock');
		await writeFile(join(tempDir, 'yarn.lock'), '__metadata:\n  version: 8\n');
		await writePlugin(
			tempDir,
			'autotool-plugin-yarn-lock-berry',
			`export default {
				name: 'autotool-plugin-yarn-lock-berry',
				elements: [{
					executor: 'packageJson',
					packageKind: 'root',
					data: { devDependencies: { vitest: '^2.0.0' } },
				}],
			};\n`,
		);

		await autotool({ cwd: tempDir, logger });

		expect(execFileSyncMock).toHaveBeenCalledWith(
			'yarn',
			['install'],
			expect.objectContaining({
				cwd: tempDir,
				env: expect.objectContaining({ YARN_ENABLE_SCRIPTS: '0' }) as Record<
					string,
					string
				>,
			}),
		);
	});

	it('uses --ignore-scripts for yarn@1.22.22 and omits it for yarn@10.0.0', async () => {
		const yarn1Dir = join(tempDir, 'yarn1');
		const yarn10Dir = join(tempDir, 'yarn10');
		await mkdir(yarn1Dir, { recursive: true });
		await mkdir(yarn10Dir, { recursive: true });

		await writeWorkspaceRoot(yarn1Dir, { packageManager: 'yarn@1.22.22' }, 'yarn.lock');
		await writePlugin(
			yarn1Dir,
			'autotool-plugin-yarn1',
			`export default {
				name: 'autotool-plugin-yarn1',
				elements: [{
					executor: 'packageJson',
					packageKind: 'root',
					data: { devDependencies: { vitest: '^2.0.0' } },
				}],
			};\n`,
		);

		await writeWorkspaceRoot(yarn10Dir, { packageManager: 'yarn@10.0.0' }, 'yarn.lock');
		await writePlugin(
			yarn10Dir,
			'autotool-plugin-yarn10',
			`export default {
				name: 'autotool-plugin-yarn10',
				elements: [{
					executor: 'packageJson',
					packageKind: 'root',
					data: { devDependencies: { vitest: '^2.0.0' } },
				}],
			};\n`,
		);

		await autotool({ cwd: yarn1Dir, logger });
		await autotool({ cwd: yarn10Dir, logger });

		expect(execFileSyncMock).toHaveBeenNthCalledWith(
			1,
			'yarn',
			['install', '--ignore-scripts'],
			expect.objectContaining({
				cwd: yarn1Dir,
				env: expect.objectContaining({ YARN_ENABLE_SCRIPTS: '0' }) as Record<
					string,
					string
				>,
			}),
		);
		expect(execFileSyncMock).toHaveBeenNthCalledWith(
			2,
			'yarn',
			['install'],
			expect.objectContaining({
				cwd: yarn10Dir,
				env: expect.objectContaining({ YARN_ENABLE_SCRIPTS: '0' }) as Record<
					string,
					string
				>,
			}),
		);
	});
});
