/**
 * Minimal Prometheus-compatible metrics registry (no external dependency).
 * Exposed at GET /metrics for the scrape config in infrastructure/monitoring.
 */
type Labels = Record<string, string>;

interface Counter {
  help: string;
  values: Map<string, number>;
}

interface Histogram {
  help: string;
  buckets: number[];
  values: Map<string, { count: number; sum: number; buckets: number[] }>;
}

const counters = new Map<string, Counter>();
const histograms = new Map<string, Histogram>();

function labelKey(labels?: Labels): string {
  if (!labels) return "";
  return Object.entries(labels)
    .map(([k, v]) => `${k}="${String(v).replace(/"/g, "'")}"`)
    .join(",");
}

export function incrementCounter(name: string, help: string, labels?: Labels, value = 1): void {
  const counter = counters.get(name) ?? { help, values: new Map() };
  const key = labelKey(labels);
  counter.values.set(key, (counter.values.get(key) ?? 0) + value);
  counters.set(name, counter);
}

export function observeHistogram(name: string, help: string, value: number, labels?: Labels): void {
  const existing = histograms.get(name) ?? {
    help,
    buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
    values: new Map(),
  };
  const key = labelKey(labels);
  const record = existing.values.get(key) ?? { count: 0, sum: 0, buckets: existing.buckets.map(() => 0) };
  record.count += 1;
  record.sum += value;
  existing.buckets.forEach((bucket, index) => {
    const current = record.buckets[index] ?? 0;
    if (value <= bucket) record.buckets[index] = current + 1;
  });
  existing.values.set(key, record);
  histograms.set(name, existing);
}

export function renderMetrics(): string {
  const lines: string[] = [];
  for (const [name, counter] of counters) {
    lines.push(`# HELP ${name} ${counter.help}`, `# TYPE ${name} counter`);
    for (const [labels, value] of counter.values) {
      lines.push(`${name}${labels ? `{${labels}}` : ""} ${value}`);
    }
  }
  for (const [name, histogram] of histograms) {
    lines.push(`# HELP ${name} ${histogram.help}`, `# TYPE ${name} histogram`);
    for (const [labels, record] of histogram.values) {
      histogram.buckets.forEach((bucket, index) => {
        const suffix = labels ? `${labels},le="${bucket}"` : `le="${bucket}"`;
        lines.push(`${name}_bucket{${suffix}} ${record.buckets[index] ?? 0}`);
      });
      const infSuffix = labels ? `${labels},le="+Inf"` : `le="+Inf"`;
      lines.push(`${name}_bucket{${infSuffix}} ${record.count}`);
      lines.push(`${name}_sum${labels ? `{${labels}}` : ""} ${record.sum}`);
      lines.push(`${name}_count${labels ? `{${labels}}` : ""} ${record.count}`);
    }
  }
  return `${lines.join("\n")}\n`;
}
