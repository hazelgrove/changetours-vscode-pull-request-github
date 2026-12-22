/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Hannah Potter. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

// Entry of the bundle for web pages: one script that defines
// `ChangeTourReview.mount`, and one stylesheet.
import './review.css';
import { mount } from './index';

(globalThis as unknown as { ChangeTourReview: { mount: typeof mount } }).ChangeTourReview = { mount };
