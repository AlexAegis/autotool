import { asyncMap, deepFreeze, isObject } from '@alexaegis/common';
import { normalizeCwdOption, type CwdOption } from '@alexaegis/fs';
import {
	AUTOTOOL_PLUGIN_NAME_PREFIX,
	isPathWithinDirectory,
	isValidPackageName,
	type AutotoolElement,
	type AutotoolPlugin,
	type AutotoolPluginFactory,
	type AutotoolPluginObject,
	type NormalizedAutotoolPluginOptions,
} from 'autotool-plugin';
import defaultPlugin from 'autotool-plugin-default';
import { globby } from 'globby';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

interface PackageJsonExports {
	exports?: unknown;
	module?: string;
	main?: string;
}

const ESM_EXPORT_CONDITIONS: ReadonlySet<string> = new Set(['node', 'import', 'default']);
const CJS_EXPORT_CONDITIONS: ReadonlySet<string> = new Set(['node', 'require', 'default']);
const ENTRY_EXTENSIONS = ['.mjs', '.js', '.cjs'] as const;
const INDEX_FILES = ['index.mjs', 'index.js', 'index.cjs'] as const;

const BLOCKED_EXPORT = Symbol('blocked export');

const isRegularFile = (filePath: string): boolean => {
	try {
		return statSync(filePath).isFile();
	} catch {
		return false;
	}
};

const isDirectory = (dirPath: string): boolean => {
	try {
		return statSync(dirPath).isDirectory();
	} catch {
		return false;
	}
};

const isSameOrWithinDirectory = (directoryPath: string, candidatePath: string): boolean => {
	return (
		resolve(directoryPath) === resolve(candidatePath) ||
		isPathWithinDirectory(directoryPath, candidatePath)
	);
};

const assertRealFileWithinPluginDir = (
	realPluginDir: string,
	candidatePath: string,
	name: string,
	entry: string,
): string => {
	let realCandidatePath: string;
	try {
		realCandidatePath = realpathSync(candidatePath);
	} catch (error) {
		throw new Error(
			`Plugin "${name}" entry "${entry}" could not be resolved inside "${realPluginDir}"`,
			{ cause: error },
		);
	}

	if (!isPathWithinDirectory(realPluginDir, realCandidatePath)) {
		throw new Error(
			`Plugin "${name}" entry "${entry}" resolves outside plugin directory "${realPluginDir}"`,
		);
	}

	return candidatePath;
};

const extractExportTarget = (
	exportsField: unknown,
	conditions: ReadonlySet<string>,
): string | typeof BLOCKED_EXPORT | undefined => {
	if (exportsField === null) {
		return BLOCKED_EXPORT;
	}

	if (exportsField === undefined) {
		return undefined;
	}

	if (typeof exportsField === 'string') {
		return exportsField;
	}

	if (Array.isArray(exportsField)) {
		let sawBlocked = false;
		for (const item of exportsField) {
			const matched = extractExportTarget(item, conditions);
			if (typeof matched === 'string') {
				return matched;
			}
			if (matched === BLOCKED_EXPORT) {
				sawBlocked = true;
			}
		}
		return sawBlocked ? BLOCKED_EXPORT : undefined;
	}

	if (!isObject(exportsField)) {
		return undefined;
	}

	const record = exportsField as Record<string, unknown>;
	const keys = Object.keys(record);
	if (keys.some((key) => key.startsWith('.'))) {
		return '.' in record ? extractExportTarget(record['.'], conditions) : undefined;
	}

	for (const [condition, target] of Object.entries(record)) {
		if (!conditions.has(condition)) {
			continue;
		}

		const nested = extractExportTarget(target, conditions);
		if (nested !== undefined) {
			return nested;
		}
	}

	return undefined;
};

