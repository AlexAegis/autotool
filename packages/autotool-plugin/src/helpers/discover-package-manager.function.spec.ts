import { noopLogger } from '@alexaegis/logging';
import type { PackageJson, RootWorkspacePackage } from '@alexaegis/workspace-tools';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { normalizeAutotoolOptions } from '../plugin/autotool.function.options.js';
import { discoverPackageManager } from './discover-package-manager.function.js';

describe('discoverPackageManager', () => {
	let tempDir: string;

	const makeRootPackage = (
		packagePath: string,
		packageManager?: string,
	): RootWorkspacePackage => ({
		packageKind: 'root',
		workspacePackagePatterns: [],
		packagePath,
		packageJsonPath: join(packagePath, 'package.json'),
		packagePathFromRootPackage: '.',
		packageJson: {
			name: 'test-workspace',
			...(packageManager
				? { packageManager: packageManager as NonNullable<PackageJson['packageManager']> }
				: {}),
		},
	});

	beforeEach(async () => {
		tempDir = await mkdtemp(join(tmpdir(), 'autotool-pm-'));
	});

	afterEach(async () => {
		await rm(tempDir, { recursive: true, force: true });
	});

	it('discovers pnpm from pnpm-lock.yaml', async () => {
		await writeFile(join(tempDir, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n');
		const options = normalizeAutotoolOptions({ cwd: tempDir, logger: noopLogger });

		const result = await discoverPackageManager(makeRootPackage(tempDir), options);
		expect(result).toEqual({ name: 'pnpm', installCommand: 'pnpm install' });
	});

	it('discovers npm from package-lock.json', async () => {
		await writeFile(join(tempDir, 'package-lock.json'), '{}\n');
		const options = normalizeAutotoolOptions({ cwd: tempDir, logger: noopLogger });

		const result = await discoverPackageManager(makeRootPackage(tempDir), options);
		expect(result).toEqual({ name: 'npm', installCommand: 'npm install' });
	});

	it('discovers yarn from yarn.lock or packageManager field', async () => {
		await writeFile(join(tempDir, 'yarn.lock'), '\n');
		const options = normalizeAutotoolOptions({ cwd: tempDir, logger: noopLogger });

		const result = await discoverPackageManager(
			makeRootPackage(tempDir, 'yarn@4.5.0'),
			options,
		);
		expect(result).toEqual({ name: 'yarn', installCommand: 'yarn install' });
	});

	it('prefers the package manager with strictly more evidence', async () => {
		await writeFile(join(tempDir, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n');
		await writeFile(join(tempDir, 'package-lock.json'), '{}\n');
		const options = normalizeAutotoolOptions({ cwd: tempDir, logger: noopLogger });

		const result = await discoverPackageManager(
			makeRootPackage(tempDir, 'pnpm@12.15.0'),
			options,
		);
		expect(result.name).toBe('pnpm');
	});

	it('throws when no package manager evidence is present', async () => {
		const options = normalizeAutotoolOptions({ cwd: tempDir, logger: noopLogger });

		await expect(discoverPackageManager(makeRootPackage(tempDir), options)).rejects.toThrow(
			'No package manager can be determined!',
		);
	});

	it('throws when top package managers tie in evidence', async () => {
		await writeFile(join(tempDir, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n');
		await writeFile(join(tempDir, 'package-lock.json'), '{}\n');
		const options = normalizeAutotoolOptions({ cwd: tempDir, logger: noopLogger });

		await expect(discoverPackageManager(makeRootPackage(tempDir), options)).rejects.toThrow(
			/Ambiguous package manager evidence/,
		);
	});
});
