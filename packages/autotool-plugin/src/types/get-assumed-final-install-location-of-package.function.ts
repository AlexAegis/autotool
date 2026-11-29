import type { RootWorkspacePackage } from '@alexaegis/workspace-tools';
import { isAbsolute, join, posix, relative, resolve, sep, win32 } from 'node:path';

const VALID_UNSCOPED_PACKAGE_SEGMENT = /^(?!\.\.?$)[a-zA-Z0-9._~-]+$/;
const VALID_SCOPED_PACKAGE_SCOPE = /^@(?!\.\.?$)[a-zA-Z0-9._~-]+$/;

export const isValidPackageName = (packageJsonName: string): boolean => {
	if (!packageJsonName || packageJsonName.includes('\\') || packageJsonName.includes('\0')) {
		return false;
	}

	const segments = packageJsonName.split('/');
	if (segments.length === 1) {
		return VALID_UNSCOPED_PACKAGE_SEGMENT.test(segments[0] ?? '');
	}

	if (segments.length === 2) {
		return (
			VALID_SCOPED_PACKAGE_SCOPE.test(segments[0] ?? '') &&
			VALID_UNSCOPED_PACKAGE_SEGMENT.test(segments[1] ?? '')
		);
	}

	return false;
};

export const isPathWithinDirectory = (directoryPath: string, candidatePath: string): boolean => {
	const resolvedDir = resolve(directoryPath);
	const resolvedCandidate = resolve(candidatePath);
	const rel = relative(resolvedDir, resolvedCandidate);
	return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
};

export const getAssumedFinalInstallLocationOfPackage = (
	rootWorkspacePackage: RootWorkspacePackage,
	packageJsonName: string,
): string => {
	if (!isValidPackageName(packageJsonName)) {
		throw new Error(`Invalid package name: "${packageJsonName}"`);
	}

	const segments = packageJsonName.split('/');
	const nodeModulesPath = join(rootWorkspacePackage.packagePath, 'node_modules');
	const installPath = join(nodeModulesPath, ...segments);

	if (!isPathWithinDirectory(nodeModulesPath, installPath)) {
		throw new Error(`Package "${packageJsonName}" resolves outside node_modules`);
	}

	return installPath;
};

export const resolvePluginSourceFilePath = (
	sourcePackagePath: string,
	sourceFile: string,
): string => {
	if (
		!sourceFile ||
		sourceFile.includes('\0') ||
		/^[A-Za-z]:/.test(sourceFile) ||
		isAbsolute(sourceFile) ||
		posix.isAbsolute(sourceFile) ||
		win32.isAbsolute(sourceFile)
	) {
		throw new Error(`Invalid source file path: "${sourceFile}"`);
	}

	const resolvedBase = resolve(sourcePackagePath);
	const resolvedSource = resolve(resolvedBase, sourceFile);
	const rel = relative(resolvedBase, resolvedSource);

	if (rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
		throw new Error(
			`Source file "${sourceFile}" resolves outside plugin directory "${sourcePackagePath}"`,
		);
	}

	return join(sourcePackagePath, rel);
};
