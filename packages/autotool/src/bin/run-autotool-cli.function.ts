import { YargsBuilder } from '@alexaegis/cli-tools';
import { createLogger } from '@alexaegis/logging';
import type { PackageJson } from '@alexaegis/workspace-tools';
import type { AutotoolOptions } from 'autotool-plugin';
import packageJson from '../../package.json' with { type: 'json' };
import { autotool, findInstalledPlugins } from '../index.js';
import { yargsForAutotool } from '../internal/autotool.function.yargs.js';

export const runAutotoolCli = async (argv?: string[]): Promise<number> => {
	const yarguments = YargsBuilder.withDefaults(packageJson as PackageJson)
		.add(yargsForAutotool)
		.build();

	const args =
		argv === undefined ? await yarguments.parseAsync() : await yarguments.parseAsync(argv);
	const logger = createLogger({
		name: packageJson.name,
		minLevel: args.logLevel,
	});
	const options: AutotoolOptions = {
		...args,
		logger,
	};

	try {
		if (options.listPlugins) {
			const installedPlugins = await findInstalledPlugins(options);
			logger.info(installedPlugins.join('\n'));
		} else {
			await autotool(options);
		}
		return 0;
	} catch (error) {
		logger.error('autotool failed:', error);
		return 1;
	}
};
