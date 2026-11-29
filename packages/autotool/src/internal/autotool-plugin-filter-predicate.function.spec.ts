import { describe, expect, it } from 'vitest';
import { autotoolPluginFilterPredicate } from './autotool-plugin-filter-predicate.function.js';

describe('autotoolPluginFilterPredicate', () => {
	it('enables all plugins when filters are empty', () => {
		expect(
			autotoolPluginFilterPredicate('autotool-plugin-ts', {
				enabledPlugins: [],
				disabledPlugins: [],
			}),
		).toBe(true);
	});

	it('allows only matching enabledPlugins and excludes disabledPlugins', () => {
		const options = {
			enabledPlugins: [/^autotool-plugin-/],
			disabledPlugins: [/lint/],
		};

		expect(autotoolPluginFilterPredicate('autotool-plugin-ts', options)).toBe(true);
		expect(autotoolPluginFilterPredicate('autotool-plugin-eslint', options)).toBe(false);
		expect(autotoolPluginFilterPredicate('@org/other', options)).toBe(false);
	});

	it('always keeps autotool-plugin-default enabled even when disabled', () => {
		expect(
			autotoolPluginFilterPredicate('autotool-plugin-default', {
				enabledPlugins: [/only-ts/],
				disabledPlugins: [/default/],
			}),
		).toBe(true);
	});
});
