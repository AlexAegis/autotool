import { toAbsolute } from '@alexaegis/fs';
import {
	getAssumedFinalInstallLocationOfPackage,
	isManagedFile,
	isPathWithinDirectory,
	resolvePluginSourceFilePath,
	type AutotoolElementExecutor,
	type AutotoolElementFileSymlink,
} from 'autotool-plugin';
import { lstat, mkdir, readlink, realpath, stat, symlink, unlink } from 'node:fs/promises';
import { dirname, relative } from 'node:path';

export const autotoolElementFileSymlinkExecutor: AutotoolElementExecutor<AutotoolElementFileSymlink> =
	{
		type: 'fileSymlink',
		execute: async (element, target, options): Promise<void> => {
			const sourcePackagePath = getAssumedFinalInstallLocationOfPackage(
				target.rootPackage,
				element.sourcePluginPackageName,
			);
			const sourceFilePath = resolvePluginSourceFilePath(
				sourcePackagePath,
				element.sourceFile,
			);
			options.logger.trace('Symlink file from', sourceFilePath);

			let sourceStats;
			try {
				sourceStats = await stat(sourceFilePath);
			} catch (error) {
				throw new Error(`Source file does not exist: "${sourceFilePath}"`, {
					cause: error,
				});
			}

			if (sourceStats.isDirectory()) {
				throw new Error(`Source path is a directory, not a file: "${sourceFilePath}"`);
			}

			const [realSourcePackagePath, realSourceFilePath] = await Promise.all([
				realpath(sourcePackagePath),
				realpath(sourceFilePath),
			]);
			if (!isPathWithinDirectory(realSourcePackagePath, realSourceFilePath)) {
				throw new Error(
					`Source file "${element.sourceFile}" resolves outside plugin directory "${sourcePackagePath}"`,
				);
			}

			const isSourceFileManaged = await isManagedFile(sourceFilePath);
			if (!isSourceFileManaged) {
				options.logger.warn(
					`File ${relative(
						target.rootPackage.packagePath,
						sourceFilePath,
					)} is not managed, it won't be overwritten on the next run unless forced!`,
				);
			}

			const targetDir = dirname(target.targetFilePathAbsolute);
			const relativeFromTargetBackToFile = relative(
				targetDir,
				toAbsolute(sourceFilePath, options),
			);

			if (options.dry) {
				options.logger.info('(Dry) Pretending to make sure target file has a directory...');
				options.logger.info(
					`(Dry) Pretending to create symlink at ${target.targetFilePath} to link to ${relativeFromTargetBackToFile} from the target!`,
				);
				return;
			}

			options.logger.info('Making sure target file has a directory...');
			await mkdir(targetDir, { recursive: true });

			try {
				const existingStats = await lstat(target.targetFilePathAbsolute);
				if (existingStats.isSymbolicLink()) {
					const existingLinkTarget = await readlink(target.targetFilePathAbsolute);
					if (existingLinkTarget === relativeFromTargetBackToFile) {
						options.logger.info(
							`Symlink at ${target.targetFilePath} already points to ${relativeFromTargetBackToFile}`,
						);
						return;
					}
					await unlink(target.targetFilePathAbsolute);
				} else if (existingStats.isDirectory()) {
					throw new Error(
						`Cannot replace directory with symlink at "${target.targetFilePathAbsolute}"`,
					);
				} else {
					await unlink(target.targetFilePathAbsolute);
				}
			} catch (error) {
				if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
					throw error;
				}
			}

			await symlink(relativeFromTargetBackToFile, target.targetFilePathAbsolute);
			options.logger.info(
				`Created symlink at ${target.targetFilePath} to link to ${relativeFromTargetBackToFile} from the target!`,
			);
		},
	};
