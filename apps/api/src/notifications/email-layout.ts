/**
 * How every email Outpost sends looks (ADR 0062): the sand page, one column, green buttons.
 * Mail apps read no design tokens, so the colours are the light and dark values of the roles
 * in packages/design-tokens, written out. Anything passed in is already escaped.
 */
const LIGHT = {
  canvas: '#F4EADA',
  surface: '#FFFDF6',
  border: '#E0D4BE',
  text: '#1E2B22',
  muted: '#556057',
  accent: '#2E6B3C',
  onAccent: '#FFFFFF',
};
const DARK: typeof LIGHT = {
  canvas: '#151C17',
  surface: '#1F2822',
  border: '#36423A',
  text: '#F1ECE0',
  muted: '#B9C2B8',
  accent: '#8FD19E',
  onAccent: '#16261A',
};

/** For the tests, and for the data export's page. */
export const EMAIL_COLORS = { light: LIGHT, dark: DARK };

/*
 * The light colours are inline, because many mail apps drop <style>. Each text colour is set
 * beside a background, so an app that darkens mail by itself changes them together. An app that
 * asks the message (Apple Mail) gets the dark colours from the media query.
 */
const HEAD = `<head><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><style>
:root{color-scheme:light dark}
@media (prefers-color-scheme:dark){
.o-page{background:${DARK.canvas}!important;color:${DARK.text}!important}
.o-card{background:${DARK.surface}!important;border-color:${DARK.border}!important}
.o-text{color:${DARK.text}!important}
.o-muted{color:${DARK.muted}!important}
.o-button{background:${DARK.accent}!important;color:${DARK.onAccent}!important}
}</style></head>`;

/** The page around the parts below. */
export const emailPage = (parts: string[]) =>
  `<!doctype html><html lang="en">${HEAD}<body class="o-page" style="margin:0;background:${LIGHT.canvas};font-family:Helvetica,Arial,sans-serif;color:${LIGHT.text}">
<div class="o-page" style="max-width:520px;margin:0 auto;padding:32px 20px;background:${LIGHT.canvas};color:${LIGHT.text}">
<p class="o-text" style="font-weight:700;font-size:18px;margin:0 0 24px;color:${LIGHT.text}">Outpost</p>
${parts.join('\n')}
</div></body></html>`;

export const emailParagraph = (html: string) =>
  `<p class="o-text" style="font-size:16px;line-height:1.5;margin:0 0 12px;color:${LIGHT.text}">${html}</p>`;

/** The plan: its title, then when and where. */
export const emailCard = (title: string, lines: string[]) =>
  `<div class="o-card" style="background:${LIGHT.surface};border:1px solid ${LIGHT.border};border-radius:14px;padding:16px;margin:20px 0">
<p class="o-text" style="font-size:17px;font-weight:700;margin:0 0 6px;color:${LIGHT.text}">${title}</p>
${lines.map((l) => `<p class="o-muted" style="font-size:15px;color:${LIGHT.muted};margin:0 0 4px">${l}</p>`).join('\n')}
</div>`;

export const emailButtons = (buttons: { label: string; url: string }[]) =>
  `<p style="margin:20px 0">${buttons
    .map(
      (b) =>
        `<a class="o-button" href="${b.url}" style="display:inline-block;background:${LIGHT.accent};color:${LIGHT.onAccent};text-decoration:none;font-weight:700;padding:12px 20px;border-radius:999px;margin:0 8px 8px 0">${b.label}</a>`,
    )
    .join('')}</p>`;

export const emailFooter = (html: string) =>
  `<p class="o-muted" style="font-size:13px;color:${LIGHT.muted};line-height:1.5;margin:0 0 6px">${html}</p>`;
