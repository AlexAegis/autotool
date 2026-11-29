import { isNotNullish } from '@alexaegis/common';
import type { AutotoolElementValidator, ElementError } from 'autotool-plugin';
import { getErrorSourcesFromPackageElement } from './helpers/get-error-source.function.js';

/**
 * Checks that no conflicting copy, symlink, packageJson, or remove elements target the same file.
 */
export const validateThereAreNoMultipleCopyAndRemoveElementsOnTheSameTarget: AutotoolElementValidator =
	(workspacePackageElementsByTarget) => {
		return Object.entries(workspacePackageElementsByTarget.targetedElementsByFile)
			.map<ElementError | undefined>(([targetFile, packageElements]) => {
				const copyAndSymlinkElements = packageElements.filter(
					(packageElement) =>
						packageElement.element.executor === 'fileCopy' ||
						packageElement.element.executor === 'fileSymlink',
				);
				const packageJsonElements = packageElements.filter(
					(packageElement) => packageElement.element.executor === 'packageJson',
				);
				const normalizedPackageJsonElementCount = Math.min(packageJsonElements.length, 1);

				const fileRemoveElements = packageElements.filter(
					(packageElement) => packageElement.element.executor === 'fileRemove',
				);
				const normalizedRemoveElementCount = Math.min(fileRemoveElements.length, 1);

				const elementCountAfterConsolidate =
					normalizedPackageJsonElementCount +
					normalizedRemoveElementCount +
					copyAndSymlinkElements.length;

				if (elementCountAfterConsolidate <= 1) {
					return undefined;
				}

				const conflictingElements = [
					...copyAndSymlinkElements,
					...packageJsonElements,
					...fileRemoveElements,
				];

				return {
					code: 'EOVERWRITE',
					message: `There are more than one elements trying to copy to or remove "${targetFile}"`,
					targetFile,
					...getErrorSourcesFromPackageElement(conflictingElements),
				} as ElementError;
			})
			.filter(isNotNullish);
	};
