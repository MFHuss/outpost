/**
 * Loads Stripe.js from Stripe's own host, which Stripe requires (no bundling),
 * only on pages that take a card. The page's CSP allows it when
 * NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY is set (lib/csp.ts).
 *
 * Only the few calls Outpost makes are typed here. Their shapes follow Stripe's
 * docs for Stripe.js v3 and are UNVERIFIED until we run against a test account.
 */

export interface StripeCardElement {
  mount(el: HTMLElement): void;
  destroy(): void;
  update(options: Record<string, unknown>): void;
  on(
    event: 'change',
    handler: (e: { complete: boolean; error?: { message: string } }) => void,
  ): void;
}

interface StripeResult {
  error?: { message?: string; code?: string };
}

export interface StripeJs {
  elements(): {
    create(type: 'card', options?: Record<string, unknown>): StripeCardElement;
  };
  confirmCardSetup(
    clientSecret: string,
    data: { payment_method: { card: StripeCardElement } },
  ): Promise<StripeResult>;
  confirmCardPayment(clientSecret: string): Promise<StripeResult>;
}

declare global {
  interface Window {
    Stripe?: (key: string) => StripeJs;
  }
}

const SRC = 'https://js.stripe.com/v3';
let loading: Promise<StripeJs> | undefined;

export function loadStripe(publishableKey: string): Promise<StripeJs> {
  loading ??= new Promise<StripeJs>((resolve, reject) => {
    const ready = () =>
      window.Stripe ? resolve(window.Stripe(publishableKey)) : reject(new Error('stripe.js'));
    if (window.Stripe) return ready();
    const script = document.createElement('script');
    script.src = SRC;
    script.async = true;
    script.onload = ready;
    script.onerror = () => {
      loading = undefined;
      reject(new Error('stripe.js'));
    };
    document.head.appendChild(script);
  });
  return loading;
}
