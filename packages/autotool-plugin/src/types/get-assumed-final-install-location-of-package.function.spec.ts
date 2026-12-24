import type { RootWorkspacePackage } from '@alexaegis/workspace-tools';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
	getAssumedFinalInstallLocationOfPackage,
	resolvePluginSourceFilePath,
} from './get-assumed-final-install-location-of-package.function.js';

describe('getAssumedFinalInstallLocationOfPackage', () => {
	const packagePath = 'root';
	const rootWorkspacePackage: RootWorkspacePackage = {
		packageKind: 'root',
		workspacePackagePatterns: [],
		packageJson: {},
		packageJsonPath: '',
		packagePath,
		packagePathFromRootPackage: '.',
	};

	it('should assume it will end up in node_modules', () => {
		const result = getAssumedFinalInstallLocationOfPackage(rootWorkspacePackage, '@org/name');

		expect(result).toEqual(join(packagePath, 'node_modules', '@org', 'name'));
	});

	it('should support unscoped package names', () => {
		const result = getAssumedFinalInstallLocationOfPackage(
			rootWorkspacePackage,
			'autotool-plugin-ts',
		);

		expect(result).toEqual(join(packagePath, 'node_modules', 'autotool-plugin-ts'));
	});

	it.each([
		'../evil',
		'@org/../../etc',
		'..',
		'.',
		'@../name',
		'/abs/path',
		'a/b/c',
		'@org/name/extra',
		String.raw`foo\bar`,
		'',
	])('should reject invalid or traversing package name %j', (badName) => {
		expect(() =>
			getAssumedFinalInstallLocationOfPackage(rootWorkspacePackage, badName),
		).toThrow();
	});
});

describe('resolvePluginSourceFilePath', () => {
	it('should resolve a relative file inside the plugin package', () => {
		const resolved = resolvePluginSourceFilePath(
			'/project/node_modules/plugin-a',
			'static/config.json',
		);
		expect(resolved).toEqual(join('/project/node_modules/plugin-a', 'static', 'config.json'));
	});

	it.each([
		'../../../etc/passwd',
		'../sibling/file.txt',
		'/etc/passwd',
		String.raw`C:\Windows\win.ini`,
		'.',
		'',
	])('should reject sourceFile %j escaping or invalid', (badSource) => {
		expect(() =>
			resolvePluginSourceFilePath('/project/node_modules/plugin-a', badSource),
		).toThrow();
	});
});
