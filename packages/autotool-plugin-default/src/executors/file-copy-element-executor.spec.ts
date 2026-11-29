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
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { autotoolElementFileCopyExecutor } from './file-copy-element-executor.js';

const createEnoent = (): NodeJS.ErrnoException => {
	const error = new Error('ENOENT') as NodeJS.ErrnoException;
	error.code = 'ENOENT';
	return error;
};

const cpMock = vi.hoisted(() => vi.fn());
const lstatMock = vi.hoisted(() => vi.fn());
const mkdirMock = vi.hoisted(() => vi.fn());
const realpathMock = vi.hoisted(() => vi.fn((p: string) => Promise.resolve(p)));
const unlinkMock = vi.hoisted(() => vi.fn());
const writeFileMock = vi.hoisted(() => vi.fn());
const readFileMock = vi.hoisted(() => vi.fn());

vi.mock('node:fs/promises', () => {
	return {
		cp: cpMock,
		lstat: lstatMock,
		mkdir: mkdirMock,
		realpath: realpathMock,
		unlink: unlinkMock,
		writeFile: writeFileMock,
		readFile: readFileMock,
	};
});

const turnIntoExecutableMock = vi.hoisted(() => vi.fn());

vi.mock('@alexaegis/fs', () => {
	return {
		turnIntoExecutable: turnIntoExecutableMock,
	};
});

