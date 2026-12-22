/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Hannah Potter. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

declare module '!!css-loader!*' {
	/** The rules of the stylesheet; `String()` of it is its text. */
	const css: { toString(): string };
	export default css;
}
