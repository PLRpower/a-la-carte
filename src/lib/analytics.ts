declare global {
  interface Window {
    plausible?: (eventName: string, options?: { props?: Record<string, unknown> }) => void;
    umami?: {
      track: (eventName: string, data?: Record<string, unknown>) => void;
    };
  }
}

export function initAnalytics() {
  if (typeof window === "undefined") return;

  const plausibleDomain = import.meta.env.VITE_PLAUSIBLE_DOMAIN;
  const plausibleHost = import.meta.env.VITE_PLAUSIBLE_HOST || "https://plausible.io";
  const umamiWebsiteId = import.meta.env.VITE_UMAMI_WEBSITE_ID;
  const umamiSrc = import.meta.env.VITE_UMAMI_SRC || "https://cloud.umami.is/script.js";

  // Plausible loader
  if (plausibleDomain && !document.querySelector("script[data-domain]")) {
    const script = document.createElement("script");
    script.defer = true;
    script.setAttribute("data-domain", plausibleDomain);
    script.src = `${plausibleHost.replace(/\/$/, "")}/js/script.js`;
    document.head.appendChild(script);
  }

  // Umami loader
  if (umamiWebsiteId && !document.querySelector("script[data-website-id]")) {
    const script = document.createElement("script");
    script.defer = true;
    script.setAttribute("data-website-id", umamiWebsiteId);
    script.src = umamiSrc;
    document.head.appendChild(script);
  }
}

export function trackEvent(name: string, data?: Record<string, unknown>) {
  if (typeof window === "undefined") return;

  if (window.plausible) {
    window.plausible(name, data ? { props: data } : undefined);
  }

  if (window.umami?.track) {
    window.umami.track(name, data);
  }

  if (import.meta.env.DEV) {
    console.debug(`[Analytics] ${name}`, data ?? "");
  }
}
