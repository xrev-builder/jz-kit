// The one way a page posts to /api/lead (CTO, 2026-12-18). It adds the spam check's token from the form's
// LeadTurnstile widget (src/components/LeadTurnstile.astro) as cf-turnstile-response, so no form can miss it.
// No other file names /api/lead (tests/lead-forms.test.mjs).
export const LEAD_URL = '/api/lead';

export async function postLead(form: HTMLFormElement, payload: Record<string, unknown>): Promise<Response> {
  const token = new FormData(form).get('cf-turnstile-response');
  const body = { ...payload, 'cf-turnstile-response': typeof token === 'string' ? token : '' };
  try {
    return await fetch(LEAD_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  } finally {
    // A token passes one check only: ask the widget for a fresh one, so the next send from this form can pass too.
    const widget = form.querySelector<HTMLElement>('[data-lead-turnstile]');
    try { if (widget) (window as any).turnstile?.reset(widget); } catch { /* the widget refreshes on its own */ }
  }
}
