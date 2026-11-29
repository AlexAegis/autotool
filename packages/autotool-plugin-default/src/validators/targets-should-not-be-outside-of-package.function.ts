import type { AutotoolElementValidator, ElementError } from 'autotool-plugin';
import { lstat, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, posix, relative, resolve, sep, win32 } from 'node:path';
import { getErrorSourcesFromPackageElement } from './helpers/get-error-source.function.js';

const isWithinRoot = (rootPath: string, candidatePath: string): boolean => {
	const rel = relative(rootPath, candidatePath);
	return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
};

const isParentDirectoryOutsideRealRoot = async (
	startDir: string,
	stopDir: string,
	realPackagePath: string,
): Promise<boolean> => {
	let current = startDir;
	for (;;) {
		try {
			const resolvedCurrent = await realpath(current);
			return !isWithinRoot(realPackagePath, resolvedCurrent);
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
				return true;
			}
		}

		try {
			await lstat(current);
			return true;
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
				return true;
			}
		}

		if (current === stopDir) {
			return true;
		}

		const parent = dirname(current);
		if (parent === current) {
			return true;
		}
		current = parent;
	}
};

const isTargetOutsidePackage = async (
	packagePath: string,
	targetFile: string,
	realPackagePath: string | undefined,
): Promise<boolean> => {
	if (
		!targetFile ||
		targetFile.includes('\0') ||
		/^[A-Za-z]:/.test(targetFile) ||
		isAbsolute(targetFile) ||
		posix.isAbsolute(targetFile) ||
		win32.isAbsolute(targetFile)
	) {
		return true;
	}

	const resolvedPackagePath = resolve(packagePath);
	const resolvedTargetPath = resolve(resolvedPackagePath, targetFile);
	const rel = relative(resolvedPackagePath, resolvedTargetPath);

	if (rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
		return true;
	}

	if (realPackagePath) {
		const targetParent = dirname(resolvedTargetPath);
		if (
			await isParentDirectoryOutsideRealRoot(
				targetParent,
				resolvedPackagePath,
				realPackagePath,
			)
		) {
			return true;
		}
	}

	return false;
};

/**
 * Checks that every target file resolves inside the workspacePackage.
 */
export const validateTargetsAreNotOutsideOfPackage: AutotoolElementValidator = async (
	workspacePackageElementsByTarget,
) => {
	const packagePath = workspacePackageElementsByTarget.workspacePackage.packagePath;
	let realPackagePath: string | undefined;
	let packageRealpathFailed = false;
	if (packagePath) {
		const resolvedPackagePath = resolve(packagePath);
		try {
			realPackagePath = await realpath(resolvedPackagePath);
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
				try {
					await lstat(resolvedPackagePath);
					packageRealpathFailed = true;
				} catch (lstatError) {
					if ((lstatError as NodeJS.ErrnoException).code !== 'ENOENT') {
						packageRealpathFailed = true;
					}
				}
			} else {
				packageRealpathFailed = true;
			}
		}
	}

	const errors: ElementError[] = [];
	for (const [targetFile, packageElements] of Object.entries(
		workspacePackageElementsByTarget.targetedElementsByFile,
	)) {
		if (
			packageRealpathFailed ||
			(await isTargetOutsidePackage(packagePath, targetFile, realPackagePath))
		) {
			errors.push({
				code: 'ETARGETISOUTSIDE',
				message: `Target ${targetFile} is pointing outside of the package!`,
				targetFile,
				...getErrorSourcesFromPackageElement(packageElements),
			});
		}
	}

	return errors;
};
