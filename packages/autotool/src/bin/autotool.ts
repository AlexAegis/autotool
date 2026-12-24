#!/usr/bin/env node
import { runAutotoolCli } from './run-autotool-cli.function.js';

// eslint-disable-next-line @typescript-eslint/no-floating-promises, unicorn/prefer-top-level-await -- the CommonJS build does not support a top-level await
(async () => {
	try {
		const exitCode = await runAutotoolCli();
		if (exitCode !== 0) {
			process.exitCode = exitCode;
		}
	} catch (error) {
		console.error(error);
		process.exitCode = 1;
	}
})();