const resolveLegacyEntryFile = (
	pluginDir: string,
	realPluginDir: string,
	entry: string,
	name: string,
): string | undefined => {
	const candidatePath = resolve(pluginDir, entry);
	if (!isSameOrWithinDirectory(pluginDir, candidatePath)) {
		throw new Error(`Plugin "${name}" entry "${entry}" resolves outside "${pluginDir}"`);
	}

	if (isPathWithinDirectory(pluginDir, candidatePath)) {
		if (isRegularFile(candidatePath)) {
			return assertRealFileWithinPluginDir(realPluginDir, candidatePath, name, entry);
		}

		for (const ext of ENTRY_EXTENSIONS) {
			const candidateWithExt = `${candidatePath}${ext}`;
			if (
				isPathWithinDirectory(pluginDir, candidateWithExt) &&
				isRegularFile(candidateWithExt)
			) {
				return assertRealFileWithinPluginDir(realPluginDir, candidateWithExt, name, entry);
			}
		}
	}

	if (isDirectory(candidatePath)) {
		let realCandidateDir: string;
		try {
			realCandidateDir = realpathSync(candidatePath);
		} catch (error) {
			throw new Error(
				`Plugin "${name}" entry "${entry}" could not be resolved inside "${realPluginDir}"`,
				{ cause: error },
			);
		}
		if (!isSameOrWithinDirectory(realPluginDir, realCandidateDir)) {
			throw new Error(
				`Plugin "${name}" entry "${entry}" resolves outside plugin directory "${realPluginDir}"`,
			);
		}

		for (const indexFile of INDEX_FILES) {
			const nestedPath = join(candidatePath, indexFile);
			if (isPathWithinDirectory(pluginDir, nestedPath) && isRegularFile(nestedPath)) {
				return assertRealFileWithinPluginDir(realPluginDir, nestedPath, name, entry);
			}
		}
	}

	return undefined;
};

const resolveRootIndexFile = (
	pluginDir: string,
	realPluginDir: string,
	name: string,
): string | undefined => {
	for (const fallbackEntry of INDEX_FILES) {
		const fallbackPath = join(pluginDir, fallbackEntry);
		if (isRegularFile(fallbackPath)) {
			return assertRealFileWithinPluginDir(realPluginDir, fallbackPath, name, fallbackEntry);
		}
	}

	return undefined;
};

export const resolvePluginImportSpecifier = (name: string, cwd: string): string => {
	if (!isValidPackageName(name)) {
		throw new Error(`Invalid plugin package name: "${name}"`);
	}

	const resolvedCwd = resolve(cwd);
	const nodeModulesDir = join(resolvedCwd, 'node_modules');
	const pluginDir = resolve(nodeModulesDir, ...name.split('/'));

	if (!isPathWithinDirectory(nodeModulesDir, pluginDir)) {
		throw new Error(`Plugin "${name}" resolves outside node_modules`);
	}

	const pkgJsonPath = join(pluginDir, 'package.json');
	if (existsSync(pkgJsonPath)) {
		const realPluginDir = realpathSync(pluginDir);
		assertRealFileWithinPluginDir(realPluginDir, pkgJsonPath, name, 'package.json');

		const rawPkgJson = JSON.parse(
			readFileSync(pkgJsonPath, { encoding: 'utf8' }),
		) as PackageJsonExports;

		if (rawPkgJson.exports !== undefined) {
			const esmExport = extractExportTarget(rawPkgJson.exports, ESM_EXPORT_CONDITIONS);
			const exportEntry =
				esmExport ?? extractExportTarget(rawPkgJson.exports, CJS_EXPORT_CONDITIONS);
			if (typeof exportEntry !== 'string' || exportEntry.length === 0) {
				throw new Error(
					`Plugin "${name}" does not export a root entry point (".") in package.json`,
				);
			}

			const candidatePath = resolve(pluginDir, exportEntry);
			if (!isPathWithinDirectory(pluginDir, candidatePath) || !isRegularFile(candidatePath)) {
				throw new Error(
					`Plugin "${name}" export target "${exportEntry}" could not be resolved inside "${pluginDir}"`,
				);
			}

			assertRealFileWithinPluginDir(realPluginDir, candidatePath, name, exportEntry);
			return pathToFileURL(candidatePath).href;
		}

		const declaredEntries = [rawPkgJson.module, rawPkgJson.main].filter(
			(entry): entry is string => typeof entry === 'string' && entry.length > 0,
		);

		if (declaredEntries.length > 0) {
			for (const entry of declaredEntries) {
				const resolvedLegacy = resolveLegacyEntryFile(
					pluginDir,
					realPluginDir,
					entry,
					name,
				);
				if (resolvedLegacy) {
					return pathToFileURL(resolvedLegacy).href;
				}
			}

			throw new Error(`Plugin "${name}" entry could not be resolved inside "${pluginDir}"`);
		}

		const resolvedIndex = resolveRootIndexFile(pluginDir, realPluginDir, name);
		if (resolvedIndex) {
			return pathToFileURL(resolvedIndex).href;
		}

		throw new Error(
			`Plugin "${name}" does not have a resolvable entry point inside "${pluginDir}"`,
		);
	}

	if (isDirectory(pluginDir)) {
		const realPluginDir = realpathSync(pluginDir);
		const resolvedIndex = resolveRootIndexFile(pluginDir, realPluginDir, name);
		if (resolvedIndex) {
			return pathToFileURL(resolvedIndex).href;
		}
	}

	const requireFromCwd = createRequire(join(resolvedCwd, 'package.json'));
	const resolvedEntry = requireFromCwd.resolve(name);
	return pathToFileURL(resolvedEntry).href;
};

