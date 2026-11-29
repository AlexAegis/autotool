import { asyncMap } from '@alexaegis/common';
import type { AutotoolElement, ExecutorMap } from 'autotool-plugin';
import { globby } from 'globby';
import { isAbsolute, posix, win32 } from 'node:path';
import type {
	InternalElementsWithResolvedTargets,
	WorkspacePackageWithElements,
	WorkspacePackageWithTargetedElements,
} from '../internal/types.js';
import { createIsPackageElementTargeted } from './is-element-untargeted.function.js';
import { partition } from './partition.function.js';

export const normalizeTargetPath = (rawTargetPath: string): string => {
	if (
		rawTargetPath.includes('\0') ||
		/^[A-Za-z]:/.test(rawTargetPath) ||
		isAbsolute(rawTargetPath) ||
		posix.isAbsolute(rawTargetPath) ||
		win32.isAbsolute(rawTargetPath)
	) {
		throw new Error(`Target file path must be relative, received: "${rawTargetPath}"`);
	}

	return posix.normalize(rawTargetPath.replaceAll('\\', '/')).replace(/\/+$/, '');
};

export const normalizeElementTargets = async <Elements extends AutotoolElement = AutotoolElement>(
	workspacePackageWithElements: WorkspacePackageWithElements,
	executorMap: ExecutorMap<Elements>,
): Promise<WorkspacePackageWithTargetedElements<Elements>> => {
	const isTargeted = createIsPackageElementTargeted<Elements>(executorMap);

	const [elementsWithTargeting, elementsWithoutTargeting] = partition(
		workspacePackageWithElements.elements,
		isTargeted,
	);

	const elements = await asyncMap(elementsWithTargeting, async (packageElement) => {
		const targetFiles: string[] = [];
		const defaultTarget = executorMap.get(packageElement.element.executor)?.defaultTarget;

		if (defaultTarget) {
			targetFiles.push(defaultTarget);
		}

		if (packageElement.element.targetFile) {
			if (typeof packageElement.element.targetFile === 'string') {
				targetFiles.push(packageElement.element.targetFile);
			} else {
				targetFiles.push(...packageElement.element.targetFile);
			}
		}

		if (packageElement.element.targetFilePatterns) {
			const matchedFiles = await globby(packageElement.element.targetFilePatterns, {
				cwd: workspacePackageWithElements.workspacePackage.packagePath,
				dot: true,
				globstar: true,
				braceExpansion: true,
				onlyFiles: true,
				ignore: ['**/node_modules/**', '**/.git/**'],
			});

			targetFiles.push(...matchedFiles);
		}

		const normalizedTargets = [
			...new Set(
				targetFiles
					.map((targetFile) => normalizeTargetPath(targetFile))
					.filter((targetFile) => targetFile.length > 0),
			),
		];

		return {
			element: packageElement,
			resolvedTargetFiles: normalizedTargets,
		} as InternalElementsWithResolvedTargets<Elements>;
	});

	return {
		...workspacePackageWithElements,
		targetedElements: elements,
		untargetedElements: elementsWithoutTargeting,
	};
};
