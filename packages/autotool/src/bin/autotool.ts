#!/usr/bin/env node
import { runAutotoolCli } from './run-autotool-cli.function.js';

runAutotoolCli()
	.then((exitCode) => {
		if (exitCode !== 0) {
			process.exitCode = exitCode;
		}
	})
	.catch((error: unknown) => {
		console.error(error);
		process.exitCode = 1;
	});
