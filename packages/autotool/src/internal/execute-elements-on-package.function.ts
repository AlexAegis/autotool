import { readJson } from '@alexaegis/fs';
import {
	PACKAGE_JSON_DEPENDENCY_FIELDS,
	isPackageJsonDependencyField,
	type PackageJson,
	type RootWorkspacePackage,
} from '@alexaegis/workspace-tools';
import {
	AUTOTOOL_MARK,
	AUTOTOOL_PLUGIN_NAME_PREFIX,
	isManagedFile,
	type ElementTarget,
	type ExecutorMap,
	type NormalizedAutotoolOptions,
	type NormalizedAutotoolPluginOptions,
	type WorkspacePackageElementsByTarget,
} from 'autotool-plugin';
import defaultPlugin from 'autotool-plugin-default';
import diff, { type Difference } from 'microdiff';
import { join, relative } from 'node:path';

const AUTOTOOL_PLUGIN_PACKAGE_PATTERN = new RegExp(
	`^(?:${AUTOTOOL_PLUGIN_NAME_PREFIX}-.+|@[^/]+/${AUTOTOOL_PLUGIN_NAME_PREFIX}(?:-.*)?)$`,
);

const toError = (reason: unknown): Error => {
	return reason instanceof Error ? reason : new Error(String(reason));
};

const collectDependencyNames = (packageJson: PackageJson): Set<string> => {
	const dependencyNames = new Set<string>();
	for (const dependencyField of PACKAGE_JSON_DEPENDENCY_FIELDS) {
		const deps = packageJson[dependencyField];
		if (deps && typeof deps === 'object') {
			for (const depName of Object.keys(deps)) {
				dependencyNames.add(depName);
			}
		}
	}
	return dependencyNames;
};

export interface WorkspacePackageElementExecutionResult {
	packageElements: WorkspacePackageElementsByTarget;
	finalPackageJson: PackageJson;
	packageJsonDiff: Difference[];
	someDependencyChanged: boolean;
	addedAutotoolPlugins: string[];
}

/**
 * Targeted files are executed concurrently, while elements targeting the same
 * file are executed sequentially to avoid data loss.
 *
 * @throws Error | AggregateError
 */
