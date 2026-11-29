# [autotool-plugin-default](https://github.com/AlexAegis/autotool/tree/master/packages/autotool-plugin-default)

[![npm](https://img.shields.io/npm/v/autotool-plugin-default/latest)](https://www.npmjs.com/package/autotool-plugin-default)
[![ci](https://github.com/AlexAegis/autotool/actions/workflows/cicd.yml/badge.svg)](https://github.com/AlexAegis/autotool/actions/workflows/cicd.yml)
[![codacy](https://app.codacy.com/project/badge/Grade/a040168fa1e244debb0d1bbafcace38f)](https://app.codacy.com/gh/AlexAegis/autotool/dashboard?utm_source=gh&utm_medium=referral&utm_content=&utm_campaign=Badge_grade)
[![codecov](https://codecov.io/gh/AlexAegis/autotool/branch/master/graph/badge.svg?token=kw8ZeoPbUh)](https://codecov.io/gh/AlexAegis/autotool)

This plugin provides the default element executors and validators. It is always
included, so you do not need to install it separately.

## Provided Element Executors

### PackageJsonElement

Allows you to add and remove entries from a `package.json` file. It also sorts
keys based on a preference. To delete an entry, set it to `undefined`.

Example:

```ts
// Add a build script to package.json, and remove another if it exists
{
	executor: 'packageJson',
	data: {
		scripts: {
			build: 'vite',
			'build-but-legacy': undefined,
		},
	},
}
```

> It will also apply `prettier` formatting with your config on `package.json`.
> If `prettier` is not available, the file is formatted using 2-space
> indentation from `JSON.stringify`.

### FileCopyElement

Copies a file that has been shipped with your plugin to the target location. The
source file is read from the plugin package under `node_modules` when executed
in a consumer workspace.

> If you cannot ship the files you need to create, you can use a custom element
> and create them manually.

Example:

```ts
{
	executor: 'fileCopy',
	description: 'Create root prettierrc',
	targetFile: '.prettierrc.cjs',
	packageKind: 'root',
	sourcePluginPackageName: packageJson.name, // import packageJson from '../package.json' with { type: 'json' };
	sourceFile: join('static', 'prettierrc.cjs'), // import { join } from 'node:path';
}
```

This element creates a `.prettierrc.cjs` file at your workspace root.

You need to define `sourceFile`, a relative path inside your plugin package, and
`sourcePluginPackageName`, which must match your package name so `autotool` can
locate the file under `node_modules`.

### FileSymlinkElement

Creates a relative symlink at the target location pointing to a file shipped
with your plugin under `node_modules`. Re-running is idempotent when the
existing symlink already points to the expected target.

Example:

```ts
{
	executor: 'fileSymlink',
	description: 'Link shared config file',
	targetFile: '.editorconfig',
	packageKind: 'root',
	sourcePluginPackageName: packageJson.name,
	sourceFile: join('static', 'editorconfig'),
}
```

### FileRemoveElement

Removes the target file(s) matching `targetFile` or `targetFilePatterns`.
Multiple `fileRemove` elements targeting the same file are consolidated into a
single removal.

Example:

```ts
{
	executor: 'fileRemove',
	description: 'Remove obsolete config files',
	targetFilePatterns: ['.eslintrc.*'],
}
```

### CustomElement

This is the simplest element. You define a function and receive the element,
target metadata, and execution options (such as `dry` and `logger`).

```ts
{
	executor: 'custom',
	description: 'say hello to all public packages!',
	packageJsonFilter: {
		private: false,
	},
	apply: (_e, target, options) =>
		options.logger.info('Hello', target.targetPackage.packageJson.name),
}
```

## Provided Validators

### Targets should not be outside of package

Rejects elements whose `targetFile` resolves outside the target package
directory, including absolute paths, `..` traversal, and parent directory
symlinks escaping the package root (`ETARGETISOUTSIDE`).

### Elements for root should not target inside packages

Rejects workspace-root elements that target files inside workspace sub-packages
(`ETRYINGTOMODIFYPKGFROMROOT`). Use package-level elements instead.

### No multiple copy and remove elements on the same target

Rejects conflicting elements (`fileCopy`, `fileSymlink`, `packageJson`,
`fileRemove`) targeting the same file when they cannot be consolidated into a
single action (`EOVERWRITE`).
