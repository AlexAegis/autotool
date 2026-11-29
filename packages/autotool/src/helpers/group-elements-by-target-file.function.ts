import type { NormalizedLoggerOption } from '@alexaegis/logging';
import type {
	AutotoolElement,
	ExecutorMap,
	PackageManager,
	PackageResolvedElement,
	WorkspacePackage,
	WorkspacePackageElementsByTarget,
} from 'autotool-plugin';
import type { WorkspacePackageWithElements } from '../internal/types.js';
import { consolidateElementsAndFilterOutNonExecutables } from './consolidate-elements.function.js';
import { normalizeElementTargets } from './normalize-element-targets.function.js';

export const groupAndConsolidateElementsByTargetFile = async <
	Elements extends AutotoolElement = AutotoolElement,
>(
	workspacePackage: WorkspacePackageWithElements,
	executorMap: ExecutorMap<Elements>,
	allWorkspacePackages: WorkspacePackage[],
	packageManager: PackageManager,
	options: NormalizedLoggerOption,
): Promise<WorkspacePackageElementsByTarget<Elements>> => {
	const resolved = await normalizeElementTargets<Elements>(workspacePackage, executorMap);
	const groupedByTarget = Object.create(null) as Record<
		string,
		PackageResolvedElement<Elements>[]
	>;

	for (const next of resolved.targetedElements) {
		for (const targetFile of next.resolvedTargetFiles) {
			const existing = groupedByTarget[targetFile];
			if (existing) {
				existing.push(next.element);
			} else {
				groupedByTarget[targetFile] = [next.element];
			}
		}
	}

	const targetedElementsByFile = Object.create(null) as Record<
		string,
		PackageResolvedElement<Elements>[]
	>;

	for (const [targetFile, elements] of Object.entries(groupedByTarget)) {
		targetedElementsByFile[targetFile] =
			consolidateElementsAndFilterOutNonExecutables<Elements>(
				elements,
				resolved.workspacePackage,
				executorMap,
				options,
			);
	}

	return {
		workspacePackage: resolved.workspacePackage,
		untargetedElements: resolved.untargetedElements,
		allWorkspacePackages,
		packageManager,
		targetedElementsByFile,
	};
};
