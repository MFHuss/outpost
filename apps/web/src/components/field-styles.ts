/**
 * The box of a text field, for a field that isn't one of the ready-made ones in fields.tsx: a
 * native input, a text area (add `py-3`), a select. A plain string, so server pages can use it
 * too. The focus ring comes from globals.css.
 */
export const fieldBox =
  'min-h-12 w-full rounded-md border-[1.5px] border-border-strong bg-surface-raised px-4 text-base text-text outline-none focus:border-info data-[invalid]:border-danger';
