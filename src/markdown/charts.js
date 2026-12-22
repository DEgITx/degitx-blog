import { parse } from 'yaml';
import { z } from 'astro/zod';

/**
 * ```chart fences -> inline SVG.
 *
 * A post holds only the numbers; geometry, type sizes and colours live here, so
 * every chart on the site looks the same and can be restyled in one place. The
 * output is inline SVG painted with the site's CSS variables, so it follows the
 * theme toggle and needs no client-side script.
 *
 * Each chart is drawn twice, for wide and for narrow screens, and CSS shows one
 * of them. Scaling a single drawing down to a phone makes its labels unreadable.
 *
 * The format is documented in the README. Anything malformed fails the build.
 */

const WIDE = 720;
const NARROW = 300;
const SLOTS = 8;

const FG = 'var(--color-fg)';
const MUTED = 'var(--color-fg-muted)';
const SUBTLE = 'var(--color-fg-subtle)';
const BORDER = 'var(--color-border)';

// --- Input -----------------------------------------------------------------

const text = z.string().trim().min(1);
const better = z.enum(['lower', 'higher']).optional();
const colors = z.record(z.string(), z.int().min(1).max(SLOTS)).default({});

/** `- label: value`, one entry per list item, so the order is always the author's. */
const bar = z
  .record(z.string(), z.number().nonnegative())
  .refine((entry) => Object.keys(entry).length === 1, 'expected a single "label: value"')
  .transform((entry) => {
    const [label, value] = Object.entries(entry)[0];
    return { label, value };
  });

const barChart = z.strictObject({
  type: z.literal('bar'),
  caption: text,
  colors,
  /** `shared` makes a bar's length mean the same thing in every panel. */
  scale: z.enum(['shared', 'panel']).default('panel'),
  panels: z
    .array(
      z.strictObject({
        title: text,
        subtitle: text.optional(),
        better,
        unit: z.string().default(''),
        decimals: z.int().min(0).max(6).optional(),
        bars: z.array(bar).min(1),
        note: text.optional(),
      })
    )
    .min(1),
});

const lineChart = z
  .strictObject({
    type: z.literal('line'),
    caption: text,
    colors,
    title: text,
    subtitle: text.optional(),
    better,
    unit: z.string().default(''),
    decimals: z.int().min(0).max(6).optional(),
    x: z.array(z.union([z.number(), z.string()])).min(2),
    xLabel: text.optional(),
    series: z
      .array(
        z.strictObject({
          name: text,
          /** Legend text, when it should say more than the name. */
          label: text.optional(),
          values: z.array(z.number().nonnegative()),
          /** The x positions whose value is written next to the point. */
          show: z.array(z.union([z.number(), z.string()])).default([]),
        })
      )
      .min(1),
    /** Horizontal dotted lines to compare the series against. */
    references: z
      .array(
        z.strictObject({ name: text, label: text.optional(), value: z.number().nonnegative() })
      )
      .default([]),
  })
  .superRefine((chart, ctx) => {
    for (const { name, values, show } of chart.series) {
      if (values.length !== chart.x.length)
        ctx.addIssue(`"${name}" has ${values.length} values for ${chart.x.length} x positions`);
      for (const x of show)
        if (!chart.x.includes(x)) ctx.addIssue(`"${name}" shows x = ${x}, which is not in x`);
    }
  });

const schema = z.discriminatedUnion('type', [barChart, lineChart]);

// --- Drawing helpers -------------------------------------------------------

const escape = (value) =>
  String(value).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

const n = (value) => Number(value.toFixed(1));

