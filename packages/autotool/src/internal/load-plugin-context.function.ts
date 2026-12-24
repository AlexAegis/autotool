import { type WorkspacePackage } from '@alexaegis/workspace-tools';
import {
	discoverPackageManager,
	type AutotoolElement,
	type AutotoolPluginObject,
	type NormalizedAutotoolOptions,
} from 'autotool-plugin';
import defaultPlugin from 'autotool-plugin-default';
import { createExecutorMap } from '../helpers/create-executor-map.function.js';
import { isRootWorkspacePackage } from '../helpers/is-root-workspace-package.function.js';
import type { AutotoolContext } from './autotool-context.type.js';
import { autotoolPluginFilterPredicate } from './autotool-plugin-filter-predicate.function.js';
import { findInstalledPlugins, loadInstalledPlugins } from './find-installed-plugins.function.js';

export const loadContext = async (
	allWorkspacePackages: WorkspacePackage[],
	options: NormalizedAutotoolOptions,
): Promise<AutotoolContext> => {
	const rootWorkspacePackage = allWorkspacePackages.find(isRootWorkspacePackage);
	if (!rootWorkspacePackage) {
		options.logger.warn('cannot do setup, not in a workspace!');
		throw new Error('Not in a workspace!');
	}

	const packageManager = await discoverPackageManager(rootWorkspacePackage, {
		...options,
		logger: options.logger.getSubLogger({ name: 'discoverPackageManager' }),
	});

	const discoveredPlugins = await findInstalledPlugins(options);
	const installedPlugins = discoveredPlugins.filter(
		(pluginPackageName) =>
			pluginPackageName === defaultPlugin.name ||
			options.disabledPlugins.every((disabled) => !disabled.test(pluginPackageName)),
	);

	const loadedPlugins: AutotoolPluginObject<AutotoolElement>[] = await loadInstalledPlugins(
		installedPlugins,
		{
			...options,
			rootWorkspacePackage,
			allWorkspacePackages,
			packageManager,
		},
	);

	const plugins = loadedPlugins.filter((plugin) =>
		autotoolPluginFilterPredicate(plugin.name, options),
	);

	const executorMap = createExecutorMap(plugins, options);
	const validators = [...new Set(plugins.flatMap((plugin) => plugin.validators ?? []))];
	options.logger.trace('executors loaded:', executorMap.keys().toArray());

	options.logger.info(
		'plugins loaded after filters:',
		plugins.map((plugin) => plugin.name),
	);

	return {
		plugins,
		validators,
		executorMap,
		packageManager,
		rootWorkspacePackage,
		allWorkspacePackages,
	};
};
