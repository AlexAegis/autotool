import type { AutotoolElementValidator, ElementError } from 'autotool-plugin';
import { minimatch } from 'minimatch';
import { isAbsolute, posix, relative, resolve, sep } from 'node:path';
import { getErrorSourcesFromPackageElement } from './helpers/get-error-source.function.js';

const isWithinDirectory = (directoryPath: string, candidatePath: string): boolean => {
	const rel = relative(directoryPath, candidatePath);
	return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
};

const normalizePosixTarget = (rawPath: string): string => {
	return posix.normalize(rawPath.replaceAll('\\', '/')).replace(/^\.\//, '').replace(/\/+$/, '');
};

const matchesWorkspacePatterns = (
	normalizedTarget: string,
	workspacePackagePatterns: string[],
): boolean => {
	let matched = false;
	for (const rawPattern of workspacePackagePatterns) {
		const isNegated = rawPattern.startsWith('!');
		const normalizedPattern = normalizePosixTarget(
			isNegated ? rawPattern.slice(1) : rawPattern,
		);
		if (!normalizedPattern) {
			continue;
		}

		const patternMatches =
			minimatch(normalizedTarget, `${normalizedPattern}/**`, { dot: true }) ||
			minimatch(normalizedTarget, normalizedPattern, { dot: true });
		if (patternMatches) {
			matched = !isNegated;
		}
	}
	return matched;
};

/**
 * Checks that root-level elements do not target files inside workspace sub-packages.
 */
export const validateRootElementNotModifyingPackages: AutotoolElementValidator = (
	workspacePackageElementsByTarget,
) => {
	const errors: ElementError[] = [];

	if (workspacePackageElementsByTarget.workspacePackage.packageKind === 'root') {
		const rootPath = resolve(workspacePackageElementsByTarget.workspacePackage.packagePath);
		const innerPackagePaths = workspacePackageElementsByTarget.allWorkspacePackages
			.filter((workspacePkg) => workspacePkg.packageKind !== 'root')
			.map((workspacePkg) => resolve(workspacePkg.packagePath));
		const workspacePackagePatterns =
			workspacePackageElementsByTarget.workspacePackage.workspacePackagePatterns;

		const elementsTargetingInsideAPackage = Object.entries(
			workspacePackageElementsByTarget.targetedElementsByFile,
		).flatMap(([target, elements]) => {
			const normalizedTarget = normalizePosixTarget(target);
			const resolvedTarget = resolve(rootPath, normalizedTarget);

			const targetsKnownInnerPackage = innerPackagePaths.some((innerPackagePath) =>
				isWithinDirectory(innerPackagePath, resolvedTarget),
			);

			const matchesWorkspacePattern = matchesWorkspacePatterns(
				normalizedTarget,
				workspacePackagePatterns,
			);

			return targetsKnownInnerPackage || matchesWorkspacePattern
				? elements.map((element) => ({ element, target }))
				: [];
		});

		if (elementsTargetingInsideAPackage.length > 0) {
			errors.push(
				...elementsTargetingInsideAPackage.map<ElementError>(
					(elementTargetingInsideAPackage) => ({
						code: 'ETRYINGTOMODIFYPKGFROMROOT',
						message: 'A workspace level element tries to modify a sub-package!',
						targetFile: elementTargetingInsideAPackage.target,
						...getErrorSourcesFromPackageElement([
							elementTargetingInsideAPackage.element,
						]),
					}),
				),
			);
		}
	}

	return errors;
};
