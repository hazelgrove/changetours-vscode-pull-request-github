/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Hannah Potter. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { h, svg } from './dom';
import { inlineText, type TableBlock } from './markdown';

/**
 * A quiet plot of a Markdown table, asked for by a comment above it:
 *
 *   <!-- changetour:plot kind="bar" x="File" y="Patch coverage" -->
 *
 * `kind` is bar, line or point; `y` may name up to three columns, separated by
 * commas. The table itself stays one click away.
 */

interface Datum { value: number; label: string }
interface Series { name: string; data: (Datum | undefined)[] }
export interface PlotData { kind: 'bar' | 'line' | 'point'; x: string; names: string[]; xs?: number[]; series: Series[] }

const MAX_SERIES = 3;

function read(cell: string): Datum | undefined {
	const m = /[-\u2212+]?\d[\d,]*(?:\.\d+)?(?:[eE][-+]?\d+)?/.exec(cell);
	const value = m ? parseFloat(m[0].replace(/,/g, '').replace('\u2212', '-')) : NaN;
	return Number.isFinite(value) ? { value, label: cell.trim() } : undefined;
}

/** What to draw, or undefined when the table does not fit the request; then the table is shown. */
export function plotData(table: TableBlock): PlotData | undefined {
	const { kind = 'bar', x, y } = table.plot ?? {};
	if (kind !== 'bar' && kind !== 'line' && kind !== 'point') {
		return undefined;
	}
	const head = table.head.map(c => inlineText(c).trim());
	const column = (name: string) => head.findIndex(t => t.toLowerCase() === name.trim().toLowerCase());
	const xAt = x ? column(x) : 0;
	const wanted = y ? (column(y) !== -1 ? [y] : y.split(',')) : [head[xAt === 0 ? 1 : 0] ?? ''];
	const ys = wanted.map(column);
	if (xAt === -1 || ys.length === 0 || ys.length > MAX_SERIES || ys.includes(-1) || table.rows.length === 0) {
		return undefined;
	}
	const cells = table.rows.map(r => r.map(inlineText));
	const series = ys.map(i => ({ name: head[i], data: cells.map(r => read(r[i])) }));
	if (!series.some(s => s.data.some(Boolean))) {
		return undefined;
	}
	const names = cells.map(r => r[xAt]);
	const xs = names.map(n => read(n)?.value);
	const numeric = xs.every((v): v is number => v !== undefined) && names.every(n => /^[-\u2212+]?[\d.,]+\s*\S{0,3}$/.test(n.trim()));
	if (kind === 'point' && !numeric) {
		return undefined;
	}
	return { kind, x: head[xAt], names, xs: numeric && kind !== 'bar' ? xs as number[] : undefined, series };
}

function ticks(min: number, max: number, count: number): number[] {
	const span = max - min || 1;
	const raw = span / count;
	const power = 10 ** Math.floor(Math.log10(raw));
	const step = [1, 2, 5, 10].map(s => s * power).find(s => s >= raw)!;
	const out: number[] = [];
	for (let v = Math.ceil(min / step - 1e-9) * step; v <= max + step * 1e-6; v += step) {
		out.push(Math.abs(v) < step * 1e-6 ? 0 : parseFloat(v.toPrecision(12)));
	}
	return out;
}

const compact = (v: number) => Math.abs(v) >= 10_000 ? new Intl.NumberFormat('en', { notation: 'compact' }).format(v) : v.toLocaleString('en', { maximumFractionDigits: 6 });

function range(data: PlotData, zero: boolean): [number, number] {
	const all = data.series.flatMap(s => s.data).filter((d): d is Datum => !!d);
	let min = Math.min(...all.map(d => d.value));
	let max = Math.max(...all.map(d => d.value));
	if (all.every(d => /%$/.test(d.label)) && min >= 0 && max <= 100 && zero) {
		return [0, 100];
	}
	if (zero) {
		min = Math.min(0, min);
		max = Math.max(0, max);
	}
	if (min === max) {
		max = min + 1;
	}
	return [min, max];
}

const LEFT = 8;
let ruler: CanvasRenderingContext2D | null | undefined;

function textWidth(text: string): number {
	ruler ??= document.createElement('canvas').getContext('2d');
	if (!ruler) {
		return text.length * 7;
	}
	ruler.font = '12px system-ui, sans-serif';
	return ruler.measureText(text).width;
}

/** Paths and names keep their end, which tells them apart. */
function shorten(text: string, width: number): string {
	if (textWidth(text) <= width) {
		return text;
	}
	let from = 1;
	while (from < text.length && textWidth('…' + text.slice(from)) > width) {
		from++;
	}
	return '…' + text.slice(from);
}

