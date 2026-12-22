/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Hannah Potter. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/


import type { ReadingEvent } from './host';

/** Hand over what there is after so long, or when it is so many. */
const WAIT = 5000;
const MANY = 100;

type Untimed<E> = E extends ReadingEvent ? Omit<E, 'time'> : never;

/** Collects events and hands them to the host in small batches. */
export class Recorder {
	private events: ReadingEvent[] = [];
	private failing = false;
	private timer?: ReturnType<typeof setTimeout>;
	private readonly start = performance.now();

	constructor(private readonly send: (events: ReadingEvent[]) => void | Promise<unknown>) { }

	/** Milliseconds since the screen was opened, on a clock nobody sets. */
	time(at = performance.now()): number {
		return Math.round(at - this.start);
	}

	add(event: Untimed<ReadingEvent>, at?: number): void {
		const { type, ...rest } = event;
		this.events.push({ type, time: this.time(at), ...rest } as ReadingEvent);
		if (this.events.length >= MANY && !this.failing) {
			this.flush();
		} else {
			this.timer ??= setTimeout(this.flush, WAIT);
		}
	}

	readonly flush = (): void => {
		clearTimeout(this.timer);
		this.timer = undefined;
		const batch = this.events.splice(0, MANY);
		if (batch.length === 0) {
			return;
		}
		const failed = () => {
			// With the next batch, unless there has been no taker for very long.
			this.events = [...batch, ...this.events].slice(-50 * MANY);
			this.failing = true;
			this.timer ??= setTimeout(this.flush, WAIT);
		};
		const next = () => {
			this.failing = false;
			if (this.events.length >= MANY) {
				this.flush();
			}
		};
		try {
			void Promise.resolve(this.send(batch)).then(next, failed);
		} catch {
			failed();
		}
	};
}
