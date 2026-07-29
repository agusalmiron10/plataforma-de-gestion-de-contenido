// Envío de mails vía Resend. Si no hay API key configurada, no falla:
// loguea el contenido para desarrollo local.

export async function sendEmail(env, { to, subject, html }) {
  if (!env.RESEND_API_KEY) {
    console.log(`[mail] (sin RESEND_API_KEY) Para: ${to} | Asunto: ${subject}`);
    return { sent: false, reason: 'no_api_key' };
  }

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: env.MAIL_FROM ?? 'OS Agencia <no-reply@example.com>',
      to: [to],
      subject,
      html,
    }),
  });

  if (!res.ok) {
    console.error('[mail] error de Resend:', res.status, await res.text());
    return { sent: false, reason: 'provider_error' };
  }
  return { sent: true };
}

export function magicLinkEmail({ url, name, isClient }) {
  const saludo = name ? `Hola ${name},` : 'Hola,';
  const contexto = isClient
    ? 'Entrá a tu portal para ver y aprobar el trabajo en curso.'
    : 'Entrá al panel de la agencia.';

  return `
  <div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;max-width:480px;margin:0 auto;padding:32px 24px;color:#1a1a1a">
    <p style="font-size:15px;line-height:1.6">${saludo}</p>
    <p style="font-size:15px;line-height:1.6">${contexto}</p>
    <p style="margin:28px 0">
      <a href="${url}"
         style="background:#111;color:#fff;padding:13px 26px;border-radius:8px;
                text-decoration:none;font-size:15px;font-weight:500;display:inline-block">
        Entrar
      </a>
    </p>
    <p style="font-size:13px;color:#666;line-height:1.6">
      El enlace vence en 15 minutos y se puede usar una sola vez.<br>
      Si no pediste este acceso, ignorá este mail.
    </p>
    <hr style="border:none;border-top:1px solid #e5e5e5;margin:28px 0">
    <p style="font-size:12px;color:#999">Somos al Cuadrado</p>
  </div>`;
}
