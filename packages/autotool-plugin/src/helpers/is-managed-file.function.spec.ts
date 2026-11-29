import type { PathLike } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AUTOTOOL_MARK, isManagedFile } from './is-managed-file.function.js';

const createErrnoError = (code: string, message: string): NodeJS.ErrnoException => {
	const error = new Error(message) as NodeJS.ErrnoException;
	error.code = code;
	return error;
};

const makeStats = (kind: 'file' | 'directory' | 'symlink') => ({
	isFile: () => kind === 'file',
	isDirectory: () => kind === 'directory',
	isSymbolicLink: () => kind === 'symlink',
});

const lstatMock = vi.hoisted(() => vi.fn());
const statMock = vi.hoisted(() => vi.fn());
const readFileMock = vi.hoisted(() => vi.fn());

vi.mock('node:fs/promises', () => {
	return {
		lstat: lstatMock,
		stat: statMock,
		readFile: readFileMock,
	};
});

describe('isManagedFile', () => {
	afterEach(() => {
		vi.clearAllMocks();
	});

	it('should return true if the file contains the mark', async () => {
		lstatMock.mockResolvedValueOnce(makeStats('file'));
		readFileMock.mockResolvedValueOnce(AUTOTOOL_MARK);

		expect(await isManagedFile('distributed')).toBe(true);
	});

	it('should return false if the file does not contain the mark', async () => {
		lstatMock.mockResolvedValueOnce(makeStats('file'));
		readFileMock.mockResolvedValueOnce('edited');

		expect(await isManagedFile('edited')).toBe(false);
	});

	it('should return true if the file does not exist (ENOENT)', async () => {
		lstatMock.mockRejectedValueOnce(createErrnoError('ENOENT', 'no such file'));

		expect(await isManagedFile('nonexistent')).toBe(true);
	});

	it('should return false on EACCES errors', async () => {
		lstatMock.mockRejectedValueOnce(createErrnoError('EACCES', 'permission denied'));

		expect(await isManagedFile('protected')).toBe(false);
	});

	it('should return false on EISDIR errors or directories', async () => {
		lstatMock.mockResolvedValueOnce(makeStats('directory'));
		expect(await isManagedFile('dir')).toBe(false);

		lstatMock.mockResolvedValueOnce(makeStats('file'));
		readFileMock.mockRejectedValueOnce(
			createErrnoError('EISDIR', 'illegal operation on a directory'),
		);
		expect(await isManagedFile('dir-race')).toBe(false);
	});

	it('should return false on dangling symlinks instead of conflating with ENOENT', async () => {
		lstatMock.mockResolvedValueOnce(makeStats('symlink'));
		statMock.mockRejectedValueOnce(createErrnoError('ENOENT', 'dangling target'));

		expect(await isManagedFile('dangling-link')).toBe(false);
		expect(readFileMock).not.toHaveBeenCalled();
	});

	it('should return false for symlinks pointing to non-regular targets without reading them', async () => {
		lstatMock.mockResolvedValueOnce(makeStats('symlink'));
		statMock.mockResolvedValueOnce(makeStats('directory'));

		expect(await isManagedFile('dir-link')).toBe(false);
		expect(readFileMock).not.toHaveBeenCalled();
	});

	it('should inspect symlink targets for the managed mark', async () => {
		lstatMock.mockResolvedValueOnce(makeStats('symlink'));
		statMock.mockResolvedValueOnce(makeStats('file'));
		readFileMock.mockResolvedValueOnce(`// ${AUTOTOOL_MARK}`);
		expect(await isManagedFile('managed-link')).toBe(true);

		lstatMock.mockResolvedValueOnce(makeStats('symlink'));
		statMock.mockResolvedValueOnce(makeStats('file'));
		readFileMock.mockResolvedValueOnce('plain content');
		expect(await isManagedFile('unmanaged-link')).toBe(false);
	});

	it('should handle readFile ENOENT race after lstat', async () => {
		lstatMock.mockResolvedValueOnce(makeStats('file'));
		readFileMock.mockImplementationOnce((_path: PathLike) => {
			throw createErrnoError('ENOENT', 'removed concurrently');
		});

		expect(await isManagedFile('vanished')).toBe(true);
	});
});
