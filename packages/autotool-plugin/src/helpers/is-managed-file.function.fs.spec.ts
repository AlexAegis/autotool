import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AUTOTOOL_MARK, isManagedFile } from './is-managed-file.function.js';

describe('isManagedFile (real filesystem)', () => {
	let tempDir: string;

	beforeEach(async () => {
		tempDir = await mkdtemp(join(tmpdir(), 'autotool-is-managed-'));
	});

	afterEach(async () => {
		await rm(tempDir, { recursive: true, force: true });
	});

	it('returns true for a nonexistent file path', async () => {
		expect(await isManagedFile(join(tempDir, 'missing.txt'))).toBe(true);
	});

	it('returns true for a regular file containing the mark and false otherwise', async () => {
		const managedPath = join(tempDir, 'managed.txt');
		const unmanagedPath = join(tempDir, 'unmanaged.txt');
		await writeFile(managedPath, `// ${AUTOTOOL_MARK}\nhello`);
		await writeFile(unmanagedPath, 'hello');

		expect(await isManagedFile(managedPath)).toBe(true);
		expect(await isManagedFile(unmanagedPath)).toBe(false);
	});

	it('returns false for directories', async () => {
		const dirPath = join(tempDir, 'subdir');
		await mkdir(dirPath);

		expect(await isManagedFile(dirPath)).toBe(false);
	});

	it('distinguishes managed symlinks, unmanaged symlinks, and dangling symlinks', async () => {
		const managedTarget = join(tempDir, 'managed-src.txt');
		const unmanagedTarget = join(tempDir, 'unmanaged-src.txt');
		await writeFile(managedTarget, `// ${AUTOTOOL_MARK}\n`);
		await writeFile(unmanagedTarget, 'user file');

		const dirTarget = join(tempDir, 'linked-dir');
		await mkdir(dirTarget);

		const managedLink = join(tempDir, 'managed-link.txt');
		const unmanagedLink = join(tempDir, 'unmanaged-link.txt');
		const danglingLink = join(tempDir, 'dangling-link.txt');
		const dirLink = join(tempDir, 'dir-link');

		await symlink(managedTarget, managedLink);
		await symlink(unmanagedTarget, unmanagedLink);
		await symlink(join(tempDir, 'does-not-exist.txt'), danglingLink);
		await symlink(dirTarget, dirLink);

		expect(await isManagedFile(managedLink)).toBe(true);
		expect(await isManagedFile(unmanagedLink)).toBe(false);
		expect(await isManagedFile(danglingLink)).toBe(false);
		expect(await isManagedFile(dirLink)).toBe(false);
	});
});
