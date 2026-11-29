import { asyncMap, type NormalizedForceOption } from '@alexaegis/common';
import type { NormalizedLoggerOption } from '@alexaegis/logging';
import type { WorkspacePackage } from '@alexaegis/workspace-tools';
import {
	AUTOTOOL_MARK,
	isManagedContent,
	type WorkspacePackageElementsByTarget,
} from 'autotool-plugin';
import { filterElementsForPackage } from '../helpers/filter-elements-for-package.function.js';
import { groupAndConsolidateElementsByTargetFile } from '../helpers/group-elements-by-target-file.function.js';
import type { AutotoolContext } from './autotool-context.type.js';

/**
 * Filters out unmarked packages unless force is enabled, then resolves and groups targets.
 */
export const assignElementsToTargets = async (
	workspacePackages: WorkspacePackage[],
	context: AutotoolContext,
	options: NormalizedLoggerOption & Partial<NormalizedForceOption>,
): Promise<WorkspacePackageElementsByTarget[]> => {
	const workspacePackagesWithElements = workspacePackages
		.filter((workspacePackage) => {
			const isManaged = isManagedContent(JSON.stringify(workspacePackage.packageJson));
			if (isManaged) {
				return true;
			}

			if (options.force) {
				options.logger.warn(
					`Package "${workspacePackage.packagePathFromRootPackage}" bears no mark ("${AUTOTOOL_MARK}") but is processed because "--force" was used.`,
				);
				return true;
			}

			options.logger.info(
				`Package "${workspacePackage.packagePathFromRootPackage}" bears no mark ("${AUTOTOOL_MARK}"), skipping.`,
			);
			return false;
		})
		.map((workspacePackage) => filterElementsForPackage(workspacePackage, context.plugins));
	return asyncMap(workspacePackagesWithElements, (workspacePackageWithElements) =>
		groupAndConsolidateElementsByTargetFile(
			workspacePackageWithElements,
			context.executorMap,
			workspacePackages,
			context.packageManager,
			options,
		),
	);
};
