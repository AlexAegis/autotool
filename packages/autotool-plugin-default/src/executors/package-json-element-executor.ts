import {
	deepMerge,
	dropKeys,
	fillStringWithTemplateVariables,
	isObject,
	mapObject,
	sortObject,
	type DetailedObjectKeyOrder,
	type ObjectKeyOrder,
} from '@alexaegis/common';
import { readJson, writeJson } from '@alexaegis/fs';
import {
	PACKAGE_JSON_DEPENDENCY_FIELDS,
	getPackageJsonTemplateVariables,
	type PackageJson,
	type WorkspacePackage,
} from '@alexaegis/workspace-tools';
import { createJsonSortingPreferenceNormalizer } from '@alexaegis/workspace-tools/sort';
import type { Dependency } from '@schemastore/package';
import type {
	AppliedElement,
	AutotoolElementExecutor,
	AutotoolElementPackageJson,
} from 'autotool-plugin';
import { lstat, unlink } from 'node:fs/promises';
import { basename, relative } from 'node:path';
import { valid } from 'semver';
import { mergeDependencies } from '../helpers/index.js';

const fillTemplateVariablesPreservingUndefined = (
	value: unknown,
	variables: Record<string | number, string>,
): unknown => {
	if (typeof value === 'string') {
		return fillStringWithTemplateVariables(value, variables);
	}

	if (Array.isArray(value)) {
		return value.map((item) => fillTemplateVariablesPreservingUndefined(item, variables));
	}

	if (isObject(value)) {
		const result: Record<string, unknown> = {};
		for (const key of Object.keys(value)) {
			const entryValue = (value as Record<string, unknown>)[key];
			result[key] =
				entryValue === undefined
					? undefined
					: fillTemplateVariablesPreservingUndefined(entryValue, variables);
		}
		return result;
	}

	return value;
};

type SortingPreferenceNormalizer = Awaited<
	ReturnType<typeof createJsonSortingPreferenceNormalizer>
>;

const sortingNormalizerCacheByRun = new WeakMap<
	readonly WorkspacePackage[],
	Map<string, Promise<SortingPreferenceNormalizer>>
>();

const getCachedSortingPreferenceNormalizer = (
	runKey: readonly WorkspacePackage[],
	workspaceRoot: string,
	targetFileName: string,
): Promise<SortingPreferenceNormalizer> => {
	let runCache = sortingNormalizerCacheByRun.get(runKey);
	if (!runCache) {
		runCache = new Map<string, Promise<SortingPreferenceNormalizer>>();
		sortingNormalizerCacheByRun.set(runKey, runCache);
	}

	const cacheKey = `${workspaceRoot}\0${targetFileName}`;
	const cached = runCache.get(cacheKey);
	if (cached) {
		return cached;
	}

	const normalizerPromise = createJsonSortingPreferenceNormalizer(targetFileName, {
		cwd: workspaceRoot,
	}).catch((error: unknown) => {
		runCache.delete(cacheKey);
		throw error;
	});

	runCache.set(cacheKey, normalizerPromise);
	return normalizerPromise;
};

const isMatchingLocalWorkspaceVersion = (
	dependencyRange: string,
	localVersion: string,
): boolean => {
	if (dependencyRange.startsWith('workspace:')) {
		return false;
	}

	const normalizedLocalVersion = valid(localVersion);
	if (!normalizedLocalVersion) {
		return false;
	}

	const strippedRange = dependencyRange.replace(/^[~^=]/, '');
	return valid(strippedRange) === normalizedLocalVersion;
};

const mergeObjectKeyOrder = (base: ObjectKeyOrder, next: ObjectKeyOrder): ObjectKeyOrder => {
	const result: ObjectKeyOrder = base.map((entry) =>
		typeof entry === 'string' ? entry : { key: entry.key, order: [...entry.order] },
	);

	for (const entry of next) {
		if (typeof entry === 'string') {
			const alreadyPresent = result.some((existing) =>
				typeof existing === 'string' ? existing === entry : existing.key === entry,
			);
			if (!alreadyPresent) {
				result.push(entry);
			}
		} else {
			const existingIndex = result.findIndex((existing) =>
				typeof existing === 'string' ? existing === entry.key : existing.key === entry.key,
			);
			if (existingIndex === -1) {
				result.push({ key: entry.key, order: [...entry.order] });
			} else {
				const existing = result[existingIndex];
				result[existingIndex] =
					typeof existing === 'string'
						? { key: entry.key, order: [...entry.order] }
						: {
								key: (existing as DetailedObjectKeyOrder).key,
								order: mergeObjectKeyOrder(
									(existing as DetailedObjectKeyOrder).order,
									entry.order,
								),
							};
			}
		}
	}

	return result;
};

const consolidatePassData = (
	passElements: AppliedElement<AutotoolElementPackageJson>[],
): PackageJson => {
	const mergedPassData = deepMerge(
		passElements.map((element) => element.data),
		{ dropKeys: false },
	) as PackageJson;

	for (const dependencyFieldKey of PACKAGE_JSON_DEPENDENCY_FIELDS) {
		if (
			Object.hasOwn(mergedPassData, dependencyFieldKey) &&
			mergedPassData[dependencyFieldKey] === undefined
		) {
			continue;
		}

		const dependencyMaps = passElements
			.map((element) => element.data[dependencyFieldKey])
			.filter((deps): deps is Dependency => deps !== undefined);

		if (dependencyMaps.length === 0) {
			continue;
		}

		let mergedField: Dependency = {};
		const deletedKeys = new Set<string>();
		for (const deps of dependencyMaps) {
			for (const key of Object.keys(deps)) {
				if (deps[key] === undefined) {
					deletedKeys.add(key);
				}
			}
			mergedField = mergeDependencies(mergedField, deps);
		}

		for (const deletedKey of deletedKeys) {
			mergedField[deletedKey] = undefined;
		}

		mergedPassData[dependencyFieldKey] = mergedField;
	}

	return mergedPassData;
};

