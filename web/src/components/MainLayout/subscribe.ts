// The sign-up forms. Submitting one runs Cloudflare Turnstile, then posts the form with the token it gives; the API
// sends no email without one. Turnstile loads only once a visitor uses a form, so other page views never fetch it.
// Whatever goes wrong here, the form still posts, and the server answers with what to do next.

interface Turnstile {
  render(
    container: HTMLElement,
    options: {
      sitekey: string;
      theme: "light" | "dark";
      size: "flexible" | "compact";
      appearance: "interaction-only";
      retry: "never";
      callback: () => void;
      "error-callback": () => void;
      "unsupported-callback": () => void;
    },
  ): string | undefined;
}

export {}; // makes this a module, which declare global needs

declare global {
  interface Window {
    turnstile?: Turnstile;
  }
}

const SCRIPT_URL = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
/** Turnstile's flexible widget needs this much width; its compact one fits the footer's narrow column. */
const FLEXIBLE_MIN_WIDTH = 300;

let loading: Promise<Turnstile> | undefined;

function loadTurnstile(): Promise<Turnstile> {
  loading ??= new Promise<Turnstile>((resolve, reject) => {
    const script = document.createElement("script");
    const fail = () => {
      loading = undefined;
      script.remove();
      reject(new Error("Turnstile did not load"));
    };
    script.src = SCRIPT_URL;
    script.onload = () => (window.turnstile ? resolve(window.turnstile) : fail());
    script.onerror = fail;
    document.head.appendChild(script);
  });
  return loading;
}

const signUpForm = (target: EventTarget | null) =>
  target instanceof Element ? target.closest<HTMLFormElement>("form[data-subscribe]") : null;

/** While a sign-up is on its way the button is disabled, so a second click cannot send a second email. */
function setSending(form: HTMLFormElement, sending: boolean): void {
  const button = form.querySelector<HTMLButtonElement>("button[type=submit]");
  if (!button) return;
  button.disabled = sending;
  button.textContent = sending ? "Sending…" : "Get alerts";
}

document.addEventListener("focusin", (event) => {
  if (signUpForm(event.target)) loadTurnstile().catch(() => {});
});

document.addEventListener("submit", async (event) => {
  const form = signUpForm(event.target);
  const box = form?.querySelector<HTMLElement>("[data-turnstile]");
  if (!form || !box) return;
  event.preventDefault();
  setSending(form, true);
  // form.submit() fires no submit event, so this posts without coming back here.
  const post = () => form.submit();
  try {
    const turnstile = await loadTurnstile();
    const widget = document.createElement("div");
    box.replaceChildren(widget);
    turnstile.render(widget, {
      sitekey: box.dataset.turnstile ?? "",
      theme: box.dataset.theme === "dark" ? "dark" : "light",
      size: form.clientWidth < FLEXIBLE_MIN_WIDTH ? "compact" : "flexible",
      appearance: "interaction-only",
      retry: "never",
      callback: post,
      "error-callback": post,
      "unsupported-callback": post,
    });
  } catch {
    post();
  }
});

// Going back can restore the page from the back/forward cache as it was left: button disabled, token already spent.
addEventListener("pageshow", (event) => {
  if (!event.persisted) return;
  for (const form of document.querySelectorAll<HTMLFormElement>("form[data-subscribe]")) {
    setSending(form, false);
    form.querySelector("[data-turnstile]")?.replaceChildren();
  }
});