/**
 * @returns the installed npm packages that match the naming convention
 * autotool uses
 */
export const findInstalledPlugins = async (rawOptions: CwdOption): Promise<string[]> => {
	const options = normalizeCwdOption(rawOptions);
	const results = await globby(
		[
			`node_modules/${AUTOTOOL_PLUGIN_NAME_PREFIX}-*`,
			`node_modules/@*/${AUTOTOOL_PLUGIN_NAME_PREFIX}*`,
		],
		{
			onlyDirectories: true,
			deep: 2,
			gitignore: false,
			cwd: options.cwd,
		},
	);
	return results.map((path) => path.replace(/^node_modules\//, ''));
};

type AssumedPluginModule = {
	default?: AutotoolPlugin<AutotoolElement> | undefined;
} & AutotoolPlugin<AutotoolElement>;

export const isAutotoolPluginObject = <Element extends AutotoolElement = AutotoolElement>(
	plugin: unknown,
): plugin is AutotoolPluginObject<Element> => {
	const assumed = plugin as AutotoolPluginObject<Element>;
	return (
		isObject(assumed) &&
		(Array.isArray(assumed.elements) ||
			isObject(assumed.executors) ||
			Array.isArray(assumed.validators))
	);
};

export const loadPlugin = async <Elements extends AutotoolElement>(
	plugin: AutotoolPluginObject<Elements> | AutotoolPluginFactory<Elements>,
	packageName: string,
	options: NormalizedAutotoolPluginOptions,
): Promise<AutotoolPluginObject<Elements>[]> => {
	if (typeof plugin === 'function') {
		const factoryResult = await plugin({
			...options,
			logger: options.logger.getSubLogger({ name: packageName }),
		});

		return Array.isArray(factoryResult) ? factoryResult : [factoryResult];
	}
	return isAutotoolPluginObject(plugin) ? [plugin] : [];
};

export const loadInstalledPlugins = async (
	plugins: string[],
	options: NormalizedAutotoolPluginOptions,
): Promise<AutotoolPluginObject<AutotoolElement>[]> => {
	const uniquePlugins = [...new Set(plugins)].filter((name) => name !== defaultPlugin.name);

	const modules = await asyncMap(uniquePlugins, async (name) => {
		try {
			const specifier = resolvePluginImportSpecifier(name, options.cwd);
			const mod = (await import(specifier)) as AssumedPluginModule;
			return { mod, name };
		} catch (error) {
			options.logger.error(`Failed to load plugin "${name}" from "${options.cwd}"`, error);
			throw new Error(`Failed to load plugin "${name}" from "${options.cwd}"`, {
				cause: error,
			});
		}
	});

	const loadedPlugins = await asyncMap(modules, async ({ mod, name }) => {
		const modulePrefDefault = await (mod.default ?? mod);
		const resolvedPlugins = await (Array.isArray(modulePrefDefault)
			? asyncMap(modulePrefDefault, (m) => loadPlugin(m, name, options))
			: loadPlugin(modulePrefDefault, name, options));

		return resolvedPlugins
			.flat()
			.filter(isAutotoolPluginObject)
			.map((plugin) => ({ ...plugin, name: plugin.name || name }));
	});

	const result = loadedPlugins.flat();
	result.unshift(defaultPlugin as AutotoolPluginObject<AutotoolElement>);

	deepFreeze(result);

	return result;
};