export function drawPlot(data: PlotData, width: number): SVGElement {
	const title = `${data.series.map(s => s.name).join(', ')} by ${data.x}`;
	return data.kind === 'bar' ? drawBars(data, width, title) : drawXY(data, width, title);
}

function describe(data: PlotData, i: number): string {
	return `${data.names[i]}: ${data.series.map(s => (data.series.length > 1 ? `${s.name} ` : '') + (s.data[i]?.label ?? 'no value')).join(', ')}`;
}

function drawBars(data: PlotData, width: number, title: string): SVGElement {
	const n = data.series.length;
	const bar = n === 1 ? 14 : 11;
	const pitch = n * bar + (n - 1) * 2 + 12;
	const nameWidth = Math.min(Math.ceil(Math.max(...data.names.map(textWidth))) + 14, width * 0.45);
	const valueWidth = Math.ceil(Math.max(...data.series.flatMap(s => s.data).map(d => textWidth(d?.label ?? '')))) + 14;
	const [min, max] = range(data, true);
	const x0 = LEFT + nameWidth;
	const room = Math.max(40, width - x0 - valueWidth - (min < 0 ? valueWidth : 0));
	const scale = (v: number) => x0 + (min < 0 ? valueWidth : 0) + (v - min) / (max - min) * room;
	const height = data.names.length * pitch + 4;
	const marks: SVGElement[] = [];
	data.names.forEach((name, i) => {
		const top = 4 + i * pitch;
		const group = svg('g', { class: 'ctr-mark', 'data-i': i });
		group.append(
			svg('rect', { class: 'hit', x: 0, y: top - 4, width, height: pitch }),
			svg('text', { class: 'name', x: x0 - 8, y: top + (pitch - 12) / 2, 'text-anchor': 'end', dy: '.35em' }, shorten(name, nameWidth - 10)),
		);
		data.series.forEach((s, k) => {
			const d = s.data[i];
			const y = top + k * (bar + 2);
			if (!d) {
				group.append(svg('text', { class: 'value', x: scale(0) + 6, y: y + bar / 2, dy: '.35em' }, '\u2013'));
				return;
			}
			const a = scale(0);
			const b = scale(d.value);
			const w = Math.max(Math.abs(b - a), d.value === 0 ? 0 : 1.5);
			const r = Math.min(4, w);
			const right = d.value >= 0;
			// Square at the baseline, rounded at the end.
			const path = right
				? `M${a} ${y}h${w - r}a${r} ${r} 0 0 1 ${r} ${r}v${bar - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${r - w}z`
				: `M${a} ${y}h${r - w}a${r} ${r} 0 0 0 ${-r} ${r}v${bar - 2 * r}a${r} ${r} 0 0 0 ${r} ${r}h${w - r}z`;
			group.append(
				svg('path', { class: `series s${k + 1}`, d: path }),
				svg('text', { class: 'value', x: right ? a + w + 6 : a - w - 6, y: y + bar / 2, dy: '.35em', 'text-anchor': right ? 'start' : 'end' }, d.label),
			);
		});
		marks.push(group);
	});
	return svg('svg', { class: 'ctr-svg', width, height, viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': `${title}. ${data.names.map((_, i) => describe(data, i)).join('; ')}` },
		...marks, svg('line', { class: 'axis', x1: scale(0), x2: scale(0), y1: 0, y2: height }));
}

function drawXY(data: PlotData, width: number, title: string): SVGElement {
	const height = 190;
	const [min0, max0] = range(data, data.kind === 'line' && !data.xs);
	const pad = (max0 - min0) * 0.05;
	const yTicks = ticks(min0, max0, 4);
	const min = Math.min(min0, yTicks[0]);
	const max = Math.max(max0 + pad, yTicks[yTicks.length - 1]);
	const left = Math.max(...yTicks.map(t => compact(t).length)) * 7 + 14;
	const right = 16;
	const bottom = height - 40;
	const y = (v: number) => bottom - (v - min) / (max - min) * (bottom - 10);
	const xs = data.xs;
	const lo = xs ? Math.min(...xs) : 0;
	const hi = xs ? Math.max(...xs) : Math.max(1, data.names.length - 1);
	const x = (i: number) => left + 6 + ((xs ? xs[i] : i) - lo) / (hi - lo || 1) * (width - left - right - 6);
	const out = svg('svg', { class: 'ctr-svg', width, height, viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': `${title}. ${data.names.map((_, i) => describe(data, i)).join('; ')}` });
	for (const t of yTicks) {
		out.append(
			svg('line', { class: 'grid', x1: left, x2: width - right, y1: y(t), y2: y(t) }),
			svg('text', { class: 'tick', x: left - 6, y: y(t), dy: '.35em', 'text-anchor': 'end' }, compact(t)),
		);
	}
	if (xs) {
		for (const t of ticks(lo, hi, Math.max(2, Math.floor(width / 110)))) {
			out.append(svg('text', { class: 'tick', x: left + 6 + (t - lo) / (hi - lo || 1) * (width - left - right - 6), y: bottom + 15, 'text-anchor': 'middle' }, compact(t)));
		}
	} else {
		const every = Math.ceil(data.names.length * Math.max(...data.names.map(s => s.length)) * 7 / (width - left));
		data.names.forEach((name, i) => {
			if (i % every === 0) {
				out.append(svg('text', { class: 'tick', x: x(i), y: bottom + 15, 'text-anchor': i === 0 ? 'start' : i === data.names.length - 1 ? 'end' : 'middle' }, name));
			}
		});
	}
	out.append(svg('text', { class: 'tick', x: width - right, y: height - 6, 'text-anchor': 'end' }, data.x));
	data.series.forEach((s, k) => {
		if (data.kind === 'line') {
			let pen = 'M';
			const d = s.data.map((p, i) => {
				if (!p) {
					pen = 'M';
					return '';
				}
				const step = `${pen}${x(i)} ${y(p.value)}`;
				pen = 'L';
				return step;
			}).join('');
			out.append(svg('path', { class: `line s${k + 1}`, d }));
		}
	});
	data.names.forEach((_, i) => {
		const group = svg('g', { class: 'ctr-mark', 'data-i': i });
		const slot = Math.max(24, (width - left - right) / data.names.length);
		const p = data.series[0].data[i];
		group.append(data.kind === 'line'
			? svg('rect', { class: 'hit', x: x(i) - slot / 2, y: 0, width: slot, height: bottom })
			: svg('circle', { class: 'hit', cx: x(i), cy: y(p?.value ?? min), r: 12 }));
		if (data.kind === 'line') {
			group.append(svg('line', { class: 'hair', x1: x(i), x2: x(i), y1: 6, y2: bottom }));
		}
		data.series.forEach((s, k) => {
			const d = s.data[i];
			if (d) {
				group.append(svg('circle', { class: `dot s${k + 1}`, cx: x(i), cy: y(d.value), r: 4 }));
			}
		});
		out.append(group);
	});
	return out;
}

export interface PlotFigure {
	element: HTMLElement;
	/** Draw for the width there is now, so that what is below knows its place. */
	fit(): void;
	unmount(): void;
}

/** The plot with its legend, its readout and the table behind it. */
export function plotFigure(data: PlotData, table: HTMLElement): PlotFigure {
	const canvas = h('div', { class: 'ctr-canvas' });
	const tip = h('div', { class: 'ctr-tip', hidden: true });
	const box = h('div', { class: 'ctr-plotbox' }, canvas, tip);
	table.hidden = true;
	const toggle = h('button', {
		type: 'button', class: 'ctr-quiet', 'aria-pressed': 'false', on: {
			click: () => {
				table.hidden = !table.hidden;
				box.hidden = !table.hidden;
				toggle.textContent = table.hidden ? 'Table' : 'Plot';
				toggle.setAttribute('aria-pressed', String(!table.hidden));
			}
		}
	}, 'Table');
	const legend = data.series.length > 1 && h('span', { class: 'ctr-legend' }, ...data.series.map((s, i) => h('span', {}, h('i', { class: `s${i + 1}` }), s.name)));
	const caption = data.series.length > 1 ? `By ${data.x}` : `${data.series[0].name} by ${data.x}`;
	const element = h('figure', { class: 'ctr-plot' }, h('figcaption', {}, h('span', {}, caption), legend, toggle), box, table);

	let width = 0;
	const fit = () => {
		const now = Math.min(Math.floor(box.clientWidth), 1080);
		if (now > 0 && now !== width) {
			width = now;
			canvas.replaceChildren(drawPlot(data, width));
		}
	};
	const observer = new ResizeObserver(fit);
	observer.observe(box);
	box.addEventListener('pointermove', e => {
		const mark = (e.target as Element).closest<SVGElement>('.ctr-mark');
		tip.hidden = !mark;
		if (mark) {
			const i = Number(mark.dataset.i);
			tip.replaceChildren(
				...data.series.map((s, k) => h('div', {}, data.series.length > 1 && h('i', { class: `s${k + 1}` }), h('strong', {}, s.data[i]?.label ?? '\u2013'), data.series.length > 1 && ` ${s.name}`)),
				h('div', { class: 'ctr-dim' }, data.names[i]),
			);
			const area = box.getBoundingClientRect();
			tip.style.left = `${Math.min(e.clientX - area.left + 14, area.width - tip.offsetWidth)}px`;
			tip.style.top = `${e.clientY - area.top + 14}px`;
		}
	});
	box.addEventListener('pointerleave', () => { tip.hidden = true; });
	return { element, fit, unmount: () => observer.disconnect() };
}
