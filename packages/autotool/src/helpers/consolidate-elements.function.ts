import { isNotNullish, isNullish } from '@alexaegis/common';
import type { NormalizedLoggerOption } from '@alexaegis/logging';
import type {
	AppliedElement,
	AutotoolElement,
	AutotoolPluginObject,
	ExecutorMap,
	PackageResolvedElement,
	WorkspacePackage,
} from 'autotool-plugin';

const combinedDescriptions = (elements: AppliedElement[]): string | undefined => {
	const descriptions = [
		...new Set(
			elements
				.map((element) => element.description?.trim())
				.filter((description): description is string => Boolean(description)),
		),
	];

	return descriptions.length > 0 ? descriptions.join('; ') : undefined;
};

const collectContributingPlugins = <Elements extends AutotoolElement>(
	elements: PackageResolvedElement<Elements>[],
): AutotoolPluginObject<Elements>[] => {
	const seenPluginNames = new Set<string>();
	const plugins: AutotoolPluginObject<Elements>[] = [];

	for (const packageElement of elements) {
		const candidates = packageElement.sourcePlugins ?? [packageElement.sourcePlugin];
		for (const plugin of candidates) {
			if (isNotNullish(plugin) && !seenPluginNames.has(plugin.name)) {
				seenPluginNames.add(plugin.name);
				plugins.push(plugin);
			}
		}
	}

	return plugins;
};

/**
 * Returns a smaller list of elements if their executor can consolidate them.
 * Drops elements whose executor is not present in executorMap.
 */
export const consolidateElementsAndFilterOutNonExecutables = <
	Elements extends AutotoolElement = AutotoolElement,
>(
	elements: PackageResolvedElement<Elements>[],
	workspacePackage: WorkspacePackage,
	executorMap: ExecutorMap<Elements>,
	options: NormalizedLoggerOption,
): PackageResolvedElement<Elements>[] => {
	const elementsByExecutor = new Map<string, PackageResolvedElement<Elements>[]>();

	for (const packageElement of elements) {
		const executorType = packageElement.element.executor;
		if (!executorMap.has(executorType)) {
			continue;
		}
		const group = elementsByExecutor.get(executorType);
		if (group) {
			group.push(packageElement);
		} else {
			elementsByExecutor.set(executorType, [packageElement]);
		}
	}

	const result: PackageResolvedElement<Elements>[] = [];

	for (const [executorType, elementsOfExecutor] of elementsByExecutor) {
		const executor = executorMap.get(executorType);
		if (!executor) {
			continue;
		}

		if (executor.consolidate) {
			const allElements = elementsOfExecutor.map((e) => e.element);
			options.logger.trace('elements before consolidation', allElements);
			const consolidated = executor.consolidate(allElements);
			options.logger.trace('elements after consolidation', consolidated);

			if (isNullish(consolidated)) {
				continue;
			}

			const combinedDescription = combinedDescriptions(allElements);
			const contributingPlugins = collectContributingPlugins(elementsOfExecutor);
			const primarySourcePlugin = contributingPlugins[0] ?? executor.sourcePlugin;
			const consolidatedList = Array.isArray(consolidated) ? consolidated : [consolidated];

			for (const consolidatedElement of consolidatedList) {
				const clonedElement: AppliedElement<Elements> =
					combinedDescription === undefined
						? { ...consolidatedElement }
						: { ...consolidatedElement, description: combinedDescription };

				result.push({
					element: clonedElement as Elements,
					sourcePlugin: primarySourcePlugin,
					...(contributingPlugins.length > 1
						? { sourcePlugins: contributingPlugins }
						: {}),
					workspacePackage,
				});
			}
		} else {
			result.push(...elementsOfExecutor);
		}
	}

	return result;
};