export const executeElementsOnPackage = async (
	packageElements: WorkspacePackageElementsByTarget,
	rootWorkspacePackage: RootWorkspacePackage,
	executorMap: ExecutorMap,
	elementOptions: NormalizedAutotoolPluginOptions,
	options: NormalizedAutotoolOptions,
): Promise<WorkspacePackageElementExecutionResult> => {
	const targetedEntries = Object.entries(packageElements.targetedElementsByFile);

	if (targetedEntries.length > 0) {
		options.logger.info(
			`processing elements targeting "${packageElements.workspacePackage.packagePathFromRootPackage}..."`,
		);
	} else {
		options.logger.info(
			`no elements targeting "${packageElements.workspacePackage.packagePathFromRootPackage}"`,
		);
	}

	for (const [target, elements] of targetedEntries) {
		options.logger.trace(
			`all elements on ${target}`,
			elements.map((element) => element.element.executor),
		);
	}

	const untarget: ElementTarget = {
		targetFilePackageRelative: '',
		targetFilePath: '',
		targetFilePathAbsolute: '',
		targetPackage: packageElements.workspacePackage,
		rootPackage: rootWorkspacePackage,
		allWorkspacePackages: packageElements.allWorkspacePackages,
		packageManager: packageElements.packageManager,
	};

	const settledResults = await Promise.allSettled(
		targetedEntries.map(async ([targetFile, elements]) => {
			const targetFilePathAbsolute = join(
				packageElements.workspacePackage.packagePath,
				targetFile,
			);

			const bearsTheMark = await isManagedFile(targetFilePathAbsolute);
			if (!bearsTheMark) {
				if (options.force) {
					options.logger.warn(
						`Target file ${targetFile} at ${packageElements.workspacePackage.packagePath} bears no mark ("${AUTOTOOL_MARK}") but it's ignored because '--force' was used.`,
					);
				} else {
					options.logger.warn(
						`Target file ${targetFile} at ${packageElements.workspacePackage.packagePath} bears no mark ("${AUTOTOOL_MARK}"), skipping!`,
					);

					return;
				}
			}

			const target: ElementTarget = {
				...untarget,
				targetFilePackageRelative: targetFile,
				targetFilePath: relative(options.cwd, targetFilePathAbsolute),
				targetFilePathAbsolute,
			};

			for (const resolvedElement of elements) {
				const executor = executorMap.get(resolvedElement.element.executor);
				if (executor) {
					const elementLogger = elementOptions.logger.getSubLogger({
						name: resolvedElement.element.executor,
					});

					const logMessage = `element${
						resolvedElement.element.description
							? ' "' + resolvedElement.element.description + '"'
							: ''
					} using "${executor.type}" on "${targetFile}" at "${
						packageElements.workspacePackage.packagePathFromRootPackage
					}"`;

					if (options.dry) {
						elementLogger.info('Dry execution, skipping ' + logMessage);
					} else {
						if (options.dryish) {
							elementLogger.info('Dryish execution, running ' + logMessage);
						} else {
							elementLogger.info('Executing ' + logMessage);
						}
						await executor.execute(resolvedElement.element, target, {
							...elementOptions,
							logger: elementLogger,
						});
					}
				} else {
					throw new Error('Executor not found');
				}
			}
		}),
	);

	const targetErrors: Error[] = [];
	for (const [index, settledResult] of settledResults.entries()) {
		if (settledResult.status === 'rejected') {
			const targetFile = targetedEntries[index]?.[0] ?? '<unknown>';
			const err = toError(settledResult.reason);
			options.logger.error(
				`Failed to execute elements targeting "${targetFile}" at "${packageElements.workspacePackage.packagePathFromRootPackage}":`,
				err,
			);
			targetErrors.push(err);
		}
	}

	if (targetErrors.length === 1 && targetErrors[0]) {
		throw targetErrors[0];
	} else if (targetErrors.length > 1) {
		throw new AggregateError(
			targetErrors,
			`Failed to execute elements on ${targetErrors.length} targets in "${packageElements.workspacePackage.packagePathFromRootPackage}"`,
		);
	}

	for (const resolvedElement of packageElements.untargetedElements) {
		const executor = executorMap.get(resolvedElement.element.executor);
		if (executor) {
			const elementLogger = elementOptions.logger.getSubLogger({
				name: resolvedElement.element.executor,
			});

			const logMessage = `element${
				resolvedElement.element.description
					? ' "' + resolvedElement.element.description + '"'
					: ''
			} using "${executor.type}" at "${
				packageElements.workspacePackage.packagePathFromRootPackage
			}"`;

			if (options.dry) {
				elementLogger.info('Dry execution, skipping ' + logMessage);
			} else {
				if (options.dryish) {
					elementLogger.info('Dryish execution, running ' + logMessage);
				} else {
					elementLogger.info('Executing ' + logMessage);
				}
				await executor.execute(resolvedElement.element, untarget, {
					...elementOptions,
					logger: elementLogger,
				});
			}
		} else {
			throw new Error('Executor not found');
		}
	}

	if (targetedEntries.length > 0) {
		options.logger.info('finished processing elements here!');
	}

	const finalPackageJson = await readJson<PackageJson>(
		packageElements.workspacePackage.packageJsonPath,
	);

	if (!finalPackageJson) {
		throw new Error('PackageJson got corrupted!');
	}

	const packageJsonDiff = diff(packageElements.workspacePackage.packageJson, finalPackageJson);

	const someDependencyChanged = packageJsonDiff.some((difference) =>
		isPackageJsonDependencyField(difference.path[0]),
	);

	let addedAutotoolPlugins: string[] = [];
	if (packageElements.workspacePackage.packageKind === 'root') {
		const previousDeps = collectDependencyNames(packageElements.workspacePackage.packageJson);
		const currentDeps = collectDependencyNames(finalPackageJson);
		addedAutotoolPlugins = [...currentDeps].filter(
			(depName) =>
				!previousDeps.has(depName) &&
				depName !== defaultPlugin.name &&
				AUTOTOOL_PLUGIN_PACKAGE_PATTERN.test(depName),
		);
	}

	return {
		packageElements,
		finalPackageJson,
		packageJsonDiff,
		someDependencyChanged,
		addedAutotoolPlugins,
	};
};
