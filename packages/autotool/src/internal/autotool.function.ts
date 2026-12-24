import { asyncMap } from '@alexaegis/common';
import { collectWorkspacePackages } from '@alexaegis/workspace-tools';
import {
	normalizeAutotoolOptions,
	normalizeAutotoolPluginOptions,
	type AutotoolOptions,
	type NormalizedAutotoolPluginOptions,
	type PackageManagerName,
} from 'autotool-plugin';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkIfTheresAnElementWithoutValidExecutor } from '../helpers/check-if-theres-an-element-without-valid-executor.function.js';
import { assignElementsToTargets } from './assign-elements-to-targets.function.js';
import { autotoolPluginFilterPredicate } from './autotool-plugin-filter-predicate.function.js';
import { executeElementsOnPackage } from './execute-elements-on-package.function.js';
import { loadContext } from './load-plugin-context.function.js';
import { validate } from './validate.function.js';

export const AUTOTOOL_RECURSION_DEPTH_ENV = 'AUTOTOOL_RECURSION_DEPTH';

const isYarnBerryWorkspace = (
	packageManagerSpec: string | undefined,
	workspaceRoot: string,
): boolean => {
	if (typeof packageManagerSpec === 'string') {
		const yarnVersionMatch = /^yarn@(\d+)/.exec(packageManagerSpec);
		if (yarnVersionMatch?.[1]) {
			return Number(yarnVersionMatch[1]) >= 2;
		}
	}

	if (existsSync(join(workspaceRoot, '.yarnrc.yml'))) {
		return true;
	}

	const yarnLockPath = join(workspaceRoot, 'yarn.lock');
	if (existsSync(yarnLockPath)) {
		try {
			return readFileSync(yarnLockPath, 'utf8').includes('__metadata:');
		} catch {
			return false;
		}
	}

	return false;
};

const getInstallCommandInvocation = (
	packageManagerName: PackageManagerName,
	packageManagerSpec: string | undefined,
	workspaceRoot: string,
): { command: string; args: string[]; extraEnv?: Record<string, string> } => {
	if (packageManagerName === 'yarn') {
		const isYarnBerry = isYarnBerryWorkspace(packageManagerSpec, workspaceRoot);
		return {
			command: 'yarn',
			args: isYarnBerry ? ['install'] : ['install', '--ignore-scripts'],
			extraEnv: { YARN_ENABLE_SCRIPTS: '0' },
		};
	}

	return {
		command: packageManagerName,
		args: ['install', '--ignore-scripts'],
	};
};

const STRICT_INTEGER_PATTERN = /^-?\d+$/;

const resolveRecursionLimit = (
	rawOptions: AutotoolOptions,
): {
	value: number | undefined;
	malformedEnvValue: string | undefined;
} => {
	if (rawOptions.maxAllowedRecursion !== undefined) {
		return { value: rawOptions.maxAllowedRecursion, malformedEnvValue: undefined };
	}

	const envDepth = process.env[AUTOTOOL_RECURSION_DEPTH_ENV];
	if (envDepth !== undefined) {
		const trimmed = envDepth.trim();
		if (STRICT_INTEGER_PATTERN.test(trimmed)) {
			const parsed = Number(trimmed);
			if (Number.isSafeInteger(parsed)) {
				return { value: parsed, malformedEnvValue: undefined };
			}
		}
		return { value: 0, malformedEnvValue: envDepth };
	}

	return { value: undefined, malformedEnvValue: undefined };
};

export const autotool = async (rawOptions: AutotoolOptions): Promise<void> => {
	const { value: inheritedRecursionLimit, malformedEnvValue } = resolveRecursionLimit(rawOptions);
	const options = normalizeAutotoolOptions(
		inheritedRecursionLimit === undefined
			? rawOptions
			: { ...rawOptions, maxAllowedRecursion: inheritedRecursionLimit },
	);

	if (malformedEnvValue !== undefined) {
		options.logger.warn(
			`Invalid ${AUTOTOOL_RECURSION_DEPTH_ENV} value "${malformedEnvValue}", stopping recursion.`,
		);
		return;
	}

	if (!Number.isSafeInteger(options.maxAllowedRecursion) || options.maxAllowedRecursion <= 0) {
		options.logger.info('recursive limit reached!');
		return;
	}

	const workspacePackages = await collectWorkspacePackages(options);

	const context = await loadContext(workspacePackages, options);

	if (checkIfTheresAnElementWithoutValidExecutor(context, options)) {
		throw new Error('One or more elements reference an unknown executor.');
	}

	const workspacePackagesWithElementsByTarget = await assignElementsToTargets(
		workspacePackages,
		context,
		options,
	);

	options.logger.trace(workspacePackagesWithElementsByTarget);
	const elementOptions: NormalizedAutotoolPluginOptions = normalizeAutotoolPluginOptions({
		logger: options.logger,
		cwd: options.cwd,
		dry: options.dryish,
		force: options.force,
		rootWorkspacePackage: context.rootWorkspacePackage,
		packageManager: context.packageManager,
		allWorkspacePackages: workspacePackages,
	});

	const isValid = await validate(
		workspacePackagesWithElementsByTarget,
		context,
		elementOptions,
		options,
	);

	if (!isValid) {
		options.logger.error('setup was not valid. exit without doing anything.');
		throw new Error('Setup validation failed.');
	}

	const results = await asyncMap(
		workspacePackagesWithElementsByTarget,
		async (workspacePackageElementsByTarget) => {
			const targetPackageLogger = options.logger.getSubLogger({
				name: workspacePackageElementsByTarget.workspacePackage.packagePathFromRootPackage.replace(
					/^\.$/,
					'workspace-root',
				),
			});
			return await executeElementsOnPackage(
				workspacePackageElementsByTarget,
				context.rootWorkspacePackage,
				context.executorMap,
				{ ...elementOptions, logger: targetPackageLogger },
				{
					...options,
					logger: targetPackageLogger,
				},
			);
		},
	);

	const addedAutotoolPlugins = results
		.flatMap((result) => result.addedAutotoolPlugins)
		.filter((pluginName) => autotoolPluginFilterPredicate(pluginName, options));

	const someDependencyChanged = results.some((result) => result.someDependencyChanged);
	if (!someDependencyChanged) {
		return;
	}

	if (options.dry || options.dryish) {
		options.logger.info(
			'(Dry) Dependencies changed, skipping package installation with',
			context.packageManager.name,
		);
		return;
	}

	options.logger.info(
		'Some dependencies have changed! Installing packages using',
		context.packageManager.name,
	);
	const { command, args, extraEnv } = getInstallCommandInvocation(
		context.packageManager.name,
		context.rootWorkspacePackage.packageJson.packageManager,
		context.rootWorkspacePackage.packagePath,
	);
	execFileSync(command, args, {
		cwd: context.rootWorkspacePackage.packagePath,
		stdio: 'inherit',
		env: {
			...process.env,
			...extraEnv,
			[AUTOTOOL_RECURSION_DEPTH_ENV]: String(options.maxAllowedRecursion - 1),
		},
	});

	if (addedAutotoolPlugins.length === 0) {
		return;
	}

	options.logger.info(
		'New autotool plugins have been added! Re-executing autotool!',
		addedAutotoolPlugins,
	);
	options.logger.info('Remaining recursions available:', options.maxAllowedRecursion - 1);

	await autotool({
		...options,
		maxAllowedRecursion: options.maxAllowedRecursion - 1,
	});
};
