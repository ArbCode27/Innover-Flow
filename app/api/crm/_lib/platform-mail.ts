const escapeHtml = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

export const sendOrganizationReadyEmail = async (input: {
  to: string;
  organizationName: string;
  loginUrl: string;
}) => {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.PLATFORM_MAIL_FROM?.trim();
  if (!apiKey || !from) {
    return {
      sent: false,
      error: "Falta RESEND_API_KEY o PLATFORM_MAIL_FROM para enviar el acceso",
    };
  }

  const organization = escapeHtml(input.organizationName);
  const loginUrl = escapeHtml(input.loginUrl);
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from,
      to: [input.to],
      subject: "Tu acceso a Innover Flow está listo",
      html: `<p>La organización <strong>${organization}</strong> ya está activa.</p>
<p>Entra al CRM con el correo <strong>${escapeHtml(input.to)}</strong> y la contraseña que elegiste al registrarte.</p>
<p><a href="${loginUrl}">${loginUrl}</a></p>`,
    }),
  });

  if (!response.ok) {
    const detail = await response.text();
    return { sent: false, error: detail.slice(0, 300) || "No se pudo enviar el correo" };
  }

  return { sent: true, error: null };
};
