// The health findings as SARIF 2.1.0, the format code hosts read for their security views.
import { translate } from './i18n.mjs';
import { VERSION } from './util.mjs';

const LEVEL = { high: 'error', medium: 'warning', low: 'note', info: 'note' };
const flat = (v, lang) => (v && typeof v === 'object' ? v[lang] ?? Object.values(v)[0] ?? '' : v);

/** The words of one finding in one language: { title, what, fix }. */
export function findingText(locales, f, lang = 'en') {
  const params = { file: f.file || '', line: f.line || '' };
  for (const [k, v] of Object.entries(f.params || {})) params[k] = flat(v, lang);
  if (f.params?.variant) params.variantText = translate(locales, lang, `health.rules.${f.rule}.variants.${f.params.variant}`);
  const say = (part) => translate(locales, lang, `health.rules.${f.rule}.${part}`, params);
  return { title: say('title'), what: say('what'), fix: say('fix') };
}

export function toSarif(health, locales, { lang = 'en' } = {}) {
  const list = health.findings.filter((f) => !f.overflow);
  const rules = [...new Set(list.map((f) => f.rule))].sort().map((id) => {
    const one = list.find((f) => f.rule === id);
    return { id, name: id, shortDescription: { text: findingText(locales, one, lang).title }, defaultConfiguration: { level: LEVEL[one.severity] }, properties: { category: one.category } };
  });
  return {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [{
      tool: { driver: { name: 'SuperPlan', version: VERSION, informationUri: 'https://github.com/abuhassan-dev/SuperPlan', rules } },
      results: list.map((f) => {
        const text = findingText(locales, f, lang);
        return {
          ruleId: f.rule,
          level: LEVEL[f.severity],
          message: { text: `${text.title}. ${text.what}` },
          ...(f.file ? { locations: [{ physicalLocation: { artifactLocation: { uri: f.file, uriBaseId: '%SRCROOT%' }, region: { startLine: f.line || 1 } } }] } : {}),
          partialFingerprints: { superplanId: f.id },
          ...(health.baseline ? { baselineState: f.new ? 'new' : 'unchanged' } : {}),
          properties: { severity: f.severity, category: f.category },
        };
      }),
    }],
  };
}