describe('autotoolElementFileCopyExecutor', () => {
	const fakeCopyElementFromOrgPackage: AppliedElement<AutotoolElementFileCopy> = {
		executor: 'fileCopy',
		sourceFile: 'file',
		sourcePluginPackageName: '@org/foo',
	};

	const fakeCopyElement: AppliedElement<AutotoolElementFileCopy> = {
		executor: 'fileCopy',
		sourceFile: 'file',
		sourcePluginPackageName: 'foo',
	};

	const packageManager: PackageManager = {
		name: 'pnpm',
		installCommand: 'pnpm install',
	};

	const { mockLogger, logger } = createMockLogger(vi);

	const defaultOptions: AutotoolElementApplyOptions = {
		cwd: '/project',
		dry: false,
		logger,
		force: false,
	};

	const rootPackage: WorkspacePackage = {
		workspacePackagePatterns: [],
		packageJson: {},
		packageJsonPath: '/project/package.json',
		packageKind: 'root',
		packagePath: '/project',
		packagePathFromRootPackage: '.',
	};

	const targetPackage: WorkspacePackage = {
		packageJson: {
			name: 'targetPackageName',
		},
		packageJsonPath: '/project/projects/foo/package.json',
		packageKind: 'regular',
		packagePath: '/project/projects/foo',
		packagePathFromRootPackage: 'projects/foo',
	};

	const createTarget = (overrides: Partial<ElementTarget> = {}): ElementTarget => ({
		targetFilePackageRelative: 'foo.txt',
		targetFilePath: 'projects/foo/foo.txt',
		targetFilePathAbsolute: '/project/projects/foo/foo.txt',
		rootPackage,
		targetPackage,
		allWorkspacePackages: [rootPackage, targetPackage],
		packageManager,
		...overrides,
	});

	beforeEach(() => {
		lstatMock.mockRejectedValue(createEnoent());
		readFileMock.mockResolvedValue(`// ${AUTOTOOL_MARK}\n`);
	});

	afterEach(() => {
		vi.clearAllMocks();
	});

	describe('valid cases', () => {
		it('should copy the target file using readFile and writeFile', async () => {
			const content = `// ${AUTOTOOL_MARK}\ncontent`;
			const target = createTarget();
			readFileMock.mockResolvedValueOnce(content);

			await autotoolElementFileCopyExecutor.execute(fakeCopyElement, target, defaultOptions);

			expect(mkdirMock).toHaveBeenCalledWith('/project/projects/foo', { recursive: true });
			expect(readFileMock).toHaveBeenCalledWith('/project/node_modules/foo/file', {
				encoding: 'utf8',
			});
			expect(writeFileMock).toHaveBeenCalledWith(target.targetFilePathAbsolute, content);
			expect(cpMock).not.toHaveBeenCalled();

			expect(mockLogger.info).toHaveBeenCalled();
			expect(mockLogger.warn).not.toHaveBeenCalled();
			expect(mockLogger.error).not.toHaveBeenCalled();
		});

		it('should create nested parent directories before copying', async () => {
			const content = `// ${AUTOTOOL_MARK}\ncontent`;
			readFileMock.mockResolvedValueOnce(content);
			const deeperTarget = createTarget({
				targetFilePackageRelative: 'nested/foo.txt',
				targetFilePath: 'projects/foo/nested/foo.txt',
				targetFilePathAbsolute: '/project/projects/foo/nested/foo.txt',
			});

			await autotoolElementFileCopyExecutor.execute(
				fakeCopyElement,
				deeperTarget,
				defaultOptions,
			);

			expect(mkdirMock).toHaveBeenCalledWith('/project/projects/foo/nested', {
				recursive: true,
			});
			expect(writeFileMock).toHaveBeenCalledWith(
				deeperTarget.targetFilePathAbsolute,
				content,
			);
			expect(mockLogger.warn).not.toHaveBeenCalled();
			expect(mockLogger.error).not.toHaveBeenCalled();
		});

		it('should read from a scoped node_modules folder when the source package has a scope', async () => {
			const content = `// ${AUTOTOOL_MARK}\ncontent`;
			const target = createTarget();
			readFileMock.mockResolvedValueOnce(content);

			await autotoolElementFileCopyExecutor.execute(fakeCopyElementFromOrgPackage, target, {
				cwd: 'root',
				dry: false,
				logger,
				force: false,
			});

			expect(readFileMock).toHaveBeenCalledWith('/project/node_modules/@org/foo/file', {
				encoding: 'utf8',
			});
			expect(writeFileMock).toHaveBeenCalledWith(target.targetFilePathAbsolute, content);
			expect(mockLogger.warn).not.toHaveBeenCalled();
			expect(mockLogger.error).not.toHaveBeenCalled();
		});

		it('should mark the copied file as executable if requested', async () => {
			const content = `// ${AUTOTOOL_MARK}\n`;
			const target = createTarget();
			readFileMock.mockResolvedValueOnce(content);

			await autotoolElementFileCopyExecutor.execute(
				{ ...fakeCopyElement, markAsExecutable: true },
				target,
				defaultOptions,
			);

			expect(writeFileMock).toHaveBeenCalledWith(target.targetFilePathAbsolute, content);
			expect(turnIntoExecutableMock).toHaveBeenCalledWith(
				target.targetFilePathAbsolute,
				defaultOptions,
			);
			expect(mockLogger.warn).not.toHaveBeenCalled();
			expect(mockLogger.error).not.toHaveBeenCalled();
		});

		describe('templates', () => {
			it('should substitute default template variables', async () => {
				const content = `${AUTOTOOL_MARK}:\${relativePathFromPackageToRoot}\${packageName}`;
				const target = createTarget();
				readFileMock.mockResolvedValueOnce(content);

				await autotoolElementFileCopyExecutor.execute(
					fakeCopyElement,
					target,
					defaultOptions,
				);

				expect(writeFileMock).toHaveBeenCalledWith(
					target.targetFilePathAbsolute,
					`${AUTOTOOL_MARK}:../..${target.targetPackage.packageJson.name ?? ''}`,
				);
				expect(mockLogger.warn).not.toHaveBeenCalled();
			});

			it('should substitute . for relativePathFromPackageToRoot on the root package', async () => {
				const content = `${AUTOTOOL_MARK}:\${relativePathFromPackageToRoot}`;
				const target = createTarget({ targetPackage: rootPackage });
				readFileMock.mockResolvedValueOnce(content);

				await autotoolElementFileCopyExecutor.execute(
					fakeCopyElement,
					target,
					defaultOptions,
				);

				expect(writeFileMock).toHaveBeenCalledWith(
					target.targetFilePathAbsolute,
					`${AUTOTOOL_MARK}:.`,
				);
				expect(mockLogger.warn).not.toHaveBeenCalled();
			});

			it('should apply transformers before template substitution and managed mark check', async () => {
				const target = createTarget({ targetPackage: rootPackage });
				readFileMock.mockResolvedValueOnce('');

				await autotoolElementFileCopyExecutor.execute(
					{
						...fakeCopyElement,
						transformers: [() => `${AUTOTOOL_MARK}:\${relativePathFromPackageToRoot}`],
					},
					target,
					defaultOptions,
				);

				expect(writeFileMock).toHaveBeenCalledWith(
					target.targetFilePathAbsolute,
					`${AUTOTOOL_MARK}:.`,
				);
				expect(mockLogger.warn).not.toHaveBeenCalled();
			});

			it('should substitute custom template variables', async () => {
				const customTemplateVariable = 'custom-value';
				const content = `${AUTOTOOL_MARK}:\${relativePathFromPackageToRoot}\${packageName}\${custom}`;
				const target = createTarget();
				readFileMock.mockResolvedValueOnce(content);

				await autotoolElementFileCopyExecutor.execute(
					{ ...fakeCopyElement, templateVariables: { custom: customTemplateVariable } },
					target,
					defaultOptions,
				);

				expect(writeFileMock).toHaveBeenCalledWith(
					target.targetFilePathAbsolute,
					`${AUTOTOOL_MARK}:../..${target.targetPackage.packageJson.name ?? ''}${customTemplateVariable}`,
				);
				expect(mockLogger.warn).not.toHaveBeenCalled();
			});
		});

		describe('dry mode', () => {
			it('should not create directories or write files in dry mode', async () => {
				const content = `// ${AUTOTOOL_MARK}\ncontent`;
				const target = createTarget();
				readFileMock.mockResolvedValueOnce(content);

				await autotoolElementFileCopyExecutor.execute(
					{ ...fakeCopyElement, markAsExecutable: true },
					target,
					{ ...defaultOptions, dry: true },
				);

				expect(mkdirMock).not.toHaveBeenCalled();
				expect(readFileMock).toHaveBeenCalledWith('/project/node_modules/foo/file', {
					encoding: 'utf8',
				});
				expect(writeFileMock).not.toHaveBeenCalled();
				expect(mockLogger.warn).not.toHaveBeenCalled();
			});
		});
	});

	describe('invalid cases', () => {
		it('should warn if the transformed file content is not managed', async () => {
			const target = createTarget();
			readFileMock.mockResolvedValueOnce('unmanaged content');

			await autotoolElementFileCopyExecutor.execute(fakeCopyElement, target, defaultOptions);

			expect(writeFileMock).toHaveBeenCalledWith(
				target.targetFilePathAbsolute,
				'unmanaged content',
			);
			expect(mockLogger.warn).toHaveBeenCalled();
			expect(mockLogger.error).not.toHaveBeenCalled();
		});

		it('should log and reject when write fails without marking executable', async () => {
			const error = new Error('Something went wrong!');
			const target = createTarget();
			writeFileMock.mockRejectedValueOnce(error);

			await expect(
				autotoolElementFileCopyExecutor.execute(
					{ ...fakeCopyElement, markAsExecutable: true },
					target,
					defaultOptions,
				),
			).rejects.toBe(error);

			expect(turnIntoExecutableMock).not.toHaveBeenCalled();
			expect(mockLogger.error).toHaveBeenCalled();
		});
	});
});
