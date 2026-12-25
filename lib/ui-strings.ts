// The words the site's own code writes, in every language the site serves.
//
// Page copy lives in content/*.json. Everything else a visitor reads that the code
// writes — a button's words, a state, an error, an aria-label — comes from here by
// key, so a client tool takes uiStringsFor(language) as a prop and never imports
// lib/site-config.

export type Language = "en";

type Strings = Record<string, string>;

const en: Strings = {
  // Tool (home history table)
  "tool.commodity.label": "Commodity",
  "tool.commodity.hint": "Every published monthly average, in the table below.",
  "tool.output.heading": "Monthly average prices",
  "tool.col.month": "Month",
  "tool.col.price": "Monthly average price",
  "tool.col.perkg": "US$ per kilogram",
  "tool.col.change": "Percent change",
  "tool.col.source": "Source link",
  "tool.gap.lag": "Not yet published",
  "tool.gap.reason": "The newest published month is",
  "tool.empty": "Choose a commodity to load its monthly history.",
  "tool.error": "No observations found for that month. The dataset may have a gap; pick another month.",
  "tool.download": "Download CSV",
  "tool.download.aria": "Download this table as CSV",
  "tool.csv.filename": "commodity-prices",
  "tool.source": "Source",
  "tool.lastChecked": "Last checked",
  "tool.scrollHint": "Scroll the table sideways on a narrow screen.",
  "tool.more": "More options",
  "tool.range.label": "Months shown",
  "tool.range.12": "Last 12 months",
  "tool.range.24": "Last 24 months",
  "tool.range.all": "All months",
  "tool.working": "Reading monthly averages…",

  // Converter (unit-converter capability on the same panel)
  "convert.label": "Convert a tonne price",
  "convert.input": "US$ per metric tonne",
  "convert.output": "US$ per kilogram",
  "convert.run": "Convert",
  "convert.formula": "tonne price ÷ 1,000",
  "convert.error": "Enter a price greater than zero.",

  // Chrome
  "skip.to.content": "Skip to content",
  "nav.menu": "Menu",
  "nav.open": "Open menu",
  "nav.close": "Close menu",
  "nav.primary": "Primary",
  "footer.note.label": "Note",

  // Contact form
  "contact.name": "Name",
  "contact.email": "Email for the reply",
  "contact.message": "Message",
  "contact.submit": "Send message",
  "contact.sending": "Sending…",
  "contact.status.empty": "Write a message first.",
  "contact.status.invalid": "Enter an email address we can reply to.",
  "contact.status.stored": "Message stored. We reply by email.",
  "contact.status.failed": "Could not send right now. Try again in a moment.",

  // Account / plan (rendered by the kit's AccountArea)
  "account.signin": "Sign in",
  "account.signout": "Sign out",
  "account.loading": "Checking sign-in…",

  // Errors
  "error.generic": "Something went wrong. Try again.",
  "error.network": "The request did not reach the site. Check your connection and retry.",
};

const byLanguage: Record<Language, Strings> = { en };

export function uiStringsFor(language: Language = "en"): Strings {
  return byLanguage[language] ?? byLanguage.en;
}

export type { Strings as UiStrings };