/** Approximate width in Inter. Only used to wrap lines and reserve space. */
function textWidth(value, size, bold = false) {
  let em = 0;
  for (const c of value) {
    if (/[iljtfrI.,:;'|!()[\]/ ]/.test(c)) em += 0.32;
    else if (/[mwMW—]/.test(c)) em += 0.88;
    else if (/[A-Z0-9+×÷−±]/.test(c)) em += 0.65;
    else em += 0.57;
  }
  return em * size * (bold ? 1.05 : 1);
}

function wrap(value, width, size, bold) {
  const lines = [];
  for (const word of value.split(/\s+/)) {
    const joined = lines.length ? `${lines.at(-1)} ${word}` : word;
    if (lines.length && textWidth(joined, size, bold) <= width) lines[lines.length - 1] = joined;
    else lines.push(word);
  }
  return lines;
}

function label(x, y, value, { size = 11, fill = SUBTLE, bold = false, anchor } = {}) {
  return (
    `<text x="${n(x)}" y="${n(y)}" font-size="${size}"` +
    (bold ? ' font-weight="600"' : '') +
    (anchor ? ` text-anchor="${anchor}"` : '') +
    ` fill="${fill}">${escape(value)}</text>`
  );
}

const line = (x1, y1, x2, y2) =>
  `<line x1="${n(x1)}" y1="${n(y1)}" x2="${n(x2)}" y2="${n(y2)}" stroke="${BORDER}" stroke-width="1"/>`;

/** 1746 -> "1 746", with a no-break space. */
function formatNumber(value, decimals) {
  const [int, fraction] = value.toFixed(decimals).split('.');
  const grouped = int.replace(/\B(?=(\d{3})+$)/g, '\u00a0');
  return fraction ? `${grouped}.${fraction}` : grouped;
}

function formatter({ unit, decimals }, values) {
  const places = decimals ?? Math.max(...values.map((v) => (String(v).split('.')[1] ?? '').length));
  return (value) => formatNumber(value, places) + (unit ? `\u00a0${unit}` : '');
}

/** Title, subtitle and direction hint. Returns the baseline of the last line. */
function heading(out, { title, subtitle, better: direction }, top, width, narrow) {
  const hint = direction && (direction === 'lower' ? '↓ lower is better' : '↑ higher is better');
  let y = top + 12;

  wrap(title, width - (hint && !narrow ? 120 : 0), 13, true).forEach((row, i) => {
    if (i) y += 17;
    out.push(label(0, y, row, { size: 13, fill: FG, bold: true }));
  });
  if (hint && !narrow) out.push(label(width, top + 12, hint, { size: 10.5, anchor: 'end' }));

  if (subtitle)
    wrap(subtitle, width, 11).forEach((row, i) => {
      y += i ? 14 : 18;
      out.push(label(0, y, row));
    });
  if (hint && narrow) out.push(label(0, (y += 17), hint, { size: 10.5 }));

  return y;
}

// --- Bar chart -------------------------------------------------------------

function drawBars(chart, slotOf, width) {
  const narrow = width === NARROW;
  const peak = (panels) => Math.max(...panels.flatMap((p) => p.bars.map((b) => b.value))) || 1;
  const out = [];
  let top = 0;
  let bottom = 0;

  const labels = chart.panels.flatMap((p) => p.bars.map((b) => textWidth(b.label, 11.5)));
  const left = narrow ? 1 : Math.min(260, Math.max(140, ...labels)) + 12;

  for (const panel of chart.panels) {
    const format = formatter(panel, panel.bars.map((b) => b.value));
    const values = panel.bars.map((b) => textWidth(format(b.value), 11.5, true));
    const room = width - left - Math.max(narrow ? 0 : 96, Math.max(...values) + 12);
    const max = peak(chart.scale === 'shared' ? chart.panels : [panel]);
    const height = narrow ? 16 : 22;

    let y = heading(out, panel, top, width, narrow) + (narrow ? 8 : 12);
    const axis = y;

    panel.bars.forEach(({ label: name, value }, i) => {
      if (narrow) {
        if (i) y += 7;
        for (const row of wrap(name, width, 11.5)) out.push(label(0, (y += 13), row, { size: 11.5, fill: MUTED }));
        y += 6;
      } else if (i) y += 13;

      // Even a value that rounds to nothing leaves a visible sliver.
      const length = value ? Math.max(1.5, (value / max) * room) : 0;
      const r = Math.min(4, length);
      const middle = y + height / 2 + 4;
      if (!narrow) out.push(label(left - 12, middle, name, { size: 11.5, fill: MUTED, anchor: 'end' }));
      if (length)
        out.push(
          `<path d="M${n(left)} ${n(y)}h${n(length - r)}a${n(r)} ${n(r)} 0 0 1 ${n(r)} ${n(r)}v${n(height - 2 * r)}a${n(r)} ${n(r)} 0 0 1 ${n(-r)} ${n(r)}h${n(r - length)}Z" fill="var(--chart-${slotOf(name)})"/>`
        );
      out.push(label(left + length + 9, middle, format(value), { size: 11.5, fill: FG, bold: true }));
      y += height;
    });

    if (!narrow) out.push(line(left - 0.5, axis, left - 0.5, y));
    bottom = y;

    if (panel.note) {
      const x = narrow ? 0 : left;
      wrap(panel.note, width - x, 10.5).forEach((row, i) => {
        bottom += i ? 14 : 20;
        out.push(label(x, bottom, row, { size: 10.5 }));
      });
      bottom += 3;
    }
    top = bottom + 26;
  }

  return { height: bottom, body: out };
}

// --- Line chart ------------------------------------------------------------

/** Four equal, round steps that reach the largest value. */
function axisStep(max) {
  const raw = (max || 1) / 4;
  const power = 10 ** Math.floor(Math.log10(raw));
  const factor = [1, 2, 2.5, 5, 10].find((m) => m * power >= raw * (1 - 1e-9));
  return Number((factor * power).toPrecision(2));
}

function drawLines(chart, slotOf, width) {
  const narrow = width === NARROW;
  const out = [];
  let y = heading(out, chart, 0, width, narrow) + 6;

  // Legend, flowing onto as many rows as it needs.
  let x = 0;
  y += 14;
  const legend = [...chart.series, ...chart.references.map((r) => ({ ...r, dotted: true }))];
  for (const { name, label: long, dotted } of legend) {
    const rows = wrap(long ?? name, width - 26, 11);
    const span = 26 + Math.max(...rows.map((row) => textWidth(row, 11)));
    if (x && x + span > width) {
      x = 0;
      y += 17;
    }
    const stroke = `stroke="var(--chart-${slotOf(name)})" stroke-width="2" stroke-linecap="round"`;
    out.push(
      `<line x1="${n(x + 1)}" y1="${n(y - 4)}" x2="${n(x + 17)}" y2="${n(y - 4)}" ${stroke}${dotted ? ' stroke-dasharray="1 5"' : ''}/>`
    );
    rows.forEach((row, i) => {
      if (i) y += 14;
      out.push(label(x + 24, y, row, { fill: MUTED }));
    });
    x += span + 18;
  }

  const all = [...chart.series.flatMap((s) => s.values), ...chart.references.map((r) => r.value)];
  const step = axisStep(Math.max(...all));
  const ticks = [0, 1, 2, 3, 4].map((i) => i * step).map(formatter({}, [step]));

  if (chart.unit) out.push(label(0, (y += 22), chart.unit, { size: 10.5 }));
  const plotTop = y + 14;
  const plotBottom = plotTop + (narrow ? 150 : 160);
  const left = Math.max(...ticks.map((t) => textWidth(t, 10.5))) + 16;
  const right = width - (narrow ? 12 : 28);
  const px = (i) => left + (i / (chart.x.length - 1)) * (right - left);
  const py = (value) => plotBottom - (value / (4 * step)) * (plotBottom - plotTop);

  ticks.forEach((tick, i) => {
    out.push(line(left, py(i * step), right, py(i * step)));
    out.push(label(left - 10, py(i * step) + 4, tick, { size: 10.5, anchor: 'end' }));
  });

  for (const { name, value } of chart.references)
    out.push(
      `<line x1="${n(left)}" y1="${n(py(value))}" x2="${n(right)}" y2="${n(py(value))}" stroke="var(--chart-${slotOf(name)})" stroke-width="2" stroke-dasharray="1 5" stroke-linecap="round"/>`
    );

  for (const { name, values, show } of chart.series) {
    const color = `var(--chart-${slotOf(name)})`;
    const points = values.map((v, i) => `${n(px(i))} ${n(py(v))}`);
    out.push(
      `<path d="M${points.join('L')}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`
    );
    values.forEach((v, i) =>
      out.push(
        `<circle cx="${n(px(i))}" cy="${n(py(v))}" r="4.5" fill="${color}" stroke="var(--color-surface)" stroke-width="2"/>`
      )
    );

    const format = formatter(chart, values);
    values.forEach((v, i) => {
      if (!show.includes(chart.x[i])) return;
      // Written on the side the line does not leave through.
      const before = values[i - 1] ?? Infinity;
      const after = values[i + 1] ?? Infinity;
      const below = v < before && v < after && py(v) + 20 < plotBottom;
      const anchor = i === 0 ? 'start' : i === values.length - 1 ? 'end' : 'middle';
      out.push(label(px(i), py(v) + (below ? 20 : -13), format(v), { fill: FG, bold: true, anchor }));
    });
  }

  y = plotBottom + 20;
  chart.x.forEach((tick, i) => out.push(label(px(i), y, tick, { size: 10.5, anchor: 'middle' })));
  if (chart.xLabel)
    wrap(chart.xLabel, right - left, 10.5).forEach((row, i) => {
      y += i ? 14 : 18;
      out.push(label((left + right) / 2, y, row, { size: 10.5, anchor: 'middle' }));
    });

  return { height: y + 4, body: out };
}

// --- Rendering -------------------------------------------------------------

/**
 * One colour slot per subject for the whole post: a label seen in an earlier
 * chart keeps its colour, a new one takes the first free slot. `colors` pins a
 * label to a slot by hand and only has to be written once.
 */
function assignSlots(chart, slots) {
  const names =
    chart.type === 'bar'
      ? chart.panels.flatMap((p) => p.bars.map((b) => b.label))
      : [...chart.series, ...chart.references].map((s) => s.name);

  for (const [name, slot] of Object.entries(chart.colors)) {
    const owner = [...slots].find(([other, used]) => used === slot && other !== name)?.[0];
    if (owner) throw new Error(`colour ${slot} already belongs to "${owner}"`);
    if (slots.has(name) && slots.get(name) !== slot)
      throw new Error(`"${name}" already has colour ${slots.get(name)}`);
    slots.set(name, slot);
  }

  for (const name of names) {
    if (slots.has(name)) continue;
    const taken = new Set(slots.values());
    const free = Array.from({ length: SLOTS }, (_, i) => i + 1).find((slot) => !taken.has(slot));
    if (!free) throw new Error(`more than ${SLOTS} different subjects in one post`);
    slots.set(name, free);
  }
}

/** Render one fence body. `slots` carries label colours between a post's charts. */
export function renderChart(source, slots = new Map()) {
  const parsed = schema.safeParse(parse(source));
  if (!parsed.success)
    throw new Error(
      parsed.error.issues.map((i) => `${i.path.join('.') || 'chart'}: ${i.message}`).join('; ')
    );

  const chart = parsed.data;
  assignSlots(chart, slots);

  const draw = chart.type === 'bar' ? drawBars : drawLines;
  const svg = (width, variant) => {
    const { height, body } = draw(chart, (name) => slots.get(name), width);
    const h = Math.ceil(height);
    return `<svg class="chart-${variant}" viewBox="0 0 ${width} ${h}" width="${width}" height="${h}" role="img" xmlns="http://www.w3.org/2000/svg"><title>${escape(chart.caption)}</title>${body.join('')}</svg>`;
  };

  return `<figure class="chart">${svg(WIDE, 'wide')}${svg(NARROW, 'narrow')}<figcaption>${escape(chart.caption)}</figcaption></figure>`;
}

/** Sätteri mdast plugin. A factory, so each post starts with its own colours. */
export const charts = () => {
  const slots = new Map();

  return {
    name: 'charts',
    code(node, ctx) {
      if (node.lang !== 'chart') return;
      try {
        ctx.replaceNode(node, { type: 'html', value: renderChart(node.value, slots) });
      } catch (error) {
        const where = ctx.fileURL?.pathname.split('/').pop() ?? 'post';
        const what = node.value.match(/^caption:\s*(.+)$/m)?.[1] ?? 'untitled';
        throw new Error(`Invalid chart in ${where} (${what}): ${error.message}`);
      }
    },
  };
};