export const autotoolElementJsonExecutor: AutotoolElementExecutor<AutotoolElementPackageJson> = {
	type: 'packageJson',
	defaultTarget: 'package.json',
	execute: async (element, target, options): Promise<void> => {
		const workspaceRoot = target.rootPackage.packagePath;

		const templateVariables = getPackageJsonTemplateVariables(target.targetPackage.packageJson);
		templateVariables['relativePathFromPackageToRoot'] =
			relative(target.targetPackage.packagePath, workspaceRoot).replaceAll('\\', '/') || '.';
		Object.assign(templateVariables, element.templateVariables);

		const packageJsonUpdates = fillTemplateVariablesPreservingUndefined(
			element.data,
			templateVariables,
		) as PackageJson;

		const packageJson = await readJson<PackageJson>(target.targetFilePathAbsolute);
		options.logger.trace('UPDATES', packageJsonUpdates);

		options.logger.trace('packageJson[dependencyFieldKey]', packageJson?.devDependencies);
		if (!packageJson) {
			throw new Error("Can't read packageJson!");
		}

		const naivelyMerged = deepMerge([packageJson, packageJsonUpdates], { dropKeys: false });

		let targetPackageJson = PACKAGE_JSON_DEPENDENCY_FIELDS.reduce((acc, dependencyFieldKey) => {
			if (packageJsonUpdates[dependencyFieldKey]) {
				acc[dependencyFieldKey] = mergeDependencies(
					packageJson[dependencyFieldKey],
					packageJsonUpdates[dependencyFieldKey] as Dependency,
				);
			}

			return acc;
		}, naivelyMerged);

		if (target.packageManager.name === 'pnpm' || target.packageManager.name === 'yarn') {
			options.logger.debug(
				'Using pnpm or yarn. prepending added local workspace dependencies with workspace:',
			);
			targetPackageJson = PACKAGE_JSON_DEPENDENCY_FIELDS.reduce((pkg, dependencyFieldKey) => {
				const dependencies = pkg[dependencyFieldKey];

				if (dependencies) {
					pkg[dependencyFieldKey] = mapObject(dependencies, (value, key) => {
						const localPackage = target.allWorkspacePackages.find(
							(workspacePkg) => workspacePkg.packageJson.name === key,
						);
						return value &&
							localPackage?.packageJson.version &&
							isMatchingLocalWorkspaceVersion(value, localPackage.packageJson.version)
							? `workspace:${value}`
							: value;
					});
				}

				return pkg;
			}, targetPackageJson);
		}

		const sortingPreferenceNormalizer = await getCachedSortingPreferenceNormalizer(
			target.allWorkspacePackages,
			workspaceRoot,
			basename(target.targetFilePathAbsolute || target.targetFilePath),
		);

		try {
			const sortedPackageJson = sortObject(
				dropKeys(targetPackageJson),
				sortingPreferenceNormalizer(element.sortingPreference),
			);

			if (options.dry) {
				options.logger.info(`pretending to update ${target.targetFilePathAbsolute}`);
			} else {
				options.logger.info(`updating ${target.targetFilePathAbsolute}`);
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
			}

			await writeJson(sortedPackageJson, target.targetFilePathAbsolute, {
				dry: options.dry,
			});
		} catch (error) {
			options.logger.error(
				`can't write updates to ${target.targetFilePathAbsolute}, error happened:`,
				error,
			);
			throw error;
		}
	},
	consolidate: (elements) => {
		if (elements.length === 0) {
			return undefined;
		}

		const groupedByPass = new Map<number, AppliedElement<AutotoolElementPackageJson>[]>();
		for (const element of elements) {
			const pass = element.consolidationPass ?? 0;
			const group = groupedByPass.get(pass);
			if (group) {
				group.push(element);
			} else {
				groupedByPass.set(pass, [element]);
			}
		}

		const orderedPasses = [...groupedByPass.entries()].sort(([a], [b]) => a - b);
		const elementsOrderedByPass = orderedPasses.flatMap(([, passElements]) => passElements);

		let mergedData: PackageJson | undefined;
		for (const [, passElements] of orderedPasses) {
			const passData = consolidatePassData(passElements);
			mergedData = mergedData
				? (deepMerge([mergedData, passData], { dropKeys: false }) as PackageJson)
				: passData;
		}

		const mergedTemplateVariables: Record<string | number, string> = {};
		let hasTemplateVariables = false;
		let mergedSortingPreference: ObjectKeyOrder | undefined;

		for (const element of elementsOrderedByPass) {
			if (element.templateVariables) {
				hasTemplateVariables = true;
				Object.assign(mergedTemplateVariables, element.templateVariables);
			}
			if (element.sortingPreference) {
				mergedSortingPreference = mergedSortingPreference
					? mergeObjectKeyOrder(mergedSortingPreference, element.sortingPreference)
					: mergeObjectKeyOrder([], element.sortingPreference);
			}
		}

		const baseElement = elementsOrderedByPass[0];
		return baseElement && mergedData
			? {
					...baseElement,
					data: mergedData,
					...(hasTemplateVariables ? { templateVariables: mergedTemplateVariables } : {}),
					...(mergedSortingPreference
						? { sortingPreference: mergedSortingPreference }
						: {}),
				}
			: undefined;
	},
};
