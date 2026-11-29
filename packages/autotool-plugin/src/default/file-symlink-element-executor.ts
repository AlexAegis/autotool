import type { AutotoolElement } from '../types/autotool-element.interface.js';

export interface AutotoolElementFileSymlink extends AutotoolElement<'fileSymlink'> {
	sourceFile: string;
	sourcePluginPackageName: string;
}

export const isAutotoolElementFileSymlink = (
	element: AutotoolElement,
): element is AutotoolElementFileSymlink => {
	return element.executor === 'fileSymlink';
};
