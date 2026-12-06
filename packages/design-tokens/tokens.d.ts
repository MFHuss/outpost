// Loose type for the generated token object. The source of truth is tokens/*.json.
type TokenTree = { readonly [key: string]: string | number | readonly unknown[] | TokenTree };
export declare const tokens: TokenTree;
export default tokens;
