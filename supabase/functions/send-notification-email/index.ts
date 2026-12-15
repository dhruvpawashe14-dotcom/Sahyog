// Supabase Edge Function — emails a user when they get an in-app notification.
// Called by notify() in src/services/notifications/notificationService.js with { userId, title, body }.
// Secrets: RESEND_API_KEY, EMAIL_FROM (see README.md). Requires a logged-in caller (verify_jwt on).
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const esc = (s: string) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const json = (obj: unknown, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  try {
    const { userId, title, body } = await req.json();
    if (!userId || !title) return json({ error: 'userId and title required' }, 400);

    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const { data: profile } = await admin.from('profiles').select('email, full_name, status').eq('id', userId).single();
    if (!profile?.email || profile.status === 'Inactive') return json({ ok: true, skipped: true });

    const key = Deno.env.get('RESEND_API_KEY');
    if (!key) return json({ ok: true, skipped: 'RESEND_API_KEY not set' });

    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: Deno.env.get('EMAIL_FROM') ?? 'MyAdvisor CRM <onboarding@resend.dev>',
        to: [profile.email],
        subject: String(title).slice(0, 200),
        html: `<p>Hi ${esc(profile.full_name)},</p><p><b>${esc(title)}</b></p><p>${esc(body ?? '')}</p><p>Open the CRM to view details.</p>`,
      }),
    });
    if (!res.ok) return json({ error: await res.text() }, 502);
    return json({ ok: true });
  } catch (e) {
    return json({ error: (e as Error).message }, 500);
  }
});
