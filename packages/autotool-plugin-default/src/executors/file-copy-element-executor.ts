import { fillStringWithTemplateVariables } from '@alexaegis/common';
import { turnIntoExecutable } from '@alexaegis/fs';
import { getPackageJsonTemplateVariables, type WorkspacePackage } from '@alexaegis/workspace-tools';
import {
	getAssumedFinalInstallLocationOfPackage,
	isManagedContent,
	isPathWithinDirectory,
	resolvePluginSourceFilePath,
	type AutotoolElementApplyOptions,
	type AutotoolElementExecutor,
	type AutotoolElementFileCopy,
} from 'autotool-plugin';
import { lstat, mkdir, readFile, realpath, unlink, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import type { BuiltInParserName, Options as PrettierOptions } from 'prettier';

const sourceContentCacheByRun = new WeakMap<
	readonly WorkspacePackage[],
	Map<string, Promise<string>>
>();

const readSourceFileCached = async (
	runKey: readonly WorkspacePackage[],
	sourceFilePath: string,
): Promise<string> => {
	let runCache = sourceContentCacheByRun.get(runKey);
	if (!runCache) {
		runCache = new Map<string, Promise<string>>();
		sourceContentCacheByRun.set(runKey, runCache);
	}

	const cached = runCache.get(sourceFilePath);
	if (cached) {
		return cached;
	}

	const readSourceFile = async (): Promise<string> => {
		try {
			return await readFile(sourceFilePath, { encoding: 'utf8' });
		} catch (error) {
			runCache.delete(sourceFilePath);
			throw error;
		}
	};
	const readPromise = readSourceFile();
	runCache.set(sourceFilePath, readPromise);
	return readPromise;
};

const formatWithPrettier = async (
	content: string,
	filepath: string,
	formatOption: true | BuiltInParserName,
	options: AutotoolElementApplyOptions,
): Promise<string> => {
	let prettier;
	try {
		prettier = await import('prettier');
	} catch (error) {
		options.logger.warn('loading prettier failed', error);
		return content;
	}

	try {
		const resolvedConfig =
			(await prettier.resolveConfig(filepath, { editorconfig: true })) ??
			(await prettier.resolveConfig(join(options.cwd, '.prettierrc'), {
				editorconfig: true,
			}));

		const prettierOptions: PrettierOptions = {
			...resolvedConfig,
			filepath,
			...(typeof formatOption === 'string' && { parser: formatOption }),
		};

		return await prettier.format(content, prettierOptions);
	} catch (error) {
		options.logger.error('prettier format failed', error);
		return content;
	}
};

/**
 * Defines how and when files should be copied.
 *
 * The target file is checked for management before this executor runs in
 * packages/autotool/src/internal/execute-elements-on-package.function.ts.
 */
export const autotoolElementFileCopyExecutor: AutotoolElementExecutor<AutotoolElementFileCopy> = {
	type: 'fileCopy',
	execute: async (element, target, options): Promise<void> => {
		const templateVariables = getPackageJsonTemplateVariables(target.targetPackage.packageJson);
		templateVariables['relativePathFromPackageToRoot'] =
			relative(target.targetPackage.packagePath, target.rootPackage.packagePath).replaceAll(
				'\\',
				'/',
			) || '.';
		Object.assign(templateVariables, element.templateVariables);

		const sourcePackagePath = getAssumedFinalInstallLocationOfPackage(
			target.rootPackage,
			element.sourcePluginPackageName,
		);
		const sourceFilePath = resolvePluginSourceFilePath(sourcePackagePath, element.sourceFile);
		options.logger.trace('Copy file from', sourceFilePath);

		const [realSourcePackagePath, realSourceFilePath] = await Promise.all([
			realpath(sourcePackagePath),
			realpath(sourceFilePath),
		]);
		if (!isPathWithinDirectory(realSourcePackagePath, realSourceFilePath)) {
			throw new Error(
				`Source file "${element.sourceFile}" resolves outside plugin directory "${sourcePackagePath}"`,
			);
		}

		let fileContent = await readSourceFileCached(target.allWorkspacePackages, sourceFilePath);
		options.logger.silly('filecontent read from source file', sourceFilePath, fileContent);

		fileContent =
			element.transformers?.reduce(
				(content, transformer) => transformer(content),
				fileContent,
			) ?? fileContent;
		options.logger.silly('filecontent ran through transformers', fileContent);

		fileContent = fillStringWithTemplateVariables(fileContent, templateVariables);
		options.logger.silly('filecontent filled with template variables', fileContent);

		if (!isManagedContent(fileContent)) {
			options.logger.warn(
				`File ${relative(
					target.rootPackage.packagePath,
					sourceFilePath,
				)} is not managed, it won't be overwritten on the next run unless forced!`,
			);
		}

		const prettierOption = element.formatWithPrettier;
		if (prettierOption) {
			fileContent = await formatWithPrettier(
				fileContent,
				target.targetFilePathAbsolute,
				prettierOption,
				options,
			);
		}

		options.logger.silly('filecontent formatted using prettier (first 50 char):', fileContent);

		if (options.dry) {
			options.logger.info('(Dry) Pretending to make sure target file has a directory...');
		} else {
			options.logger.info('Making sure target file has a directory...');
			await mkdir(dirname(target.targetFilePathAbsolute), { recursive: true });
		}

		if (options.dry) {
			options.logger.info(
				`(Dry) Pretending to copy ${element.sourceFile} to ${target.targetFilePackageRelative}...`,
			);

			if (element.markAsExecutable) {
				options.logger.info(
					`(Dry) Pretending to mark ${target.targetFilePackageRelative} as executable...`,
				);
			}
		} else {
			options.logger.info(
				`Copying ${element.sourceFile} to ${target.targetFilePackageRelative}...`,
			);

			try {
				try {
					const existingStats = await lstat(target.targetFilePathAbsolute);
					if (existingStats.isSymbolicLink()) {
						await unlink(target.targetFilePathAbsolute);
					}
				} catch (error) {
					if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
						throw error;
					}
				}

				await writeFile(target.targetFilePathAbsolute, fileContent);
				if (element.markAsExecutable) {
					options.logger.info(
						`Marking ${target.targetFilePackageRelative} as executable...`,
					);
					await turnIntoExecutable(target.targetFilePathAbsolute, options);
				}
			} catch (error) {
				options.logger.error('Error happened during execution!', error);
				throw error;
			}
		}
	},
};
