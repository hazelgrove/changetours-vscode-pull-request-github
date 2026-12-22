/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Hannah Potter. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import type { MountedReview, ReviewData, ReviewHost } from './host';
import { Screen } from './screen';

export type * from './host';
export { withChanges } from '../../src/common/tourMarks';

/**
 * Show a change tour in `element`, which must have a height of its own.
 * See `host.ts` for what the screen asks of the page around it.
 */
export function mount(element: HTMLElement, host: ReviewHost, initial: ReviewData): MountedReview {
	return new Screen(element, host, initial);
}
