// The blocks sheet reader's edge cases (from usta-com D-154, D-155, D-165), the properties form:
//   node tests/page-studio/sheet-config.mjs   (exits 1 if one fails; part of npm run test:studio)
/* eslint-disable no-console, max-len -- a test script */

const { optionRows } = await import('../../tools/page-studio/shared/properties.js');
const sheet = (props, data = []) => ({
  data: { data: data.map((r) => ({ name: r.name, path: `/x/${r.name}`, ...r })) },
  properties: {
    data: props.map(([property, at, choices, pick, description = '', key = '']) => ({
      property, 'applies to': at, choices, pick, description, key,
    })),
  },
});
const rows = (j) => optionRows(j).map((r) => `${r.blocks} | ${r.key} | ${r.type} | ${r.values}${r.when ? ` | when ${r.when}` : ''}${r.description ? ` | help ${r.description}` : ''}`);
let failed = 0;
const check = (name, got, want) => {
  const ok = want.every((w) => got.some((g) => g.includes(w)));
  if (!ok) failed += 1;
  console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : `\n    got: ${got.join('\n         ')}\n    want: ${want.join(' ; ')}`}`);
};

check(
  'block-row settings without a properties tab',
  rows({ data: { data: [{ name: 'cards', path: '/x/cards', styles: 'Content, News' }] } }),
  ['cards | variant | variant | Content=content | News=news'],
);
check(
  'a keyless style on all blocks beside a block style',
  rows(sheet([['Width', 'all blocks', 'Narrow, Wide', 'one']], [{ name: 'cards', styles: 'Content' }])),
  ['cards | variant |', '* | width |'],
);
check(
  'two per-screen properties on one block',
  rows(sheet([['Height', 'spacer', '40px', 'per screen'], ['Padding', 'spacer', '8px', 'per screen']])),
  ['spacer | desktop |', 'spacer | padding-desktop |'],
);
check(
  'all blocks except spacer, columns (Feature)',
  rows(sheet([['Gap', 'all blocks except spacer, columns (Feature)', 'Small', 'one', '', 'gap']], [{ name: 'columns', styles: 'Feature' }])),
  ['*, -spacer, -columns | gap', 'columns | gap | variant | Small=gap-small | when feature'],
);
check(
  'all blocks, columns (Feature)',
  rows(sheet([['Gap', 'all blocks, columns (Feature)', 'Small', 'one', '', 'gap']], [{ name: 'columns', styles: 'Feature' }])),
  ['*, -columns | gap', 'columns | gap | variant | Small=gap-small | when feature'],
);
check(
  '"except spacer and hero"',
  rows(sheet([['Gap', 'all blocks except spacer and hero', 'Small', 'one', '', 'gap']])),
  ['*, -spacer, -hero | gap'],
);
check(
  'a quoted = in a name',
  rows(sheet([['Ratio', 'cards', '"16=9" = wide', 'one']])),
  ['cards | variant | variant | 16: 9=wide'],
);
check(
  '= and | in help text',
  rows(sheet([['Gap', 'cards', 'Small', 'one', 'small = 8px | large = 16px', 'gap']])),
  ['help small: 8px / large: 16px'],
);
check(
  'a section layout property\'s help',
  rows(sheet([['Alignment', 'section layout', 'Center text = center', 'any', 'How the text lines up']])),
  ['section-metadata | style | multi | Center text=center | help center=How the text lines up'],
);
check(
  'a section colour pick that is not all hex',
  rows(sheet([['Tint', 'section', 'None = transparent, Navy = #001f5b', 'colour', '', 'tint']])),
  ['section-metadata | tint | colour |'],
);
check(
  'a chained same as',
  rows(sheet([['A', 'cards', 'same as B', 'list', '', 'a'], ['B', 'hero', 'same as C', 'list', '', 'b'], ['C', 'quote', 'X, Y', 'list', '', 'c']])),
  ['cards | a |  | X=x | Y=y'],
);
check(
  'a choice named "Same as page"',
  rows(sheet([['Style', 'cards', 'Plain, Same as page', 'one']])),
  ['Plain=plain | Same as page=same-as-page'],
);
check(
  'block-row settings and only the packed tab for the section',
  rows({
    data: { data: [{ name: 'cards', path: '/x/cards', styles: 'Content' }] },
    options: {
      data: [{
        key: 'background', blocks: 'section-metadata', values: 'blue-bg=#e2f7ff', type: '', label: '', when: '',
      }],
    },
  }),
  ['cards | variant |', 'section-metadata | background |'],
);
// usta-com D-165: one filled block-row cell on a sheet still in the packed form keeps the other settings
check(
  'one block-row cell, the rest packed',
  rows({
    data: { data: [{ name: 'hero', path: '/x/hero', styles: 'Banner' }, { name: 'cards', path: '/x/cards' }] },
    options: {
      data: [
        {
          key: 'variant', blocks: 'cards', values: 'News=news', type: 'variant', label: 'Card style', when: '',
        },
        {
          key: 'variant', blocks: 'hero', values: 'Old=old', type: 'variant', label: 'Hero style', when: '',
        },
        {
          key: 'spacing-top', blocks: 'cards, hero', values: 'Small=spacing-top-small', type: 'variant', label: 'Space above', when: '',
        },
      ],
    },
  }),
  ['hero | variant | variant | Banner=banner', 'cards | variant | variant | News=news', 'cards, hero | spacing-top |'],
);
check(
  'the packed hero style is replaced, not doubled',
  [String(rows({
    data: { data: [{ name: 'hero', path: '/x/hero', styles: 'Banner' }] },
    options: {
      data: [{
        key: 'variant', blocks: 'hero', values: 'Old=old', type: 'variant', label: 'Hero style', when: '',
      }],
    },
  }).filter((r) => r.startsWith('hero | variant')).length)],
  ['1'],
);
check(
  'an empty row and a missing column',
  rows({ options: { data: [null, { key: 'background', blocks: 'section-metadata', values: 'a=#fff' }] } }),
  ['section-metadata | background |  | a=#fff'],
);
check(
  'a data row with no name or path is no block',
  [JSON.stringify(rows({
    data: { data: [{ styles: 'Big' }] },
    properties: {
      data: [{
        property: 'X', 'applies to': 'section', choices: 'A', pick: 'one', key: 'x',
      }],
    },
  }))],
  ['section-metadata | x'],
);
check(
  'only with a block style that has its own key',
  rows(sheet([['Hero style', 'hero', 'Centred = centered, Image beside text = split', 'one', '', 'hero-style'], ['Image side', 'hero (Image beside text)', 'Image on the left = image-left', 'any', '', 'image-side']])),
  ['hero | image-side | variants | Image on the left=image-left | when split'],
);
check(
  'two properties of one name with different keys',
  rows(sheet([['Subtitle', 'section-title', 'Type the subtitle', 'text', '', 'subtitle'], ['Subtitle', 'section-title', 'Subtitle above = subtitle-above', 'any', '', 'subtitle-style']])),
  ['section-title | subtitle |  | Type the subtitle=Type the subtitle', 'section-title | subtitle-style | variants | Subtitle above=subtitle-above'],
);
console.log(failed ? `✗ ${failed} failed` : '✓ all edge cases');
process.exit(failed ? 1 : 0);
