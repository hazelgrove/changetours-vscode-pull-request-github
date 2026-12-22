/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Hannah Potter. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

// Entry of the bundle for web pages: one script that defines
// `ChangeTourReview.mount` and `.withChanges`, and one stylesheet.
import './review.css';
import { mount, withChanges } from './index';

(globalThis as unknown as { ChangeTourReview: { mount: typeof mount; withChanges: typeof withChanges } }).ChangeTourReview = { mount, withChanges };
