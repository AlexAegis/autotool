import { isNotNullish } from '@alexaegis/common';
import type {
	AutotoolElement,
	AutotoolPluginObject,
	ElementError,
	PackageResolvedElement,
} from 'autotool-plugin';

export const getErrorSourcesFromPackageElement = <Elements extends AutotoolElement>(
	packageElements: PackageResolvedElement<Elements>[],
): Pick<ElementError<Elements>, 'sourcePlugins' | 'sourceElements'> => {
	const seenPluginNames = new Set<string>();
	const sourcePlugins: AutotoolPluginObject<Elements>[] = [];

	for (const packageElement of packageElements) {
		const candidatePlugins = packageElement.sourcePlugins ?? [packageElement.sourcePlugin];
		for (const plugin of candidatePlugins) {
			if (!isNotNullish(plugin) || seenPluginNames.has(plugin.name)) {
				continue;
			}

			seenPluginNames.add(plugin.name);
			sourcePlugins.push(plugin);
		}
	}

	return {
		sourceElements: packageElements.map((packageElement) => packageElement.element),
		sourcePlugins,
	};
};
