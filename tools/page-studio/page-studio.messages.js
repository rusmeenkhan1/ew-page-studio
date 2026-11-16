/*
 * The Page Studio view's words: each element (a CSS selector in page-studio.html) and its
 * data-* messages (name without `data-`), set on the page before the view's script runs
 * (shared/messages.js). A site rewords any of them in its configuration's `messages` tab
 * (`view` | `element` | `message` | `text`). Edit here.
 */
export default {
  '.sb-identity': {
    'new-button': 'New button',
    'new-block': 'New block: {label}',
  },
  '.sb-path': {
    page: 'Page',
    section: 'Section {n}',
    'section-any': 'Section',
    button: 'Button: {label}',
    'button-any': 'Button',
  },
  '.sb-context': {
    has: '{section}: {settings}',
    none: '{section} has no settings.',
  },
  '#sb-menu-block-list': {
    loading: 'Loading…',
  },
  '.sb-menu-none': {
    text: 'Nothing matches “{query}”.',
  },
  '.ss-plugin-message': {
    'added-block': '✓ Block added. Click an empty line to add something else.',
    'added-button': '✓ Button added. Click an empty line to add something else.',
    'added-section': '✓ Section settings added. Click an empty line to add something else.',
    'not-now': 'That can\'t be added just now (still loading, or a button is being edited). Try again in a moment.',
  },
  '.ss-plugin-status': {
    standalone: 'Open Page Studio from the Experience Workspace editor to style the page.',
  },
  '.sb-views': {
    block: 'Block: {label}',
    'block-new': 'New block: {label}',
    button: 'Button: {label}',
    'button-new': 'New button',
    section: 'Section settings',
    summary: '{section} settings',
    'summary-any': 'This section\'s settings',
    count: '{n}',
    folded: 'Show',
  },
  '.sb-block-buttons': {
    edit: 'Change this button',
  },
  '.sb-section-hint': {
    has: 'To change them, click a value in this section\'s settings table in the page.',
    none: 'To add some, click an empty line in this section, then pick Section settings on the list.',
  },
};
